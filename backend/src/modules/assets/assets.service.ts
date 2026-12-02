import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { aad, amountCipher, readAmount } from '../../lib/amounts.js';
import { AppError, notFound } from '../../lib/errors.js';
import { withUserLock } from '../../lib/userLock.js';
import type { AssetType, CreateAssetInput, UpdateAssetInput } from './assets.schemas.js';

// Semua fungsi menerima `db` = client per-user (tunduk RLS) dan `userId` pemilik data.
//
// Nominal disimpan terenkripsi (AES-256-GCM) oleh backend. Database tidak lagi menghitung
// nominal, jadi snapshot networth dan selisih saldo dihitung di sini lalu dikirim terenkripsi
// ke fungsi database yang menyimpannya secara atomik (lihat 004_encrypted_amounts.sql).

const COLUMNS = 'id, type, name, category, balance, balance_enc, created_at, updated_at';
const BALANCE_COLUMNS = 'id, type, category, balance, balance_enc';
const MAX_ATTEMPTS = 3;

const round2 = (v: number) => Math.round(v * 100) / 100;

type AssetRow = {
  id: string;
  type: AssetType;
  name: string;
  category: string;
  /** Plaintext lama (masa transisi). Null pada baris yang sudah dienkripsi. */
  balance?: number | string | null;
  balance_enc?: string | null;
  created_at: string;
  updated_at: string;
};

type BalanceRow = Pick<AssetRow, 'id' | 'type' | 'balance' | 'balance_enc'> & { category: string };

export type AssetBalance = { id: string; type: AssetType; category: string; balance: number };

export type AssetDto = {
  id: string;
  type: AssetType;
  name: string;
  category: string;
  balance: number;
  created_at: string;
  updated_at: string;
};

type ChangeRow = {
  id: number | string;
  asset_id: string;
  previous_balance?: number | string | null;
  new_balance?: number | string | null;
  delta?: number | string | null;
  previous_balance_enc?: string | null;
  new_balance_enc?: string | null;
  delta_enc?: string | null;
  changed_at: string;
};

export type BalanceChangeDto = {
  id: number;
  assetId: string;
  /** null = saldo awal saat aset dibuat */
  previousBalance: number | null;
  newBalance: number;
  delta: number;
  changedAt: string;
};

// ---------------------------------------------------------------------------
// Pembacaan & penyusunan data
// ---------------------------------------------------------------------------

function balanceOf(row: Pick<AssetRow, 'id' | 'balance' | 'balance_enc'>, userId: string): number {
  const value = readAmount(row.balance, row.balance_enc, aad.assetBalance(userId, row.id));
  if (value === null) throw new Error(`Aset ${row.id} tidak memiliki nominal`);
  return value;
}

/** Hanya field yang boleh keluar ke API. Token terenkripsi tidak ikut. */
function toAssetDto(row: AssetRow, userId: string, balance?: number): AssetDto {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    category: row.category,
    balance: balance ?? balanceOf(row, userId),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function toChangeDto(row: ChangeRow, userId: string): BalanceChangeDto {
  const required = (value: number | null, field: string) => {
    if (value === null) throw new Error(`Riwayat ${row.id} tidak memiliki ${field}`);
    return value;
  };
  return {
    id: Number(row.id),
    assetId: row.asset_id,
    previousBalance: readAmount(
      row.previous_balance,
      row.previous_balance_enc,
      aad.changePrevious(userId, row.asset_id),
    ),
    newBalance: required(
      readAmount(row.new_balance, row.new_balance_enc, aad.changeNew(userId, row.asset_id)),
      'saldo baru',
    ),
    delta: required(
      readAmount(row.delta, row.delta_enc, aad.changeDelta(userId, row.asset_id)),
      'selisih',
    ),
    changedAt: row.changed_at,
  };
}

/** Semua aset user beserta nominal yang sudah didekripsi (dipakai juga oleh modul networth). */
export async function loadAssetBalances(
  db: SupabaseClient,
  userId: string,
): Promise<AssetBalance[]> {
  const rows = await loadBalanceRows(db);
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    category: r.category,
    balance: balanceOf(r, userId),
  }));
}

async function loadBalanceRows(db: SupabaseClient): Promise<BalanceRow[]> {
  const { data, error } = await db
    .from('assets')
    .select(BALANCE_COLUMNS)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as BalanceRow[];
}

type Totals = { cash: number; investment: number; liability: number; networth: number };

function totalsOf(items: { type: string; balance: number }[]): Totals {
  let cash = 0;
  let investment = 0;
  let liability = 0;
  for (const item of items) {
    if (item.type === 'cash') cash += item.balance;
    else if (item.type === 'investment') investment += item.balance;
    else if (item.type === 'liability') liability += item.balance;
  }
  return {
    cash: round2(cash),
    investment: round2(investment),
    liability: round2(liability),
    networth: round2(cash + investment - liability),
  };
}

function snapshotPayload(userId: string, totals: Totals) {
  return {
    cash_enc: amountCipher.encrypt(totals.cash, aad.snapshot(userId, 'cash')),
    investment_enc: amountCipher.encrypt(totals.investment, aad.snapshot(userId, 'investment')),
    liability_enc: amountCipher.encrypt(totals.liability, aad.snapshot(userId, 'liability')),
    networth_enc: amountCipher.encrypt(totals.networth, aad.snapshot(userId, 'networth')),
  };
}

