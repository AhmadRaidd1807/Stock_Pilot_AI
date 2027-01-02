# Phase 8 — Pengujian Web Push

## Status pengujian sesi implementasi

| Lapisan | Hasil | Cakupan / keterbatasan |
|---|---|---|
| Seluruh backend unittest | 180 dijalankan; 179 PASS, 1 SKIP | Upstream menggunakan MockTransport/fixtures; bukan Supabase atau provider produksi |
| Backend Web Push | 23 dijalankan; 22 PASS, 1 SKIP | API, isolasi identitas RPC, validasi URL/payload, rate/ownership error propagation, dispatcher auth, retry, expired subscription, timeout, generic payload, no redirects |
| VAPID roundtrip nyata | SKIP | cryptography/PyWebPush belum terpasang; instalasi PyPI ditolak network sandbox |
| Frontend helpers existing | 9 PASS | Reporting helpers existing |
| Frontend Web Push / SW | 11 PASS | VM menjalankan source JS SW, navigasi same-origin, click/focus/open, device binding, malformed payload, izin dari aksi eksplisit, denied/unsupported, no fetch cache handler |
| TypeScript project | BLOCKED | TS2307: `xlsx-js-style` existing pada Reports.tsx belum terpasang. Tidak ada error tambahan yang dilaporkan compiler pada file Phase 8 |
| Production build | BLOCKED | `npm run build` berhenti pada dependency tersebut; Vite build langsung juga gagal resolve xlsx-js-style |
| npm offline install | BLOCKED | Paket xlsx-js-style tidak ada di cache |
| Syntax Python + JSON | PASS | Parser AST file Python baru, manifest dan vercel.json |
| git diff --check | PASS | Tidak ada conflict markers/whitespace error pada diff saat verifikasi |
| Supabase migration/RLS live | BELUM DIJALANKAN | Tidak ada koneksi database disposable yang digunakan |
| Queue locking/concurrency live | BELUM DIJALANKAN | Script integration disediakan, perlu PostgreSQL lokal disposable |
| Device/browser nyata, scheduler dan HTTPS deployment | BELUM DIJALANKAN | Tidak ada klaim push telah tampil pada OS atau produksi |

Mock API tests memverifikasi RPC menerima JWT pemanggil dan meneruskan penolakan ownership/rate limit. Itu bukan bukti independent bahwa SQL RLS, queue deduplication atau row locks bekerja pada PostgreSQL; gunakan integration scripts di bawah.

Full backend suite mencakup regression automation, notification center, usage endpoint dan business logic existing. Beberapa test fixture runner mencetak teks FAIL sebagai bagian dari negative-path test; penilaian unittest menggunakan exit code dan summary, bukan teks fixture tersebut.

## Menjalankan ulang automated tests

Dari root workspace, setelah dependencies dipasang:

```powershell
$env:STOCKPILOT_DISABLE_DOTENV='1'
$modules = Get-ChildItem backend/test_*.py | ForEach-Object { 'backend.' + $_.BaseName }
& backend/.venv/Scripts/python.exe -m unittest @modules
node --experimental-strip-types --test tests/reporting.test.ts tests/web-push.test.mjs
npm run build
git diff --check
```

Backend adalah namespace package tanpa `__init__.py`; gunakan daftar modul di atas. `unittest discover -s backend -t .` tidak sesuai struktur existing.

Test Web Push sendiri:

```powershell
backend/.venv/Scripts/python.exe -m unittest backend.test_web_push -v
```

Provider selalu dimock. Tidak ada notifikasi nyata dikirim dalam automated suite. Test API memock verifier EC untuk menguji boundary HTTP jika dependency belum terpasang; satu test terpisah memeriksa generator VAPID dan point validation nyata ketika cryptography/PyWebPush tersedia.

## Integration database disposable

Jangan memakai database tim/produksi. Gunakan Supabase lokal kosong dengan schema/migrations existing dan migration 022. Tidak ada script ini yang memanggil provider push.

