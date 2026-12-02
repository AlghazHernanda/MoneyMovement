/**
 * Ekspor semua data tabel ke satu file JSON lokal (backend/backups/).
 * Jalankan: npm run db:backup
 *
 * PERINGATAN: file hasilnya berisi data apa adanya (nominal masih terbaca jika belum dienkripsi).
 * Folder backups/ diabaikan git. Simpan file ini di tempat aman dan hapus bila sudah tidak perlu.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { supabaseAdmin } from '../lib/supabase.js';

const TABLES = ['profiles', 'assets', 'asset_balance_changes', 'networth_snapshots'] as const;
const PAGE = 1000;

async function fetchAll(table: string) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select('*')
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Gagal membaca ${table}: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

const tables: Record<string, Record<string, unknown>[]> = {};
for (const table of TABLES) tables[table] = await fetchAll(table);

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const dir = join(process.cwd(), 'backups');
mkdirSync(dir, { recursive: true });
const file = join(dir, `backup-${stamp}.json`);
writeFileSync(
  file,
  JSON.stringify({ createdAt: new Date().toISOString(), tables }, null, 2),
  'utf8',
);

console.log('Backup selesai:');
for (const table of TABLES) console.log(`  ${table}: ${tables[table]?.length ?? 0} baris`);
console.log(`File: ${file}`);
console.log('File ini berisi data asli. Simpan dengan aman, jangan di-commit atau dibagikan.');
