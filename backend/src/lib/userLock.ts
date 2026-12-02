/**
 * Antrean per user: operasi yang mengubah saldo untuk user yang sama dijalankan satu per satu.
 *
 * Snapshot networth dihitung di backend dari seluruh aset user. Tanpa antrean, dua perubahan
 * yang datang bersamaan bisa menghasilkan snapshot yang tidak mencerminkan keduanya.
 * Catatan: ini berlaku per proses. Jika backend dijalankan lebih dari satu instance,
 * perlu mekanisme kunci di database.
 */
const tails = new Map<string, Promise<void>>();

export async function withUserLock<T>(userId: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(userId) ?? Promise.resolve();
  // Kegagalan operasi sebelumnya tidak boleh menghentikan antrean.
  const run = previous.then(task);

  // `tail` tidak pernah ditolak (error sudah diteruskan ke pemanggil lewat `run`),
  // sehingga tidak menjadi unhandled rejection yang mematikan proses.
  const tail: Promise<void> = run
    .then(
      () => undefined,
      () => undefined,
    )
    .then(() => {
      if (tails.get(userId) === tail) tails.delete(userId);
    });
  tails.set(userId, tail);
  return run;
}
