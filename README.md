# StockPilot AI

Foundation Phase 1 untuk tim pada branch revan. Frontend React memakai Supabase Auth, FastAPI mengatur daftar akun serta pembuatan akun staf. Dashboard dan modul operasional membaca Supabase melalui FastAPI.

## Menjalankan lokal

1. Gunakan Node yang kompatibel dengan lockfile, lalu jalankan `npm ci` jika dependency belum terpasang.
2. Salin `.env.example` ke `.env.local` hanya jika file lokal belum ada. Isi public key project tim. Project URL dan VITE_API_URL sudah dicontohkan.
3. Di direktori proyek jalankan `npm run dev`. Untuk build gunakan `npm run build`.
4. Buat virtual environment dengan `python -m venv backend/.venv`. Pada Windows jalankan `backend\.venv\Scripts\python -m pip install -r backend/requirements.txt`.
5. Salin `backend/.env.example` ke `backend/.env.local` jika belum ada. Atur SUPABASE_URL dan SUPABASE_ANON_KEY ke project yang sama. SUPABASE_SERVICE_ROLE_KEY hanya disimpan di backend. Isi dengan secret key atau legacy service role key. FRONTEND_ORIGIN harus cocok persis dengan origin browser.
6. Jalankan `backend\.venv\Scripts\python -m uvicorn backend.main:app --port 8000`. GET /api/v1/health memeriksa proses API. GET /api/v1/me memerlukan bearer token dan memeriksa Auth serta profil.

Saat deployment, gunakan HTTPS untuk frontend dan API. Tetapkan VITE_API_URL saat frontend dibangun dan FRONTEND_ORIGIN di backend. Vercel rewrite yang tersedia melayani SPA.

## Keamanan dan deployment

Terapkan [migrasi 022](supabase/migrations/022_backend_security.sql) setelah skema sampai 021 tersedia. Uji dahulu di staging. Hook `pgrst.db_pre_request` membatasi seluruh Data API proyek Supabase, termasuk klien lain yang memakai token pengguna. Jika ada hook sebelumnya, gabungkan pemeriksaan sesuai konfigurasi proyek. Migrasi menghentikan instalasi jika mendeteksi hook pada role authenticator. Jangan menambahkan schema `stockpilot_private` ke daftar schema yang diekspos.

Gunakan `SUPABASE_SERVICE_ROLE_KEY` hanya pada backend. Saat permintaan pertama yang terautentikasi, backend mendaftarkan digest bukti akses. Setelah rotasi kunci, hentikan instance dengan kunci lama dan mulai ulang backend. Periksa bahwa permintaan langsung ke Data API memakai token pengguna ditolak dan permintaan melalui FastAPI berhasil. Supabase Auth tetap digunakan untuk login dan pengaturan keamanan pribadi. Tinjau izin Realtime dan Storage secara terpisah jika diaktifkan.

Semua endpoint FastAPI termasuk health memerlukan `Authorization: Bearer <access_token>`. Dokumentasi OpenAPI publik dimatikan. Gunakan `VITE_API_URL` dengan akhiran `/api/v1`. Di luar localhost gunakan HTTPS. API memetakan enum database `staf` ke `staff` pada profil.

| Akses | Endpoint relatif terhadap /api/v1 |
|---|---|
| Owner dan admin | `POST /stock-assignments` dengan `staff_id` dan `product_id`, `GET /stock-assignments`, `DELETE /stock-assignments/{id}` |
| Staff sesuai penugasan, admin dan owner | `GET /products`, `POST /stock-counts` dengan `product_id`, `expected_stock`, `physical_stock` dan `reason` |
| Owner dan admin | `GET /stock-counts?status=pending` dan `POST /stock-counts/{id}/decision` dengan `decision` bernilai `approved` atau `rejected`. Jika selisih diterapkan ke produk dengan batch, kirim `batch_id` yang sesuai. |
| Owner dan admin | `POST /users` dengan `full_name`, `email`, `password` (12�72 karakter) dan opsional `role`. `PATCH /users/{id}` mengubah nama atau role. `POST /users/{id}/status` menerima boolean `active`. Admin hanya mengelola staff. |
| Owner | Laporan akhir, pengelolaan seluruh role, `DELETE /users/{id}`, `DELETE /products/{id}` dan `DELETE /audit-logs/{id}`. Relasi database dapat mencegah penghapusan. |

