<div align="center">

# MoneyMovement

**Catat aset, pantau utang, dan lihat networth kamu berkembang dari waktu ke waktu.**

### 🔗 [moneymovement.alghaz-h.workers.dev](https://moneymovement.alghaz-h.workers.dev)

<sub>Dijalankan di paket gratis, jadi akses pertama setelah lama tidak dipakai bisa butuh sekitar satu menit.</sub>

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5DA9E9?logo=typescript&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)

</div>

---

## Tentang aplikasi

MoneyMovement adalah aplikasi web untuk mencatat kekayaan pribadi secara manual. Kamu memasukkan saldo di setiap bank, nilai investasi, dan sisa utang. Aplikasi menghitung networth kamu, menyimpan riwayat setiap perubahan, dan menampilkannya dalam grafik.

Tampilan dibuat **mobile-first**, jadi nyaman dipakai dari HP. Di tablet dan laptop, tampilannya berubah menjadi sidebar dengan dashboard dua kolom.

> **Networth = Cash + Investasi − Liabilitas**

### Fitur

- **Akun pribadi.** Daftar dengan username, email, nomor telepon, dan password. Login dengan username dan password. Setiap user hanya bisa melihat datanya sendiri.
- **Tiga jenis catatan.**
  - **Cash:** saldo per bank, e-wallet, atau tunai.
  - **Investasi:** nilai saham, crypto, emas, reksa dana, dan lainnya (diinput manual).
  - **Liabilitas:** sisa utang seperti KPR, kartu kredit, dan cicilan. Nilainya mengurangi networth.
- **Update saldo dengan riwayat.** Tekan **Update**, masukkan nilai baru, dan aplikasi mencatat selisih (misalnya `+Rp 5.000.000`) beserta waktunya.
- **Grafik networth.** Pilih rentang 1 bulan, 3 bulan, 6 bulan, 1 tahun, atau 2 tahun. Setiap perubahan saldo otomatis menjadi titik di grafik.
- **Komposisi dalam persen.** Lihat berapa persen aset kamu ada di cash dan di investasi, per kategori, serta rasio utang terhadap total aset.
- **Sembunyikan saldo.** Satu tombol ikon mata menyamarkan semua nominal (`Rp ••••••••`). Pilihannya diingat di browser.
- **Responsif.** HP memakai navigasi bawah, tablet dan laptop memakai sidebar dan dialog di tengah layar.

---

## Tampilan

<table>
  <tr>
    <td align="center"><b>Dashboard networth</b><br/><img src="docs/screenshots/01-dashboard.png" width="240" alt="Dashboard networth"/></td>
    <td align="center"><b>Grafik, komposisi, dan liabilitas</b><br/><img src="docs/screenshots/02-komposisi.png" width="240" alt="Grafik dan komposisi aset"/></td>
    <td align="center"><b>Cash</b><br/><img src="docs/screenshots/03-cash.png" width="240" alt="Halaman Cash"/></td>
  </tr>
  <tr>
    <td align="center"><b>Investasi</b><br/><img src="docs/screenshots/04-investasi.png" width="240" alt="Halaman Investasi"/></td>
    <td align="center"><b>Liabilitas</b><br/><img src="docs/screenshots/05-liabilitas.png" width="240" alt="Halaman Liabilitas"/></td>
    <td></td>
  </tr>
</table>

---

## Teknologi

| Bagian | Teknologi |
|---|---|
| Frontend | React, Vite, TypeScript, React Router, Recharts |
| Backend (API Gateway) | Node.js, Fastify, TypeScript, Zod |
| Database & autentikasi | Supabase (PostgreSQL, Supabase Auth, Row Level Security) |
| Deployment gratis | Cloudflare (frontend), Render (backend), Supabase (database) |

## Cara kerja

```mermaid
flowchart LR
  A[Browser / HP] -->|/api/v1| B[API Gateway<br/>Fastify]
  B -->|JWT user + RLS| C[(Supabase<br/>PostgreSQL)]
  B -.->|service role:<br/>register & login saja| C
```

Backend bertindak sebagai **API Gateway**: satu pintu masuk yang menangani header keamanan, CORS, pembatasan request, pengecekan token, dan validasi input sebelum meneruskan ke database.

- Query data user memakai **JWT milik user**, sehingga aturan **Row Level Security** di database tetap berlaku.
- **Service role key** hanya dipakai backend untuk membuat akun dan mencari username saat login. Key ini tidak pernah dikirim ke frontend.
- **Nominal dienkripsi** (AES-256-GCM) oleh backend sebelum disimpan, jadi isi tabel di dashboard database tampak sebagai teks acak. Backend menghitung selisih saldo dan snapshot networth, lalu menyimpannya secara atomik lewat fungsi database. Detail dan cara merilisnya ada di [docs/enkripsi-nominal.md](docs/enkripsi-nominal.md).

### Struktur proyek

