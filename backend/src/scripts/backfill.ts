/**
 * Enkripsi nominal data lama (kolom plaintext -> token terenkripsi) atau verifikasi hasilnya.
 *
 *   npm run crypto:backfill -- --dry-run   hitung saja, tidak menulis
 *   npm run crypto:backfill                enkripsi semua baris yang masih punya plaintext
 *   npm run crypto:verify                  cek tiap token: harus sama dengan plaintext, tidak ada baris tanpa nominal
 *
 * Aman dijalankan berulang (idempotent): baris yang plaintext-nya sudah null (sudah ditulis backend
 * baru) dilewati. Kolom plaintext TIDAK dihapus di sini; itu dilakukan migration 005 setelah verifikasi.
 * Skrip ini tidak pernah mencetak nominal, hanya jumlah baris.
 */
import { aad, amountCipher } from '../lib/amounts.js';
import { supabaseAdmin } from '../lib/supabase.js';

const mode = process.argv.includes('--verify')
  ? 'verify'
  : process.argv.includes('--dry-run')
    ? 'dry-run'
    : 'apply';
const PAGE = 500;

type Row = Record<string, string | number | null>;

async function* pages(table: string, columns: string) {
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select(columns)
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Gagal membaca ${table}: ${error.message}`);
    const rows = (data ?? []) as unknown as Row[];
    if (rows.length === 0) return;
    yield rows;
    if (rows.length < PAGE) return;
  }
}

const num = (v: string | number | null) => (v === null ? null : Number(v));
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

type Stats = {
  table: string;
  scanned: number;
  encrypted: number;
  alreadyNew: number;
  problems: number;
};
const stats: Stats[] = [];

/** Definisi kolom per tabel: [kolom plaintext, kolom token, fungsi AAD]. */
type Spec = {
  table: string;
  columns: string;
  fields: {
    plain: string;
    enc: string;
    aad: (row: Row) => string;
    required: boolean; // true = baris tanpa plaintext dan tanpa token dianggap masalah
  }[];
};

const specs: Spec[] = [
  {
    table: 'assets',
    columns: 'id, user_id, balance, balance_enc',
    fields: [
      {
        plain: 'balance',
        enc: 'balance_enc',
        aad: (r) => aad.assetBalance(String(r.user_id), String(r.id)),
        required: true,
      },
    ],
  },
  {
    table: 'asset_balance_changes',
    columns:
      'id, user_id, asset_id, previous_balance, new_balance, delta, previous_balance_enc, new_balance_enc, delta_enc',
    fields: [
      {
        plain: 'previous_balance',
        enc: 'previous_balance_enc',
        aad: (r) => aad.changePrevious(String(r.user_id), String(r.asset_id)),
        required: false, // saldo awal tidak punya "sebelumnya"
      },
      {
        plain: 'new_balance',
        enc: 'new_balance_enc',
        aad: (r) => aad.changeNew(String(r.user_id), String(r.asset_id)),
        required: true,
      },
      {
        plain: 'delta',
        enc: 'delta_enc',
        aad: (r) => aad.changeDelta(String(r.user_id), String(r.asset_id)),
        required: true,
      },
    ],
  },
  {
    table: 'networth_snapshots',
    columns:
      'id, user_id, total_cash, total_investment, total_liability, networth, total_cash_enc, total_investment_enc, total_liability_enc, networth_enc',
    fields: [
      {
        plain: 'total_cash',
        enc: 'total_cash_enc',
        aad: (r) => aad.snapshot(String(r.user_id), 'cash'),
        required: true,
      },
      {
        plain: 'total_investment',
        enc: 'total_investment_enc',
        aad: (r) => aad.snapshot(String(r.user_id), 'investment'),
        required: true,
      },
      {
        plain: 'total_liability',
        enc: 'total_liability_enc',
        aad: (r) => aad.snapshot(String(r.user_id), 'liability'),
        required: true,
      },
      {
        plain: 'networth',
        enc: 'networth_enc',
        aad: (r) => aad.snapshot(String(r.user_id), 'networth'),
        required: true,
      },
    ],
  },
];

for (const spec of specs) {
  const s: Stats = { table: spec.table, scanned: 0, encrypted: 0, alreadyNew: 0, problems: 0 };

  for await (const rows of pages(spec.table, spec.columns)) {
    for (const row of rows) {
      s.scanned++;
      const updates: Record<string, string> = {};
      let touchedPlain = false;

      for (const f of spec.fields) {
        const plain = num(row[f.plain] ?? null);
        const token = (row[f.enc] as string | null) ?? null;

        if (plain === null && token === null) {
          if (f.required) s.problems++; // baris tanpa nominal sama sekali
          continue;
        }
        if (plain === null) {
          // Sudah format baru: pastikan token bisa didekripsi (hanya saat verifikasi).
          if (mode === 'verify') {
            try {
              amountCipher.decrypt(token as string, f.aad(row));
            } catch {
              s.problems++;
            }
          }
          continue;
        }

        touchedPlain = true;
        if (mode === 'verify') {
          if (token === null) {
            s.problems++;
            continue;
          }
          try {
            if (!same(amountCipher.decrypt(token, f.aad(row)), plain)) s.problems++;
          } catch {
            s.problems++;
          }
        } else {
          // Plaintext masih ada = paling mutakhir. Enkripsi ulang supaya token selalu sama dengan plaintext.
          updates[f.enc] = amountCipher.encrypt(plain, f.aad(row));
        }
      }

      if (!touchedPlain) s.alreadyNew++;
      if (Object.keys(updates).length > 0) {
        s.encrypted++;
        if (mode === 'apply') {
          const { error } = await supabaseAdmin.from(spec.table).update(updates).eq('id', row.id);
          if (error)
            throw new Error(`Gagal menulis ${spec.table}#${String(row.id)}: ${error.message}`);
        }
      }
    }
  }
  stats.push(s);
}

const label = {
  apply: 'Enkripsi selesai',
  'dry-run': 'Dry-run (tidak ada yang ditulis)',
  verify: 'Verifikasi',
}[mode];
console.log(`${label}:`);
for (const s of stats) {
  const extra = mode === 'verify' ? `, masalah=${s.problems}` : `, dienkripsi=${s.encrypted}`;
  console.log(`  ${s.table}: dibaca=${s.scanned}, sudah format baru=${s.alreadyNew}${extra}`);
}
const problems = stats.reduce((n, s) => n + s.problems, 0);
if (mode !== 'dry-run' && problems > 0) {
  console.error(`\nADA ${problems} MASALAH. Jangan hapus kolom plaintext.`);
  process.exit(1);
}
console.log(
  mode === 'verify' ? '\nVerifikasi lolos: semua token cocok dengan plaintext.' : '\nSelesai.',
);
