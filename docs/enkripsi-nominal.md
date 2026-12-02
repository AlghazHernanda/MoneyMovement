# Enkripsi nominal

Nominal uang (saldo, riwayat saldo, snapshot networth) disimpan di database sebagai **token terenkripsi AES-256-GCM** yang dibuat oleh backend. Isi tabel di dashboard Supabase tampak sebagai teks acak seperti `v1.xxxx.yyyy.zzzz`.

## Apa yang dilindungi, dan apa yang tidak

| Skenario | Terlindungi? |
|---|---|
| Database atau file backup bocor | Ya. Nominal tidak terbaca tanpa kunci |
| Seseorang membuka tabel di dashboard Supabase | Ya. Yang terlihat hanya token |
| Staf layanan database melihat isi tabel | Ya |
| Pemilik aplikasi (pemegang kunci dan service role key) | **Tidak.** Bisa mendekripsi lewat `npm run decrypt-user` |
| Backend diretas dan kuncinya ikut dicuri | Tidak |

Yang **tetap terlihat** di database: kapan data berubah, jenis aset (cash, investasi, liabilitas), jumlah rekening, serta nama dan kategori rekening.

Jadi enkripsi ini membuat membaca saldo menjadi tindakan yang disengaja (butuh kunci), bukan sesuatu yang bisa terlihat tanpa sengaja. Ini bukan jaminan bahwa pemilik aplikasi tidak bisa membaca data. Sampaikan hal ini apa adanya kepada pengguna.

## Cara kerja singkat

- Kunci tunggal `ENCRYPTION_KEY` (32 byte, base64) ada di environment backend.
- Tiap nominal dienkripsi dengan IV acak, jadi nominal yang sama menghasilkan token berbeda.
- Token terikat ke konteksnya (user, jenis kolom, id aset) lewat AAD. Token yang dipindahkan ke baris lain gagal didekripsi.
- Karena database tidak bisa menghitung angka terenkripsi, **backend yang menghitung** selisih saldo dan snapshot networth, lalu menyimpannya secara atomik lewat fungsi database (`create_asset_enc`, `set_asset_balance_enc`, `delete_asset_enc`).
- Perubahan saldo bersamaan pada satu aset diamankan dengan compare-and-swap pada token dan antrean per user di backend. Antrean hanya berlaku per proses, jadi backend harus berjalan sebagai **satu instance** (paket gratis Render memang begitu).

## Menyimpan kunci (WAJIB)

**Jika kunci hilang, semua nominal tidak bisa dipulihkan.** Simpan di dua tempat:

1. **Environment Render** (variabel `ENCRYPTION_KEY`), supaya backend bisa berjalan.
2. **Password manager** (Bitwarden, 1Password, atau KeePassXC) sebagai cadangan. Idealnya ada satu salinan lagi di tempat terpisah, misalnya dicetak atau di flashdisk terenkripsi yang disimpan offline.

Jangan menyimpan kunci di repo git, chat, screenshot, atau catatan teks biasa yang tersinkron ke cloud. Nilai yang dipakai lokal ada di `backend/.env` (diabaikan git).

## Skrip

Semua dijalankan dari folder `backend`.

| Perintah | Fungsi |
|---|---|
| `npm run db:backup` | Ekspor semua tabel ke `backend/backups/*.json` (folder diabaikan git) |
| `npm run crypto:backfill -- --dry-run` | Hitung baris yang akan dienkripsi, tanpa menulis |
| `npm run crypto:backfill` | Enkripsi nominal lama. Aman diulang |
| `npm run crypto:verify` | Cek setiap token cocok dengan nominal aslinya |
| `npm run decrypt-user -- <username>` | Tampilkan aset terdekripsi satu user (untuk debugging) |

File backup berisi nominal asli selama data belum dikosongkan. Simpan dengan aman dan hapus bila sudah tidak diperlukan.

## Melihat saldo user saat ada bug

```powershell
cd backend
npm run decrypt-user -- namauser
```

Hasilnya tampil di terminal saja dan tidak disimpan. Butuh `ENCRYPTION_KEY` dan service role key, jadi hanya pemegang keduanya yang bisa. Pakai seperlunya. Sebagian besar bug bisa dilacak dengan akun uji dan angka palsu.

## Rilis ke production (urutan)

Migration dibuat dua tahap supaya aplikasi yang sedang live tidak terputus.

**Sudah dilakukan:**
- `004_encrypted_amounts.sql` diterapkan: kolom token ditambahkan, kolom lama dibuat boleh kosong. Aplikasi versi lama tetap jalan.
- Data lama sudah dienkripsi (`crypto:backfill`) dan lolos `crypto:verify`.

**Yang perlu dilakukan:**

1. **Cadangkan kunci.** Salin nilai `ENCRYPTION_KEY` dari `backend/.env` ke password manager.
2. **Isi `ENCRYPTION_KEY` di Render** (Environment) dengan nilai yang persis sama. Lakukan ini **sebelum** push, karena backend baru menolak start tanpa kunci.
3. **Commit dan push** kode backend. Render akan deploy otomatis.
4. **Cek production:** login, lihat aset, ubah saldo, buka grafik.
5. **Enkripsi sisa data baru:**
   ```powershell
   cd backend
   npm run crypto:backfill
   npm run crypto:verify      # harus "masalah=0" di semua tabel
   ```
6. **Backup lagi:** `npm run db:backup`.
7. **Jalankan `supabase/migrations/005_clear_plaintext_amounts.sql`** di SQL Editor. Ini mengosongkan nominal plaintext lama secara permanen. Migration akan membatalkan diri jika ada baris yang belum punya token.

Selama langkah 7 belum dilakukan, nominal asli masih terbaca di database.

### Jika perlu mundur

- Sebelum langkah 7: kode lama tidak otomatis bisa membaca perubahan yang dibuat backend baru (nominalnya disimpan sebagai token). Untuk kembali ke kode lama, nominal harus dikembalikan dari backup. Jadi hindari mundur setelah backend baru dipakai untuk mengubah data.
- Setelah langkah 7: pulihkan dari file backup bila diperlukan.

## Rotasi kunci

Token memuat versi (`v1`). Untuk mengganti kunci nanti, tambahkan dukungan versi `v2` di `lib/crypto.ts`, jalankan skrip yang mendekripsi dengan kunci lama dan mengenkripsi ulang dengan kunci baru, lalu ganti `ENCRYPTION_KEY`. Belum diimplementasikan.