async function fetchAssetRow(db: SupabaseClient, id: string): Promise<AssetRow> {
  const { data, error } = await db.from('assets').select(COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw notFound('Aset tidak ditemukan');
  return data as AssetRow;
}

// ---------------------------------------------------------------------------
// Operasi
// ---------------------------------------------------------------------------

export async function listAssets(db: SupabaseClient, userId: string, type?: AssetType) {
  let query = db.from('assets').select(COLUMNS).order('created_at', { ascending: true });
  if (type) query = query.eq('type', type);
  const { data, error } = await query;
  if (error) throw error;
  return ((data ?? []) as AssetRow[]).map((row) => toAssetDto(row, userId));
}

export async function createAsset(db: SupabaseClient, userId: string, input: CreateAssetInput) {
  return withUserLock(userId, async () => {
    const existing = await loadAssetBalances(db, userId);
    const id = randomUUID();
    const totals = totalsOf([...existing, { type: input.type, balance: input.balance }]);

    const { data, error } = await db.rpc('create_asset_enc', {
      p_id: id,
      p_type: input.type,
      p_name: input.name,
      p_category: input.category,
      p_balance_enc: amountCipher.encrypt(input.balance, aad.assetBalance(userId, id)),
      p_change: {
        new_enc: amountCipher.encrypt(input.balance, aad.changeNew(userId, id)),
        delta_enc: amountCipher.encrypt(input.balance, aad.changeDelta(userId, id)),
      },
      p_snapshot: snapshotPayload(userId, totals),
    });
    if (error) throw error;
    return toAssetDto(data as AssetRow, userId, input.balance);
  });
}

/**
 * Ubah nama/kategori. Jika `balance` ikut dikirim dan berbeda dari saldo saat ini,
 * perubahan saldo diproses lewat jalur yang sama dengan updateBalance (tercatat di riwayat).
 */
export async function updateAsset(
  db: SupabaseClient,
  userId: string,
  id: string,
  input: UpdateAssetInput,
) {
  const { balance, ...fields } = input;
  const current = await fetchAssetRow(db, id);

  if (Object.keys(fields).length > 0) {
    const { error } = await db.from('assets').update(fields).eq('id', id);
    if (error) throw error;
  }
  if (balance !== undefined && round2(balance) !== round2(balanceOf(current, userId))) {
    await updateBalance(db, userId, id, balance);
  }
  return toAssetDto(await fetchAssetRow(db, id), userId);
}

export async function deleteAsset(db: SupabaseClient, userId: string, id: string) {
  await withUserLock(userId, async () => {
    const existing = await loadAssetBalances(db, userId);
    if (!existing.some((a) => a.id === id)) throw notFound('Aset tidak ditemukan');
    const totals = totalsOf(existing.filter((a) => a.id !== id));

    const { data, error } = await db.rpc('delete_asset_enc', {
      p_asset_id: id,
      p_snapshot: snapshotPayload(userId, totals),
    });
    if (error) throw error;
    if (data !== true) throw notFound('Aset tidak ditemukan');
  });
}

/**
 * Set saldo baru dan kembalikan perubahan yang tercatat.
 * Selisih dan snapshot dihitung di sini, lalu disimpan atomik oleh database.
 * Saldo yang sama dengan saldo saat ini ditolak supaya tidak ada riwayat kosong.
 */
export async function updateBalance(
  db: SupabaseClient,
  userId: string,
  id: string,
  newBalance: number,
) {
  return withUserLock(userId, async () => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const rows = await loadBalanceRows(db);
      const target = rows.find((r) => r.id === id);
      if (!target) throw notFound('Aset tidak ditemukan');

      const previous = round2(balanceOf(target, userId));
      const next = round2(newBalance);
      if (previous === next) {
        throw new AppError(400, 'NO_CHANGE', 'Saldo baru sama dengan saldo saat ini');
      }
      const delta = round2(next - previous);
      const totals = totalsOf(
        rows.map((r) => ({ type: r.type, balance: r.id === id ? next : balanceOf(r, userId) })),
      );

      const { data, error } = await db.rpc('set_asset_balance_enc', {
        p_asset_id: id,
        p_expected_enc: target.balance_enc ?? null,
        p_new_enc: amountCipher.encrypt(next, aad.assetBalance(userId, id)),
        p_change: {
          previous_enc: amountCipher.encrypt(previous, aad.changePrevious(userId, id)),
          new_enc: amountCipher.encrypt(next, aad.changeNew(userId, id)),
          delta_enc: amountCipher.encrypt(delta, aad.changeDelta(userId, id)),
        },
        p_snapshot: snapshotPayload(userId, totals),
      });
      if (error) throw error;
      if (!data) throw notFound('Aset tidak ditemukan');
      const result = data as {
        conflict?: boolean;
        asset?: AssetRow;
        change?: { id: number | string; changed_at: string };
      };
      if (result.conflict) continue; // saldo berubah di tengah jalan: baca ulang lalu coba lagi

      return {
        item: toAssetDto(result.asset as AssetRow, userId, next),
        change: {
          id: Number(result.change?.id),
          assetId: id,
          previousBalance: previous,
          newBalance: next,
          delta,
          changedAt: result.change?.changed_at as string,
        } satisfies BalanceChangeDto,
      };
    }
    throw new AppError(409, 'CONFLICT', 'Saldo berubah saat diproses, silakan coba lagi');
  });
}

export async function listBalanceChanges(
  db: SupabaseClient,
  userId: string,
  assetId: string,
  limit: number,
) {
  const { data: asset, error: assetError } = await db
    .from('assets')
    .select('id')
    .eq('id', assetId)
    .maybeSingle();
  if (assetError) throw assetError;
  if (!asset) throw notFound('Aset tidak ditemukan');

  const { data, error } = await db
    .from('asset_balance_changes')
    .select(
      'id, asset_id, previous_balance, new_balance, delta, previous_balance_enc, new_balance_enc, delta_enc, changed_at',
    )
    .eq('asset_id', assetId)
    .order('changed_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as ChangeRow[]).map((row) => toChangeDto(row, userId));
}