Hanya satu hasil tertunda per produk. Jika saldo berubah, tolak hasil lama dan lakukan hitung ulang. Admin tidak dapat menyetujui hasilnya sendiri. Persetujuan menerapkan satu selisih ke satu batch. Penugasan, riwayat dan keputusan opname menggunakan API tanpa menambahkan layar baru. Status nonaktif baru berlaku pada akses aplikasi. Akun yang diblokir di Supabase Auth sebelum migrasi memerlukan owner untuk membuka blokir Auth.

## Review sebelum mengaktifkan provisioning

- Jalankan `supabase/checks/phase_1_readonly.sql` di SQL Editor dan bandingkan dengan `docs/PHASE_1_AUDIT.md`. Tinjau kesembilan tabel, FK, enum/default role staf, policy, grants, isi fungsi serta trigger aktif pada auth.users. Pastikan setiap akun memiliki profil. Verifikasi trigger mengisi role staf tanpa mempercayai metadata pengguna.
- Periksa Authentication settings agar pendaftaran publik dinonaktifkan. Tinjau juga provider login yang aktif. Hubungkan secret provisioning hanya sesudah konfigurasi tersebut terverifikasi.
- Migration tambahan `002_readonly_profiles.sql` mencabut operasi tulis profil bagi klien dan menghapus policy update Owner lama. Periksa grant tingkat kolom dan policy tambahan di server. Minta persetujuan sebelum penerapan. Simpan definisi policy dan grant live jika rollback diperlukan. Trigger profil SECURITY DEFINER memerlukan hak insert milik pembuat fungsi.
- Migration awal dan seed adalah arsip baseline. Menjalankan ulang pada project bersama berisiko konflik dan menggandakan data.
- Uji dengan akun terpisah untuk ketiga role pada lingkungan yang disetujui. Cek login, reload, logout, navigasi langsung /akun/, daftar pengguna dan penolakan POST bagi staf dan larangan eskalasi role bagi admin. Uji duplikasi email serta profil yang hilang. Passkey memerlukan dukungan perangkat, origin aman dan konfigurasi Auth yang sesuai.

## Pengujian lokal

Jalankan `backend\.venv\Scripts\python -m unittest backend.test_accounts` dari root setelah dependency terpasang. Suite menggunakan mock HTTP upstream untuk memeriksa matriks akses, sesi invalid, profil hilang, pembatasan role dan duplikasi email.

## Verifikasi koneksi Phase 1

Gunakan virtual environment backend yang sudah terpasang. Buka aplikasi di http://localhost:5173/login. FastAPI di http://localhost:8000/ menyajikan informasi REST API, dokumentasi di /docs dan status di /api/v1/health. Jika port frontend berbeda, samakan FRONTEND_ORIGIN di backend dengan origin yang tampil pada Vite lalu restart backend. Mulai ulang Vite setelah mengedit env dan build ulang untuk deployment.

Base URL akun mencakup /api/v1 karena client menambahkan /users. Untuk memeriksa pasangan URL dan publishable key tanpa menampilkan credential, jalankan dari root project pada CMD:

```cmd
backend\.venv\Scripts\python -c "from dotenv import dotenv_values; import httpx; c=dotenv_values('.env.local'); print(httpx.get(c['VITE_SUPABASE_URL']+'/auth/v1/settings', headers={'apikey':c['VITE_SUPABASE_ANON_KEY']}, timeout=15).status_code)"
```

HTTP 200 mengonfirmasi koneksi settings. HTTP 401 berarti pasangan URL dan key yang dikirim ditolak. Sesudah mendapat 200, masuk dengan akun Owner melalui form, buka Daftar akun, pastikan daftar termuat tanpa form pembuatan staf, refresh, lalu keluar dan coba buka /akun lagi. Simpan password hanya di perangkat pengguna.

## Audit pembuatan staf

Terapkan migration 003_staff_creation_audit.sql hanya setelah review dan persetujuan. Periksa grants dan RLS dengan supabase/checks/staff_audit_readonly.sql. Sesudah migration, service_role harus dapat mengeksekusi fungsi record_staff_creation, sedangkan anon dan authenticated tidak. Periksa juga audit_read untuk manager dan hak SELECT authenticated. Deployment backend dan frontend menggunakan API versi ini harus dikoordinasikan dengan migration.