1. Hentikan scheduler/worker pada database uji.
2. Jalankan `supabase/tests/phase8_web_push_disposable.sql` pada SQL Editor lokal sebagai database owner. Script membuat user/subscription/notifikasi sementara dan melakukan rollback seluruh transaksi. NOTICE sukses harus muncul; jika exception muncul, rollback dan perbaiki dahulu.
3. Assertions meliputi privilege boundary, unauthenticated RPC, registration idempotent, multi-device, cross-account endpoint/delete rejection, opt-out/no-history-backfill, test rate limit, role/audience, banned user, preferences, resolved notification, deduplication, leased claim, stale token, expired lease, attempt cap, logout dan ownership transfer.
4. Uji concurrency pada dua koneksi nyata:

```powershell
backend/.venv/Scripts/python.exe -m pip install 'psycopg[binary]'
$env:PHASE8_DISPOSABLE_DB='YES'
# Isi DSN lokal sendiri, jangan commit atau bagikan password.
$env:PHASE8_TEST_DSN='postgresql://LOCAL_USER:LOCAL_PASSWORD@127.0.0.1:54322/postgres'
backend/.venv/Scripts/python.exe supabase/tests/phase8_push_concurrency.py
```

Script menolak hostname non-local, membutuhkan queue awal kosong, membuat fixture dengan UUID baru, menjalankan dua transaksi saat lock pertama masih terbuka, lalu membersihkan fixture. Pastikan tidak ada worker lain aktif selama uji. Jangan menyatakan concurrency PASS berdasarkan mock dispatcher saja.

## Manual acceptance staging

Gunakan akun uji Owner/Admin/Staf, HTTPS staging dan VAPID staging. Jangan gunakan notifikasi percobaan pada akun produksi tanpa otorisasi. Semua baris di bawah berstatus BELUM DIUJI sampai operator mengisi hasil dan bukti.

