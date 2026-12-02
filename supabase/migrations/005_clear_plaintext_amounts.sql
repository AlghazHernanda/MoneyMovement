-- MoneyMovement: enkripsi nominal (TAHAP 2 / "contract")
--
-- !!! JANGAN JALANKAN SEBELUM SEMUA SYARAT DI BAWAH TERPENUHI !!!
--
-- Migration ini MENGOSONGKAN nominal plaintext lama di database. Setelah ini, nominal hanya ada
-- dalam bentuk token terenkripsi, jadi dashboard Supabase tidak lagi menampilkan angka.
-- Langkah ini tidak bisa dibatalkan (kecuali dari file backup), dan aplikasi versi LAMA
-- (sebelum enkripsi) tidak akan bisa membaca saldo lagi.
--
-- Syarat sebelum menjalankan:
--   1. Backend versi baru (yang membaca token) SUDAH live di Render, dengan ENCRYPTION_KEY terisi.
--   2. Aplikasi sudah dicoba di production dan berfungsi normal.
--   3. `npm run db:backup` sudah dijalankan (simpan file hasilnya di tempat aman).
--   4. `npm run crypto:backfill` lalu `npm run crypto:verify` sudah dijalankan dan lolos
--      (verify harus menampilkan "masalah=0" di semua tabel).
--   5. Kunci ENCRYPTION_KEY sudah dicadangkan di tempat aman di luar Render.
--
-- Kolom plaintext TIDAK dihapus (hanya dikosongkan) supaya backend yang sedang live tetap berjalan.
-- Penghapusan kolom bisa dilakukan belakangan, setelah backend tidak lagi menyebut kolom itu.

begin;

-- Pengaman: batalkan seluruh migration jika ada baris yang plaintext-nya ada tetapi tokennya belum,
-- atau baris yang tidak punya nominal sama sekali. (Verifikasi isi token dilakukan `npm run crypto:verify`.)
do $$
declare
  v_problems int;
begin
  select
    (select count(*) from public.assets where balance_enc is null)
  + (select count(*) from public.asset_balance_changes
       where new_balance_enc is null or delta_enc is null
          or (previous_balance is not null and previous_balance_enc is null))
  + (select count(*) from public.networth_snapshots
       where total_cash_enc is null or total_investment_enc is null
          or total_liability_enc is null or networth_enc is null)
  into v_problems;

  if v_problems > 0 then
    raise exception
      'Dibatalkan: % baris belum punya token terenkripsi. Jalankan npm run crypto:backfill dan crypto:verify dulu.',
      v_problems;
  end if;
end;
$$;

-- Trigger & fungsi format lama tidak dipakai lagi (backend baru menulis riwayat dan snapshot sendiri).
drop trigger if exists assets_record_snapshot on public.assets;
drop trigger if exists assets_record_balance_change on public.assets;
drop function if exists public.record_networth_snapshot();
drop function if exists public.record_asset_balance_change();
drop function if exists public.update_asset_balance(uuid, numeric);
drop function if exists public.networth_history(timestamptz, text);

-- Kosongkan plaintext. Trigger updated_at dimatikan sementara supaya waktu "diubah" tidak ikut bergeser.
alter table public.assets disable trigger assets_touch_updated_at;
update public.assets set balance = null where balance is not null;
alter table public.assets enable trigger assets_touch_updated_at;

update public.asset_balance_changes
   set previous_balance = null, new_balance = null, delta = null
 where previous_balance is not null or new_balance is not null or delta is not null;

update public.networth_snapshots
   set total_cash = null, total_investment = null, total_liability = null, networth = null
 where total_cash is not null or total_investment is not null
    or total_liability is not null or networth is not null;

-- Mulai sekarang setiap nominal wajib berbentuk token.
alter table public.assets alter column balance_enc set not null;
alter table public.asset_balance_changes
  alter column new_balance_enc set not null,
  alter column delta_enc set not null;
alter table public.networth_snapshots
  alter column total_cash_enc set not null,
  alter column total_investment_enc set not null,
  alter column total_liability_enc set not null,
  alter column networth_enc set not null;

-- Fungsi riwayat grafik tanpa kolom plaintext.
drop function if exists public.networth_history_v2(timestamptz, text);
create function public.networth_history_v2(
  p_start timestamptz,
  p_tz    text default 'Asia/Jakarta'
)
returns table (
  day                  date,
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
    s.total_cash_enc, s.total_investment_enc, s.total_liability_enc, s.networth_enc
  from public.networth_snapshots s
  where s.user_id = auth.uid()
    and s.recorded_at >= p_start
  order by (s.recorded_at at time zone p_tz)::date, s.recorded_at desc, s.id desc;
$$;

revoke all on function public.networth_history_v2(timestamptz, text) from public, anon;
grant execute on function public.networth_history_v2(timestamptz, text) to authenticated;

commit;