```
MoneyMovement/
├─ frontend/          React + Vite (UI mobile-first)
├─ backend/           Fastify API Gateway
│  └─ src/
│     ├─ gateway/     autentikasi & validasi input
│     ├─ lib/         klien Supabase, enkripsi nominal, antrean per user, error
│     ├─ scripts/     backup, backfill/verifikasi enkripsi, decrypt-user
│     └─ modules/     auth, assets, networth
│        └─ <modul>/  *.routes.ts · *.schemas.ts · *.service.ts
├─ supabase/
│  └─ migrations/     skema database (001 sampai 005)
├─ postman/           koleksi & environment Postman
├─ docs/              dokumentasi (enkripsi nominal) dan screenshot
├─ docs/screenshots/  gambar untuk README
└─ render.yaml        konfigurasi deploy backend di Render
```

Setiap modul backend memisahkan tiga hal: **routes** (HTTP, validasi, response), **schemas** (aturan input Zod), dan **service** (logika bisnis dan akses database tanpa ketergantungan ke Fastify).

---

## Menjalankan di komputer sendiri

### Prasyarat

- Node.js 22 atau lebih baru
- Project [Supabase](https://supabase.com) (paket gratis cukup)

### 1. Siapkan database

Buka Supabase Dashboard > **SQL Editor**, lalu jalankan isi file berikut **berurutan**:

1. `supabase/migrations/001_init.sql`
2. `supabase/migrations/002_asset_balance_changes.sql`
3. `supabase/migrations/003_liabilities.sql`
4. `supabase/migrations/004_encrypted_amounts.sql`

`005_clear_plaintext_amounts.sql` **jangan** dijalankan di awal. File itu hanya dipakai pada rilis enkripsi di instalasi yang sudah berisi data (lihat [docs/enkripsi-nominal.md](docs/enkripsi-nominal.md)). Pada database kosong, melewatinya aman.

### 2. Jalankan backend

```powershell
cd backend
Copy-Item .env.example .env      # lalu isi nilainya (lihat tabel di bawah)
npm install
npm run dev                      # http://localhost:4000
```

| Variabel | Keterangan |
|---|---|
| `SUPABASE_URL` | URL project, misalnya `https://xxxx.supabase.co` |
| `SUPABASE_ANON_KEY` | Key publik (`anon` atau `sb_publishable_...`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Rahasia.** Key admin (`service_role` atau `sb_secret_...`). Jangan di-commit |
| `ENCRYPTION_KEY` | **Rahasia.** Kunci enkripsi nominal, 32 byte acak dalam base64. Buat dengan `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. **Cadangkan di password manager: jika hilang, nominal tidak bisa dibaca lagi** |
| `CORS_ORIGIN` | Alamat frontend yang diizinkan. Pisahkan dengan koma kalau lebih dari satu |
| `PORT` | Port server, default `4000` |

Key ada di Supabase Dashboard > **Project Settings > API**.

### 3. Jalankan frontend

```powershell
cd frontend
npm install
npm run dev                      # http://localhost:5173
```

Saat development, request `/api` otomatis diteruskan ke backend lewat proxy Vite. Untuk mencoba dari HP di jaringan Wi-Fi yang sama, buka `http://<IP-laptop>:5173`.

### Perintah yang tersedia

| Lokasi | Perintah | Fungsi |
|---|---|---|
| `backend` | `npm run dev` | Jalankan server dengan auto-reload |
| `backend` | `npm run build` / `npm start` | Build dan jalankan versi production |
| `backend` | `npm run typecheck` | Cek tipe TypeScript |
| `backend` | `npm run lint` | Cek kode dengan ESLint |
| `backend` | `npm run format` / `format:check` | Rapikan / cek format dengan Prettier |
| `backend` | `npm run db:backup` | Ekspor semua tabel ke `backend/backups/` (diabaikan git) |
| `backend` | `npm run crypto:backfill` / `crypto:verify` | Enkripsi data lama / verifikasi hasilnya |
| `backend` | `npm run decrypt-user -- <username>` | Lihat aset terdekripsi satu user (untuk debugging) |
| `frontend` | `npm run dev` | Jalankan Vite dev server |
| `frontend` | `npm run build` | Cek tipe dan build production ke `dist/` |

---

## API

Semua endpoint memakai prefix `/api/v1`. Endpoint bertanda Bearer butuh header `Authorization: Bearer <accessToken>`.

| Method | Path | Auth | Keterangan |
|---|---|---|---|
| POST | `/auth/register` | - | `{ username, email, phone, password }` |
| POST | `/auth/login` | - | `{ username, password }` |
| POST | `/auth/refresh` | - | `{ refreshToken }` |
| GET | `/auth/me` | Bearer | Profil user |
| GET | `/assets?type=cash\|investment\|liability` | Bearer | Daftar aset |
| POST | `/assets` | Bearer | `{ type, name, category, balance }`. Untuk `liability`, `balance` adalah sisa utang (positif) |
| PATCH | `/assets/:id` | Bearer | `{ name?, category?, balance? }` |
| DELETE | `/assets/:id` | Bearer | Hapus aset beserta riwayatnya |
| POST | `/assets/:id/balance` | Bearer | `{ balance }`. Set saldo baru, response berisi selisih dan timestamp |
| GET | `/assets/:id/balance-changes?limit=20` | Bearer | Riwayat perubahan saldo, terbaru di atas |
| GET | `/networth/summary` | Bearer | Total cash, investasi, liabilitas, networth, dan total per kategori |
| GET | `/networth/history?range=1M\|3M\|6M\|1Y\|2Y` | Bearer | Titik grafik harian (zona waktu WIB) |

Format error: `{ "error": { "code", "message", "details"? } }`

**Postman:** koleksi dan environment ada di folder `postman/`. Import kedua file tersebut, pilih environment **MoneyMovement Local**, lalu jalankan folder **Auth** terlebih dulu. Token tersimpan otomatis dan dipakai request lain.

### Cara kerja riwayat networth

Setiap kali aset dibuat, saldonya berubah, atau dihapus, backend menyimpan satu baris terenkripsi di `networth_snapshots`. Grafik mengambil **nilai terakhir per hari** (zona Asia/Jakarta), ditambah nilai yang berlaku di awal rentang, lalu garisnya diperpanjang sampai hari ini. Mengganti nama aset tidak membuat titik baru.

---

## Keamanan

- **Row Level Security** di semua tabel: user hanya bisa membaca dan mengubah datanya sendiri. Riwayat saldo dan snapshot hanya bisa ditulis lewat fungsi database yang memeriksa pemilik data, tidak lewat insert langsung.
- **Enkripsi nominal** AES-256-GCM: saldo, riwayat saldo, dan snapshot networth tersimpan sebagai token terenkripsi, terikat ke user dan baris datanya. Pemilik aplikasi tetap bisa mendekripsi lewat skrip yang butuh kunci, jadi ini melindungi dari database atau backup yang bocor, bukan dari pemilik. Lihat [docs/enkripsi-nominal.md](docs/enkripsi-nominal.md).
- **Validasi input** dengan Zod di semua endpoint.
- **Header keamanan** (Helmet), **CORS** dengan daftar origin yang diizinkan, dan **pembatasan request**: 120 per menit secara umum, 10 per menit untuk register, login, dan refresh.
- **Pesan login yang sama** untuk username yang tidak ada dan password yang salah, supaya username tidak bisa ditebak.
- **Log tidak menyimpan** header `Authorization`, password, maupun refresh token.

---

## Deployment gratis

Kombinasi yang dipakai: **Supabase** (database), **Render** (backend), dan **Cloudflare** (frontend).

### Backend di Render

1. Push repo ke GitHub, lalu di Render pilih **New > Blueprint** dan arahkan ke repo ini. Render membaca `render.yaml`.
2. Isi environment variable: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY` (salin persis dari `backend/.env`), dan `CORS_ORIGIN`.
3. `CORS_ORIGIN` harus **persis** sama dengan alamat frontend, misalnya `https://namaproject.namaakun.workers.dev`. Tanpa garis miring di akhir, dan harus `https`.
4. Cek `https://<url-render>/health`. Hasilnya harus `{"status":"ok"}`.

### Frontend di Cloudflare

1. Hubungkan repo di Cloudflare, lalu isi:
   - Root directory: `frontend`
   - Build command: `npm run build`
   - Output directory: `dist`
2. Tambahkan **build variable** `VITE_API_BASE_URL` dengan nilai `https://<url-render>/api/v1`.
3. Variabel ini dibaca saat build. Kalau diubah, jalankan build ulang.

### Hal yang perlu diketahui di paket gratis

- Backend di Render tidur setelah 15 menit tanpa request. Request pertama sesudahnya bisa butuh 30 sampai 60 detik.
- Project Supabase gratis dijeda kalau hampir tidak ada aktivitas selama seminggu. Datanya tetap aman dan bisa di-resume dari dashboard.
- Batas paket gratis bisa berubah. Cek ulang halaman harga masing-masing layanan.

---

## Batasan saat ini

- Email tidak diverifikasi saat register.
- Token login disimpan di `localStorage`. Untuk penggunaan serius, cookie `httpOnly` lebih aman.
- Hanya mata uang Rupiah (IDR).
- Nilai investasi diinput manual, belum mengambil harga pasar secara otomatis.
- Belum ada impor mutasi dari e-statement bank.

## Ide pengembangan

- Impor e-statement PDF atau CSV dari bank
- Kategori Properti dan Kendaraan sebagai aset
- Harga saham dan crypto otomatis
- Aplikasi Android (PWA atau Capacitor)
- Multi-mata uang