| ID | Skenario | Langkah dan hasil yang diharapkan | Status |
|---|---|---|---|
| M01 | Chrome Windows | Login, custom onboarding tampil; native permission belum muncul sampai tombol Aktifkan diklik | BELUM DIUJI |
| M02 | Edge Windows | Ulangi pendaftaran, test notification, click focus/open | BELUM DIUJI |
| M03 | Chrome Android | Pasang aplikasi bila tersedia, izinkan push, uji notifikasi OS | BELUM DIUJI |
| M04 | iOS/iPadOS PWA | iOS/iPadOS 16.4+ yang mendukung; Safari → Add to Home Screen → buka ikon → aktifkan push | BELUM DIUJI |
| M05 | Nanti Saja | Tutup onboarding; reload/login ulang tidak memunculkan dialog berulang pada akun/perangkat sama | BELUM DIUJI |
| M06 | Permission denied | Blokir native izin; Settings memberi arahan browser settings, Notification Center tetap normal | BELUM DIUJI |
| M07 | Permission granted | Hubungkan perangkat, satu device tersimpan; klik ulang tidak menambah endpoint duplikat | BELUM DIUJI |
| M08 | Website aktif/tab lain | Antrekan test dari Settings, dispatch; notifikasi OS tampil dengan teks generik | BELUM DIUJI |
| M09 | Website ditutup | Tutup semua tab StockPilot, kirim event dari akun uji lain/automation; push diterima sesuai pengaturan browser | BELUM DIUJI |
| M10 | Layar terkunci | Ulangi pada Android/iOS yang mendukung; lock screen tidak membocorkan nilai bisnis | BELUM DIUJI |
| M11 | Multi-device | Akun sama pada dua perangkat, enqueue satu event; masing-masing satu job; hapus satu tidak melepas perangkat lain | BELUM DIUJI |
| M12 | Notification click | Fokus tab existing atau buka `/notifikasi`; sesi/auth tetap diverifikasi; tidak auto-mark-read di SW | BELUM DIUJI |
| M13 | Logout online/offline | Browser binding dihapus, native subscription dibersihkan, notification tampil ditutup; logout tetap berfungsi saat push API gagal | BELUM DIUJI |
| M14 | Account switching | Logout A, login B pada browser sama, aktifkan kembali; A tidak mendapat job lewat binding B | BELUM DIUJI |
| M15 | Idle logout | Tunggu existing idle 15 menit; logout memutus subscription browser tersebut | BELUM DIUJI |
| M16 | Owner/Admin/Staf | Event audience managers tidak sampai staf; mengganti role setelah enqueue menyebabkan skipped | BELUM DIUJI |
| M17 | Staff deactivation | Ban staf sebelum dispatch; queue tidak dikirim; backend caller menolak akun banned | BELUM DIUJI |
| M18 | Preference mapping | Matikan tiap toggle dan picu kind terkait; briefing/mingguan/laporan mengikuti report_alerts; master false menghentikan semua perangkat | BELUM DIUJI |
| M19 | Real inventory event | Ubah stok lewat alur aplikasi; jalankan monitoring existing; notification center existing dan job baru konsisten | BELUM DIUJI |
| M20 | Automation event | Jalankan jadwal existing pada staging, pastikan laporan/kegagalan memicu queue sesuai audience | BELUM DIUJI |
| M21 | Resolved | Resolve notification setelah enqueue; dispatcher menandai skipped | BELUM DIUJI |
| M22 | Queue retry | Provider mock staging 429/5xx/timeout; next_attempt_at mengikuti backoff/Retry-After, batas attempts dipatuhi | BELUM DIUJI |
| M23 | Expired subscription | Simulasikan 404/410; device is_active=false, tidak enqueue baru | BELUM DIUJI |
| M24 | Crash recovery | Claim lalu hentikan worker, lewatkan lease dua menit; worker berikut memperoleh token baru, token lama tidak dapat finish | BELUM DIUJI |
| M25 | Concurrent dispatch | Jalankan integration script dua koneksi; dua job berbeda, tidak double claim aktif | BELUM DIUJI |
| M26 | Production HTTPS/static | sw.js JavaScript, manifest JSON, icon PNG; tidak terarah ke index.html; scope `/`, tanpa cache API | BELUM DIUJI |
| M27 | Scheduler | Vault secret sesuai backend, cron tiap menit menghasilkan HTTP sukses dan queue diproses tanpa browser terbuka | BELUM DIUJI |
| M28 | Disabled fallback | WEB_PUSH_ENABLED=false atau key salah; app/notification center/automation tetap berfungsi, config.enabled=false | BELUM DIUJI |
| M29 | Security HTTP | Token biasa ditolak dispatcher; registration user_id/role ditolak; endpoint private/redirect ditolak; logs tidak memuat endpoint/keys | BELUM DIUJI |
| M30 | Remote removal / update | Hapus device dari perangkat lain; authenticated visit berikut membersihkan binding tanpa mendaftar ulang diam-diam; update SW tidak mereload session | BELUM DIUJI |

Provider acceptance tidak membuktikan notifikasi terlihat. OS/browser boleh menunda atau memblokir sesuai izin, battery saver, focus mode, proses browser dan koneksi. Catat versi browser/OS, waktu enqueue/dispatch, status delivery dan bukti tampilan terpisah tanpa secret.

## Blocker tersisa

- Pasang PyWebPush/transitive dependencies menggunakan terminal lokal dengan akses internet, lalu ulangi test VAPID nyata.
- Pasang dependency `xlsx-js-style` existing dengan `npm install`, lalu ulangi TypeScript dan production build.
- Terapkan/review 022 pada database staging dan jalankan SQL/concurrency acceptance; SQL belum dieksekusi sesi ini.
- Lengkapi VAPID, dispatcher secret, Vault dan scheduler. Secret nyata tidak dibuat atau dikomit sesi ini.
- Lakukan acceptance perangkat dan validasi static routing/durasi fungsi deployment Vercel.
