-- MoneyMovement: enkripsi nominal (TAHAP 1 / "expand")
--
-- Nominal (saldo, riwayat saldo, snapshot networth) mulai disimpan sebagai token terenkripsi
-- AES-256-GCM yang dibuat oleh backend. Database tidak lagi menghitung nominal sendiri.
--
-- Migration ini AMAN untuk aplikasi versi lama yang masih berjalan:
--   * kolom plaintext lama TIDAK dihapus, hanya dibuat boleh NULL,
--   * trigger lama tetap bekerja untuk baris format lama (balance terisi),
--   * trigger lama melewati baris format baru (balance NULL).
-- Kolom plaintext dihapus di 005_drop_plaintext_amounts.sql, SETELAH backend baru live
-- dan data lama sudah dienkripsi dan diverifikasi.
--
-- Aturan selama masa transisi: jika kolom plaintext TIDAK null, itu yang paling mutakhir.
-- Backend baru selalu mengosongkan plaintext saat menulis token.

-- =========================================================
-- KOLOM BARU (token terenkripsi) + kolom lama boleh NULL
-- =========================================================
alter table public.assets add column if not exists balance_enc text;
alter table public.assets alter column balance drop not null;
alter table public.assets alter column balance drop default;

alter table public.asset_balance_changes
  add column if not exists previous_balance_enc text,
  add column if not exists new_balance_enc text,
  add column if not exists delta_enc text;
alter table public.asset_balance_changes
  alter column new_balance drop not null,
  alter column delta drop not null;

alter table public.networth_snapshots
  add column if not exists total_cash_enc text,
  add column if not exists total_investment_enc text,
  add column if not exists total_liability_enc text,
  add column if not exists networth_enc text;
alter table public.networth_snapshots
  alter column total_cash drop not null,
  alter column total_investment drop not null,
  alter column total_liability drop not null,
  alter column networth drop not null;
alter table public.networth_snapshots alter column total_liability drop default;

-- =========================================================
-- TRIGGER LAMA: lewati baris format baru (balance NULL)
-- =========================================================
create or replace function public.record_asset_balance_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Format baru: pencatatan dilakukan backend lewat fungsi *_enc di bawah.
  if new.balance is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    insert into public.asset_balance_changes (asset_id, user_id, previous_balance, new_balance, delta)
    values (new.id, new.user_id, null, new.balance, new.balance);
  elsif new.balance is distinct from old.balance then
    insert into public.asset_balance_changes (asset_id, user_id, previous_balance, new_balance, delta)
    values (new.id, new.user_id, old.balance, new.balance, new.balance - old.balance);
  end if;
  return new;
end;
$$;

create or replace function public.record_networth_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user  uuid := coalesce(new.user_id, old.user_id);
  v_cash  numeric(18, 2);
  v_inv   numeric(18, 2);
  v_liab  numeric(18, 2);
begin
  -- Format baru: snapshot ditulis backend lewat fungsi *_enc di bawah.
  if tg_op = 'DELETE' then
    if old.balance is null then
      return old;
    end if;
  elsif new.balance is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and new.balance = old.balance
     and new.type = old.type then
    return new; -- rename saja, networth tidak berubah
  end if;

  -- Aset terhapus karena user dihapus (cascade): jangan buat snapshot untuk user yang sudah tidak ada.
  if tg_op = 'DELETE' and not exists (select 1 from auth.users where id = v_user) then
    return old;
  end if;

  select
    coalesce(sum(balance) filter (where type = 'cash'), 0),
    coalesce(sum(balance) filter (where type = 'investment'), 0),
    coalesce(sum(balance) filter (where type = 'liability'), 0)
  into v_cash, v_inv, v_liab
  from public.assets
  where user_id = v_user;

  insert into public.networth_snapshots (user_id, total_cash, total_investment, total_liability, networth)
  values (v_user, v_cash, v_inv, v_liab, v_cash + v_inv - v_liab);

  return coalesce(new, old);
end;
$$;

-- =========================================================
-- FUNGSI BARU: operasi atomik dengan data yang sudah dienkripsi backend
-- security definer + auth.uid(): menulis tabel riwayat/snapshot yang tidak punya policy insert,
-- tetapi hanya untuk user yang sedang login dan hanya untuk aset miliknya.
-- =========================================================