POST /api/v1/users mengembalikan 201 setelah profil staf dan pencatatan STAFF_ACCOUNT_CREATED terkonfirmasi. HTTP 202 berarti akun Authentication sudah dibuat dan pencatatan belum terkonfirmasi. Setelah memeriksa koneksi, migration, dan keberadaan profil, Admin pembuat membuka Daftar akun lalu memilih **Periksa audit** pada baris staf tersebut. Ini juga berlaku jika browser kehilangan respons sesudah akun dibuat. Endpoint POST /api/v1/users/{staff_id}/reconcile-audit memverifikasi marker pembuat di app_metadata Auth dan mengonfirmasi atau melengkapi satu catatan. Akun lama tanpa marker memerlukan bukti pembuat terpisah untuk backfill melalui proses yang direview. Jika profil belum tersedia, gunakan UUID dari respons 202 untuk investigasi trigger sebelum rekonsiliasi.

GET /api/v1/audit-logs menerima offset, limit (1–100), action dan result. Bandingkan hasil di halaman Audit Log dan sesudah refresh. Untuk uji baca live di SQL Editor:

```sql
select actor_id, actor_label, entity, result, created_at
from public.audit_logs where action = 'STAFF_ACCOUNT_CREATED'
order by created_at desc, id desc limit 25;
```

### Jika Daftar akun gagal memuat saat development

Jalankan FastAPI dan Vite dalam dua terminal dari root project. Login memakai Supabase langsung, sedangkan Daftar akun dan Audit Log membutuhkan proses FastAPI. Untuk mengecek proses tersebut, buka http://localhost:8000/api/v1/health. Jika koneksi ditolak, jalankan `backend\.venv\Scripts\python -m uvicorn backend.main:app --reload --port 8000`, tunggu startup selesai, lalu klik **Muat ulang**. Jika health merespons tetapi browser memblokir request, cocokkan origin Vite dengan FRONTEND_ORIGIN. Konfigurasi development mengizinkan localhost dan 127.0.0.1 pada port 5173 dan 5174. Untuk port atau domain lain, atur origin yang persis dan restart FastAPI.

## Agen AI dan approval PO

1. Review lalu jalankan `supabase/migrations/004_agent_approval.sql` (butuh 001 sampai 003).
2. Di `backend/.env.local` isi `LLM_API_KEY` dan `LLM_MODEL`. Untuk Gemini isi juga `LLM_BASE_URL` (lihat `backend/.env.example`). Model harus mendukung function calling.
3. Restart FastAPI, masuk sebagai Admin atau Owner, buka Asisten AI.

Tool agen: `make_plan`, `get_inventory_status`, `get_sales_history`, `calculate_reorder_recommendation`, `create_purchase_order_draft`. Tidak ada tool approval. Keputusan hanya lewat akun Owner, dan database memeriksa ulang harga, supplier, stok, dan total sebelum menyetujui.

Tes: `backend\.venv\Scripts\python -m unittest backend.test_accounts backend.test_agent`

## Phase 2 operasional

Panduan modul dan endpoint ada di docs/PHASE_2_IMPLEMENTATION.md. Review migration 005 dan 006 serta preflight melalui docs/PHASE_2_DATABASE_REVIEW.md sebelum mengaktifkan modul operasional. Tes: backend\.venv\Scripts\python -m unittest backend.test_accounts backend.test_operations. Skenario staging ada di docs/PHASE_2_MANUAL_TESTING.md.

## Phase 3 · Pengadaan

Buka Purchase Order untuk membuat draft, menandai pesanan dan menerima barang. Keputusan Owner tetap tersedia di Persetujuan PO. Review migration 008 dan cek katalog sebelum deployment. Lihat [implementasi](docs/PHASE_3_IMPLEMENTATION.md), [review database](docs/PHASE_3_DATABASE_REVIEW.md) dan [hasil uji](docs/PHASE_3_TEST_REPORT.md).

Status Phase 3: kode pengadaan memerlukan migration 008 dan belum diverifikasi pada database bersama. Review docs/PHASE_3_DATABASE_REVIEW.md, docs/PHASE_3_TEST_REPORT.md, dan docs/PHASE_3_MANUAL_TESTING.md sebelum deployment. Laporan memakai sampel maksimal 100 baris per sumber; run jadwal hanya mencatat waktu dan belum menjalankan pekerjaan otomatis.
