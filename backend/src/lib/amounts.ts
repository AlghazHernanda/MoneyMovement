import { config } from '../config.js';
import { createAmountCipher } from './crypto.js';

/** Instance enkripsi nominal yang dipakai aplikasi (kunci dari ENCRYPTION_KEY). */
export const amountCipher = createAmountCipher(config.ENCRYPTION_KEY);

/**
 * AAD per kolom. Mengikat token ke user (dan aset bila ada), supaya token tidak bisa
 * dipindahkan ke baris lain tanpa ketahuan.
 */
export const aad = {
  assetBalance: (userId: string, assetId: string) => `${userId}|asset.balance|${assetId}`,
  changePrevious: (userId: string, assetId: string) => `${userId}|change.previous|${assetId}`,
  changeNew: (userId: string, assetId: string) => `${userId}|change.new|${assetId}`,
  changeDelta: (userId: string, assetId: string) => `${userId}|change.delta|${assetId}`,
  snapshot: (userId: string, field: 'cash' | 'investment' | 'liability' | 'networth') =>
    `${userId}|snapshot.${field}`,
};

/**
 * Baca nominal dari sepasang kolom (plaintext lama, token terenkripsi baru).
 *
 * Selama masa transisi, kolom plaintext yang TIDAK null dianggap paling mutakhir
 * (aplikasi versi lama hanya menulis plaintext, aplikasi versi baru selalu mengosongkannya
 * saat menulis token). Setelah kolom plaintext dihapus, hanya token yang dipakai.
 */
export function readAmount(
  plain: number | string | null | undefined,
  token: string | null | undefined,
  context: string,
): number | null {
  if (plain !== null && plain !== undefined) return Number(plain);
  if (token) return amountCipher.decrypt(token, context);
  return null;
}
