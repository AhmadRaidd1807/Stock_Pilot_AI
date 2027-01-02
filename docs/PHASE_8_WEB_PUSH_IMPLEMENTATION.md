# Phase 8 — Web Push & PWA

## Audit dan hasil implementasi

Audit awal: branch `revan`, HEAD `938c72b`, working tree bersih, tanpa rebase atau konflik. Semua pembaruan `main` pada commit tersebut sudah tersedia. Migration tertinggi 021; nomor 022 belum digunakan. Tidak ada reset, perubahan riwayat Git, commit, push, atau perubahan database produksi.

Sistem yang dipertahankan:

- `notifications`, `notification_reads`, Notification Bell, Notification Center `/notifikasi`, audience, severity, dedupe_key, resolved_at, dan read/unread.
- `automation_notify`, `list_notifications`, `mark_notifications_read`, reserve/save AI summary dan endpoint Phase 7.
- Otomasi database melalui `018_automation.sql` dan cron lima menit pada 019.
- Caller/Headers mengambil identitas melalui Supabase Auth dan profil server. Staff deactivation menggunakan `auth.users.banned_until`; migration 021 membuat `auth_role` menolak akun nonaktif.
- Logout lokal, sinkronisasi sesi Supabase, idle logout 15 menit, RBAC Owner/Admin/Staf.
- Vercel dua service (`app` Vite dan `backend` FastAPI). Tidak menggunakan background loop permanen.

## Arsitektur

Notification INSERT → trigger enqueue dalam transaksi yang sama → `push_deliveries` → scheduler memanggil dispatcher HTTP terautentikasi → atomic claim → pengecekan izin terkini → PyWebPush → OS/browser → Service Worker → `/notifikasi`.

Tidak ada notification center kedua dan tidak ada HTTP dari trigger INSERT. Jika enqueue gagal, notification/business transaction tetap bertahan dan ID event dicatat di `push_enqueue_failures`; claim berikutnya mencoba event gagal itu saja. Tidak ada backfill seluruh riwayat saat perangkat didaftarkan. Device yang dibuat setelah event tidak mendapat event lama melalui recovery.

Worker dibatasi maksimal 25 pekerjaan dan anggaran loop 20 detik per panggilan. Satu pekerjaan diklaim setiap iterasi. RPC timeout 4 detik, provider timeout 3 detik, await provider maksimal 8 detik. Sediakan durasi fungsi deployment minimal 45 detik; verifikasi batas aktual pada akun deployment. Tanpa scheduler, hanya pengiriman manual yang berjalan.

Database menggunakan `FOR UPDATE SKIP LOCKED`, lease 2 menit, token lease baru pada setiap claim, maksimal lima percobaan. Completion dengan token lama tidak boleh menimpa claim baru. Backoff eksponensial mulai 60 detik, maksimal dasar satu jam; Retry-After dapat menunda sampai satu hari. 404/410 menonaktifkan subscription, 429/5xx/network timeout dapat retry, redirect/4xx permanen gagal. `sent` berarti provider menerima, bukan pengguna membaca. Pengiriman bersifat at-least-once; tag notification ID menekan duplikasi tampilan.

Authorization diperiksa saat enqueue dan tepat sebelum worker memanggil pengirim: pemilik subscription, snapshot user delivery, current role/audience, banned status, preference, active subscription, resolved status. Worker tidak menggunakan JWT pengguna yang disimpan. Endpoint URL dan keys tidak dikembalikan oleh daftar perangkat.

## File

Dibuat:

- `supabase/migrations/022_web_push_notifications.sql`: subscriptions, preferences, deliveries, private rate limiter, enqueue failure recovery, RPC dan trigger.
- `supabase/setup/phase8_push_scheduler.sql`: setup opsional pg_cron + pg_net + Vault, terpisah dari migration.
- `backend/web_push.py`, `backend/push_worker.py`, `backend/generate_vapid.py`, `backend/test_web_push.py`.
- `src/lib/webPush.ts`, `src/components/PushSettings.tsx`.
- `public/sw.js`, `public/manifest.webmanifest`, icon 192/512, maskable 512 dan badge 96.
- `tests/web-push.test.mjs`, `supabase/tests/phase8_web_push_disposable.sql`, `supabase/tests/phase8_push_concurrency.py`.
- Dokumen implementasi ini dan `docs/PHASE_8_WEB_PUSH_TESTING.md`.

