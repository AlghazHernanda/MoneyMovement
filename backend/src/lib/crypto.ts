import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Enkripsi nominal uang dengan AES-256-GCM.
 *
 * Format token: `v1.<iv>.<tag>.<ciphertext>` (semua base64url).
 * - `v1` = versi kunci/format, disiapkan untuk rotasi kunci di masa depan.
 * - IV acak 12 byte per enkripsi, jadi nominal yang sama menghasilkan token berbeda.
 * - AAD (additional authenticated data) mengikat token ke konteksnya (user, jenis kolom, id aset).
 *   Token yang dipindahkan ke baris atau user lain gagal didekripsi.
 */
const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

export class DecryptionError extends Error {
  constructor(message = 'Gagal mendekripsi data') {
    super(message);
    this.name = 'DecryptionError';
  }
}

export type AmountCipher = {
  encrypt: (value: number, aad: string) => string;
  decrypt: (token: string, aad: string) => number;
};

const round2 = (v: number) => Math.round(v * 100) / 100;

export function createAmountCipher(keyBase64: string): AmountCipher {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) throw new Error('Kunci enkripsi harus 32 byte (base64)');

  return {
    encrypt(value, aad) {
      if (!Number.isFinite(value)) throw new Error('Nominal tidak valid');
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv);
      cipher.setAAD(Buffer.from(aad, 'utf8'));
      const ciphertext = Buffer.concat([
        cipher.update(round2(value).toFixed(2), 'utf8'),
        cipher.final(),
      ]);
      const tag = cipher.getAuthTag();
      return [VERSION, ...[iv, tag, ciphertext].map((b) => b.toString('base64url'))].join('.');
    },

    decrypt(token, aad) {
      const parts = token.split('.');
      if (parts.length !== 4 || parts[0] !== VERSION)
        throw new DecryptionError('Format token tidak dikenal');
      try {
        const [iv, tag, ciphertext] = parts.slice(1).map((p) => Buffer.from(p, 'base64url')) as [
          Buffer,
          Buffer,
          Buffer,
        ];
        const decipher = createDecipheriv(ALGORITHM, key, iv);
        decipher.setAAD(Buffer.from(aad, 'utf8'));
        decipher.setAuthTag(tag);
        const text = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
          'utf8',
        );
        const value = Number(text);
        if (!Number.isFinite(value)) throw new DecryptionError('Isi data tidak valid');
        return value;
      } catch (err) {
        if (err instanceof DecryptionError) throw err;
        // Jangan sertakan detail (bisa membocorkan informasi). Cukup tandai gagal.
        throw new DecryptionError();
      }
    },
  };
}
