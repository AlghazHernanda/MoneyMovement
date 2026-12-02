/**
 * Lihat aset terdekripsi milik satu user (untuk debugging saat benar-benar diperlukan).
 *
 *   npm run decrypt-user -- <username>
 *
 * Skrip ini butuh ENCRYPTION_KEY dan service role key, jadi hanya bisa dijalankan oleh pemegang
 * keduanya. Hasilnya tampil di terminal saja, tidak disimpan ke file. Pakai seperlunya.
 */
import { aad, readAmount } from '../lib/amounts.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { computeSummary } from '../modules/networth/networth.service.js';

const username = process.argv[2]?.trim().toLowerCase();
if (!username) {
  console.error('Pemakaian: npm run decrypt-user -- <username>');
  process.exit(1);
}

const { data: profile, error } = await supabaseAdmin
  .from('profiles')
  .select('id, username')
  .eq('username', username)
  .maybeSingle();
if (error) throw error;
if (!profile) {
  console.error(`User "${username}" tidak ditemukan.`);
  process.exit(1);
}

const { data: rows, error: assetsError } = await supabaseAdmin
  .from('assets')
  .select('id, type, name, category, balance, balance_enc')
  .eq('user_id', profile.id)
  .order('created_at', { ascending: true });
if (assetsError) throw assetsError;

const items = (rows ?? []).map((r) => ({
  name: r.name as string,
  type: r.type as string,
  category: r.category as string,
  balance:
    readAmount(r.balance, r.balance_enc, aad.assetBalance(profile.id as string, r.id as string)) ??
    0,
}));

console.log(`\nAset milik "${profile.username}":`);
console.table(items);
const s = computeSummary(items);
console.log(
  `Cash=${s.cash}  Investasi=${s.investment}  Liabilitas=${s.liability}  Networth=${s.networth}\n`,
);