Diubah: backend main/requirements/.env.example, frontend App/auth/main/Settings, index.html, vercel.json. Kontribusi Phase 1–7 tetap dipertahankan. Tidak ada file logo StockPilot mandiri pada `public` (hanya login.jpg); ikon memakai monogram SP dan warna merek yang sudah digunakan UI. Ganti ikon dengan logo resmi bila asetnya tersedia.

## API

Semua endpoint pengguna memerlukan Caller dan Headers existing. ID pengguna dan role dari client ditolak.

| Method | Path | Fungsi |
|---|---|---|
| GET | `/api/v1/push/config` | enabled dan VAPID public key saja |
| POST | `/api/v1/push/subscribe` | endpoint, keys, device_name, browser, platform; idempotent |
| POST | `/api/v1/push/unsubscribe` | Lepaskan endpoint milik pemanggil |
| GET | `/api/v1/push/devices` | Metadata perangkat milik pemanggil tanpa keys/endpoint |
| DELETE | `/api/v1/push/devices/{id}` | Nonaktifkan perangkat sendiri |
| GET/PATCH | `/api/v1/push/preferences` | Baca/ubah preferensi sendiri |
| POST | `/api/v1/push/test` | `{ "id": "device UUID" }`, antrekan percobaan ke perangkat sendiri |
| POST | `/api/v1/internal/push/dispatch` | Bearer dispatcher secret, tidak menerima JWT login biasa |

Registration dibatasi 20/menit/akun dan test tiga/menit/akun melalui row locking/upsert database, berlaku lintas instance serverless. Test menggunakan queue sehingga tidak langsung tampil sebelum dispatcher dijalankan.

| Notification kind | Preference |
|---|---|
| stok | stock_alerts |
| kedaluwarsa | expiry_alerts |
| anomali | anomaly_alerts |
| draft_po | purchase_order_alerts |
| briefing, mingguan, laporan | report_alerts |
| kegagalan | failure_alerts |

Master `push_enabled` default false. Preferences tidak memberikan akses di luar audience/role.

## Instalasi lokal dan environment

Dari `D:\stockpilot-frontend`:

```powershell
npm install
backend\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
backend\.venv\Scripts\python.exe -m backend.generate_vapid
```

Generator menggunakan cryptography P-256 dari dependency PyWebPush dan menghasilkan public key uncompressed base64url serta private key PKCS8 DER base64url. Simpan hasil sendiri di `backend/.env.local`; jangan tempel private key ke chat, Git, frontend, atau generator online. Jangan jalankan generator berulang pada deployment yang sama; pergantian public key memerlukan pendaftaran ulang browser.

```dotenv
WEB_PUSH_ENABLED=false
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:email-operasional-anda@example.com
PUSH_DISPATCH_SECRET=
PUSH_BATCH_SIZE=25
PUSH_MAX_ATTEMPTS=5
LLM_DAILY_LIMIT=500
```