-- Buat aset + catat saldo awal + snapshot networth baru.
create or replace function public.create_asset_enc(
  p_id uuid,
  p_type public.asset_type,
  p_name text,
  p_category text,
  p_balance_enc text,
  p_change jsonb,
  p_snapshot jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user  uuid := auth.uid();
  v_asset public.assets;
begin
  if v_user is null then
    raise exception 'Tidak terautentikasi' using errcode = '28000';
  end if;
  if p_balance_enc is null or p_change->>'new_enc' is null or p_change->>'delta_enc' is null
     or p_snapshot->>'networth_enc' is null then
    raise exception 'Data terenkripsi tidak lengkap' using errcode = '22023';
  end if;

  insert into public.assets (id, user_id, type, name, category, balance_enc)
  values (p_id, v_user, p_type, p_name, p_category, p_balance_enc)
  returning * into v_asset;

  insert into public.asset_balance_changes (asset_id, user_id, previous_balance_enc, new_balance_enc, delta_enc)
  values (v_asset.id, v_user, null, p_change->>'new_enc', p_change->>'delta_enc');

  insert into public.networth_snapshots
    (user_id, total_cash_enc, total_investment_enc, total_liability_enc, networth_enc)
  values (v_user, p_snapshot->>'cash_enc', p_snapshot->>'investment_enc',
          p_snapshot->>'liability_enc', p_snapshot->>'networth_enc');

  return to_jsonb(v_asset) - 'user_id' - 'balance';
end;
$$;

-- Ubah saldo: hanya berhasil jika token saldo saat ini masih sama dengan yang dibaca backend
-- (compare-and-swap, mencegah dua perubahan bersamaan saling menimpa).
-- Hasil: null = aset tidak ada, {"conflict": true} = berubah di tengah jalan, selain itu aset + id/waktu riwayat.
create or replace function public.set_asset_balance_enc(
  p_asset_id uuid,
  p_expected_enc text,
  p_new_enc text,
  p_change jsonb,
  p_snapshot jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user       uuid := auth.uid();
  v_asset      public.assets;
  v_change_id  bigint;
  v_changed_at timestamptz;
begin
  if v_user is null then
    raise exception 'Tidak terautentikasi' using errcode = '28000';
  end if;
  if p_new_enc is null or p_change->>'new_enc' is null or p_change->>'delta_enc' is null
     or p_snapshot->>'networth_enc' is null then
    raise exception 'Data terenkripsi tidak lengkap' using errcode = '22023';
  end if;

  -- Kosongkan plaintext lama (jika baris ini masih format lama) bersamaan dengan menulis token.
  update public.assets
     set balance_enc = p_new_enc, balance = null
   where id = p_asset_id
     and user_id = v_user
     and balance_enc is not distinct from p_expected_enc
  returning * into v_asset;

  if not found then
    if exists (select 1 from public.assets where id = p_asset_id and user_id = v_user) then
      return jsonb_build_object('conflict', true);
    end if;
    return null;
  end if;

  insert into public.asset_balance_changes (asset_id, user_id, previous_balance_enc, new_balance_enc, delta_enc)
  values (v_asset.id, v_user, p_change->>'previous_enc', p_change->>'new_enc', p_change->>'delta_enc')
  returning id, changed_at into v_change_id, v_changed_at;

  insert into public.networth_snapshots
    (user_id, total_cash_enc, total_investment_enc, total_liability_enc, networth_enc)
  values (v_user, p_snapshot->>'cash_enc', p_snapshot->>'investment_enc',
          p_snapshot->>'liability_enc', p_snapshot->>'networth_enc');

  return jsonb_build_object(
    'asset', to_jsonb(v_asset) - 'user_id' - 'balance',
    'change', jsonb_build_object('id', v_change_id, 'changed_at', v_changed_at)
  );
end;
$$;

-- Hapus aset (riwayat saldonya ikut terhapus lewat cascade) + snapshot networth baru.
create or replace function public.delete_asset_enc(p_asset_id uuid, p_snapshot jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_id   uuid;
begin
  if v_user is null then
    raise exception 'Tidak terautentikasi' using errcode = '28000';
  end if;
  if p_snapshot->>'networth_enc' is null then
    raise exception 'Data terenkripsi tidak lengkap' using errcode = '22023';
  end if;

  -- Kosongkan plaintext dulu supaya trigger lama tidak membuat snapshot format lama.
  update public.assets set balance = null where id = p_asset_id and user_id = v_user;

  delete from public.assets where id = p_asset_id and user_id = v_user returning id into v_id;
  if v_id is null then
    return false;
  end if;

  insert into public.networth_snapshots
    (user_id, total_cash_enc, total_investment_enc, total_liability_enc, networth_enc)
  values (v_user, p_snapshot->>'cash_enc', p_snapshot->>'investment_enc',
          p_snapshot->>'liability_enc', p_snapshot->>'networth_enc');

  return true;
end;
$$;

-- Riwayat harian untuk grafik: nilai terakhir per hari. Mengembalikan plaintext (baris lama)
-- dan token (baris baru); backend yang memilih/mendekripsi. Tidak menghitung nominal.
create or replace function public.networth_history_v2(
  p_start timestamptz,
  p_tz    text default 'Asia/Jakarta'
)
returns table (
  day                  date,
  total_cash           numeric,
  total_investment     numeric,
  total_liability      numeric,
  networth             numeric,
  total_cash_enc       text,
  total_investment_enc text,
  total_liability_enc  text,
  networth_enc         text
)
language sql
stable
security invoker
set search_path = public
as $$
  select distinct on ((s.recorded_at at time zone p_tz)::date)
    (s.recorded_at at time zone p_tz)::date as day,
    s.total_cash, s.total_investment, s.total_liability, s.networth,
    s.total_cash_enc, s.total_investment_enc, s.total_liability_enc, s.networth_enc
  from public.networth_snapshots s
  where s.user_id = auth.uid()
    and s.recorded_at >= p_start
    and (s.networth is not null or s.networth_enc is not null)
  order by (s.recorded_at at time zone p_tz)::date, s.recorded_at desc, s.id desc;
$$;

revoke all on function public.create_asset_enc(uuid, public.asset_type, text, text, text, jsonb, jsonb) from public, anon;
revoke all on function public.set_asset_balance_enc(uuid, text, text, jsonb, jsonb) from public, anon;
revoke all on function public.delete_asset_enc(uuid, jsonb) from public, anon;
revoke all on function public.networth_history_v2(timestamptz, text) from public, anon;
grant execute on function public.create_asset_enc(uuid, public.asset_type, text, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.set_asset_balance_enc(uuid, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.delete_asset_enc(uuid, jsonb) to authenticated;
grant execute on function public.networth_history_v2(timestamptz, text) to authenticated;