`PUSH_DISPATCH_SECRET` harus random minimal 32 karakter. Buat secara lokal, misalnya `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Jangan gunakan VAPID private key sebagai dispatcher secret.

Pertahankan `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` dan `FRONTEND_ORIGIN` backend existing. Service role dipakai hanya worker internal. Browser memperoleh VAPID public key dari `/push/config`; jangan menambahkan secret pada variabel `VITE_`.

Jalankan migration dan lengkapi environment dahulu, baru set `WEB_PUSH_ENABLED=true`. Disabled/missing config memberikan enabled=false tanpa menghentikan aplikasi existing.

```powershell
backend\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8001
npm run dev
```

Di terminal lain, dispatcher lokal satu kali:

```powershell
backend\.venv\Scripts\python.exe -m backend.push_worker
```

Worker CLI membaca `.env.local`, memanggil backend localhost dan hanya mencetak status HTTP. Ini fallback development; tidak menciptakan scheduler otomatis. Task Scheduler lokal dapat menjalankan perintah tersebut berulang selama backend dan komputer menyala.

## Supabase dan scheduler

1. Review migration 022, terutama dependent schema 018 dan 021. Terapkan dahulu pada staging/disposable Supabase. Jangan jalankan ulang CREATE migration yang sudah sukses.
2. Jalankan `022_web_push_notifications.sql` menggunakan SQL Editor berwenang. Schema notification existing tidak dihapus. Pastikan PostgREST reload selesai.
3. Jalankan transactional assertions dan concurrency test pada database lokal disposable sesuai dokumen testing, kemudian lakukan pengujian akun/perangkat staging.
4. Untuk pengiriman otomatis serverless, aktifkan pg_cron, pg_net dan Vault yang tersedia pada project. Buat secret lewat dashboard Vault: `stockpilot_push_url` berisi HTTPS URL lengkap `/api/v1/internal/push/dispatch`, dan `stockpilot_push_dispatch_secret` sama dengan backend. Tidak ada secret literal di SQL yang dikomit.
5. Review/jalankan `supabase/setup/phase8_push_scheduler.sql`. Job baru `stockpilot-web-push` memanggil tiap menit; job otomasi Phase 7 tidak diubah. Scheduler membaca secret dari Vault dan mengirim Bearer header ke backend.
6. Periksa `cron.job_run_details`, status HTTP `net._http_response`, dan hitungan status delivery melalui SQL Editor; jangan menampilkan endpoint/keys/header antrean pg_net dalam log bersama. Setup menutup akses PUBLIC/anon/authenticated ke tabel request/response pg_net dan decrypted Vault view.
7. Jika ekstensi/scheduler tidak tersedia pada akun gratis project, pengiriman otomatis belum aktif. Gunakan manual/local worker; tidak ada perpindahan ke layanan berbayar. Penggunaan tetap tunduk batas resource Supabase/Vercel project.

Monitoring tanpa secret:

```sql
select status,count(*) from public.push_deliveries group by status;
select count(*) as enqueue_failures from public.push_enqueue_failures;
select status,return_message,start_time from cron.job_run_details order by start_time desc limit 10;
```

Tidak ada retention deletion otomatis. Rencanakan pembersihan delivery terminal lama oleh operator sesuai kebijakan organisasi.

## Deployment Vercel

1. Instal dependencies dari lockfile/requirements, pastikan build sukses. Tidak ada deployment yang dilakukan sesi ini.
2. Pertahankan dua service existing, root frontend `.`, backend `backend`, entrypoint `main:app`.
3. Isi environment backend pada Preview/Production yang sesuai; gunakan pasangan VAPID dan dispatcher secret yang terpisah untuk staging bila domainnya berbeda. Frontend tetap menggunakan konfigurasi API existing.
4. Konfigurasi static routing menyertakan `/sw.js`, `/manifest.webmanifest`, dan `/icons/*` sebelum SPA fallback. SW diberi no-cache dan scope `/`.
5. Setelah deploy, verifikasi `GET /sw.js` mengembalikan JavaScript, manifest mengembalikan JSON manifest, icon PNG benar, bukan index.html. Periksa scope Service Worker pada DevTools dan origin API/CORS.
6. Verifikasi durasi fungsi cukup untuk dispatch maksimal sekitar 40 detik termasuk RPC terakhir; set batas minimal 45 detik jika didukung deployment. Cron pg_net memakai timeout 45 detik. Uji HTTPS staging dahulu, lalu arahkan secret URL Vault ke deployment final.
7. Pastikan deployment protection tidak memblokir scheduler. Jangan melemahkan proteksi frontend; gunakan endpoint deployment resmi yang dapat menerima internal authenticated request.

## Keamanan dan lifecycle

- Endpoint provider hanya hostname vendor spesifik FCM, Mozilla, Apple dan satu label `*.notify.windows.com`. HTTPS saja, tanpa custom port, credentials, fragment, private IP atau hostname arbitrer. DNS harus global saat pengiriman. Redirect provider ditolak dan environment proxy dinonaktifkan. Ekspansi provider perlu review eksplisit.
- Subscription tables dan queue RLS enabled tanpa direct grants untuk client. SECURITY DEFINER memakai search_path kosong. PUBLIC EXECUTE dicabut; authenticated hanya `push_manage`; service_role hanya RPC worker yang diperlukan.
- Database registration mengunci endpoint dan menolak pengambilalihan endpoint aktif akun lain. Transfer endpoint inactive menghapus subscription/queue akun sebelumnya dan menghasilkan device ID baru agar payload in-flight lama tidak cocok dengan binding akun baru. User delivery snapshot mencegah salah penerima setelah ownership berubah.
- UI meminta native permission hanya dari klik tombol. Nanti Saja disimpan per akun/perangkat; denied diarahkan ke browser settings. Unsupported tetap dapat memakai Notification Center. SW tidak menyimpan JWT atau cache API, auth, inventory, finansial.
- Logout terlebih dahulu mengosongkan binding browser/SW, menutup notifikasi yang masih tampil, menonaktifkan endpoint akun lewat API dan unsubscribe native. Pembersihan tidak menonaktifkan perangkat lain. Logout menunggu maksimal lima detik untuk cleanup; sign-out tidak tergantung ketersediaan server push. Callback SIGNED_OUT juga memulai pembersihan lokal. Setelah perbaikan Android, account switching membersihkan binding lokal dan memeriksa ownership melalui backend; subscription native yang masih valid tidak dihapus otomatis. Penggantian subscription memerlukan pemulihan dengan konfirmasi bila ownership tetap ditolak atau subscription terbukti expired/incomplete/key-mismatch.
- Binding device ID di IndexedDB SW memfilter notifikasi yang sudah in-flight setelah logout/switch. Hanya identifier perangkat acak yang disimpan, tanpa identitas akun/JWT. Payload hanya title generik, teks generik, tag, device ID dan route internal.
- Offline/logout race: unsubscribe ke provider atau update server dapat gagal saat offline. Job yang telah diterima provider tidak dapat ditarik. Ada celah kecil antara authorization terakhir dan request provider; payload generik dan binding lokal membatasi dampaknya. Push tidak boleh dijadikan bukti authorization atau audit transaksi.
- SW tidak mengubah read/unread; Notification Center tetap menggunakan mekanisme existing. Update SW tidak memaksa reload atau mengubah session. Rotasi subscription (`pushsubscriptionchange`) membersihkan binding; pengguna menghubungkan ulang dari Settings setelah login berikutnya.

## Kompatibilitas penggunaan AI

`LLM_DAILY_LIMIT=500` sekarang aktif pada env example. Tidak mengubah kuota provider Gemini/OpenAI dan bukan enforcement jumlah request provider. Existing `/agent/usage` menghitung agent_runs mode llm sejak awal window dan membatasi query 1000 baris. Satu run bisa membuat beberapa actual LLM requests, sedangkan ringkasan notification juga bukan agent_runs. Maka indikator tersebut estimasi dan bisa berbeda dari dashboard provider. `automation_settings.ai_daily_limit` tetap memiliki batas dan fungsi existing, tidak dinaikkan ke 500. Web Push tidak memanggil LLM.

## Validasi dan batas penyelesaian

Lihat `PHASE_8_WEB_PUSH_TESTING.md` untuk hasil terukur dan checklist. Instalasi dependency baru diblokir network sandbox; package existing `xlsx-js-style` belum tersedia lokal. Migration, scheduler, VAPID live dan penerimaan OS belum dijalankan. Ini implementasi kode yang memerlukan setup dan acceptance; bukan pernyataan bahwa push produksi sudah aktif.

Referensi primer yang diperiksa: https://github.com/web-push-libs/pywebpush , https://github.com/web-push-libs/vapid , https://supabase.com/docs/guides/functions/schedule-functions , https://supabase.com/docs/guides/database/extensions/pg_net , https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/ .
