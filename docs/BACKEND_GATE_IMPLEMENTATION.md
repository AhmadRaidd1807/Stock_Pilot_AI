# Backend gate implementation

Baseline: `5fd7120`, branch `revan`, working tree bersih sebelum edit. Perbaikan Android Web Push dipertahankan.

## Root cause dan audit

Konfigurasi database yang diberikan tim menjalankan `stockpilot_private.require_backend()` melalui `pgrst.db_pre_request`. Fungsi ini menerima service_role atau JWT pengguna disertai header `x-stockpilot-backend` yang cocok dengan digest gate. Ini dieksekusi sebelum query/RLS. Auth HTTP 200 tidak berarti request PostgREST berikutnya lolos gate.

Source awal membaca profiles langsung dari browser, dan backend meneruskan hanya anon apikey + user JWT. Akses langsung lain: product_prices di Operations/SalesCart dan agent_run_metadata di Assistant. Karena gate berlaku pada seluruh request database pengguna, dashboard, produk, supplier, batch, movements, sales, PO, reports, AI, automation, notification center, audit, accounts dan push RPC juga berpotensi terdampak, bukan hanya login.

## Architecture dan endpoints

`backend/database_client.py` menyediakan request hook untuk client Supabase `app.state.client` pada lifespan. Hook memeriksa scheme/host/port origin sebelum jaringan, menghapus header gate yang sudah ada, kemudian memasang secret backend hanya pada `/rest/v1/*`. Request ke origin lain ditolak. Redirect tidak diikuti. Auth `/auth/v1/*` tidak menerima secret gate. Client eksternal LLM tidak dipasang hook ini. User Authorization JWT serta apikey existing tetap digunakan; tidak ada konversi request pengguna menjadi service_role.

Frontend tetap menggunakan Supabase Auth untuk login/logout/refresh/passkey. Pembacaan profil memakai **GET /api/v1/me** existing. current_profile memvalidasi token melalui Supabase Auth `/auth/v1/user`, memeriksa banned/disabled/deleted identity, membaca profil berdasarkan ID dari Auth, lalu memeriksa ID hasil dan role. Frontend memeriksa kecocokan ID/role dan membatalkan hasil stale saat account switching. HTTP 401/403 pada restore menghapus cached user dan membersihkan local push. Gangguan sementara tetap mempertahankan sesi yang sebelumnya diverifikasi. Idle logout 15 menit tidak diubah.

Harga jual menggunakan endpoint khusus baru:

- GET `/api/v1/product-prices?ids=UUID,UUID`: semua role aktif, maksimum 100 UUID, hanya product_id/sell_price, memakai JWT dan RLS existing.
- PUT `/api/v1/product-prices/{product_id}`: Owner/Admin saja, validasi Decimal non-negatif numeric(14,2), fields tambahan ditolak, upsert melalui RLS.

Tidak ada generic database proxy. Produk dan harga masih dua operasi: bila harga gagal sesudah produk tersimpan, UI memberi tahu partial success dan dapat diulang lewat Edit.

Metadata AI memakai endpoint existing yang sudah melakukan `owned_run` dan role checks:

- GET `/api/v1/agent/runs` sudah menggabungkan judul dan menyaring arsip.
- PATCH `/api/v1/agent/runs/{id}/title`.
- DELETE `/api/v1/agent/runs/{id}` untuk arsip.

Pengarsipan percakapan menjalankan endpoint tiap run; bila gagal di tengah, operasi sebelumnya mungkin sudah tersimpan. Reload lalu ulangi pada sisa run. Tidak ada klaim transaksi atomik seluruh percakapan.

`src/lib/supabase.ts` menolak request SDK `/rest/v1` dari browser sebagai perlindungan regresi tambahan. Gate database tetap menjadi batas keamanan sebenarnya; pengguna tidak dapat memperoleh secret hanya dengan melewati pemeriksaan JavaScript. Tidak ada akses bisnis langsung tersisa pada audit source frontend; penggunaan Array.from/Uint8Array.from bukan akses database.

## Konfigurasi

Nama konfigurasi baru yang dipilih implementasi: **SUPABASE_BACKEND_GATE_SECRET**. Ini nama environment di aplikasi, bukan klaim nama secret yang telah ada di tim. Isi dengan nilai gate existing yang benar melalui kanal konfigurasi resmi tim. Digest yang disimpan database bukan nilai secret untuk header. Jangan menebak, membuat ulang, merotasi, atau mengubah backend_gate/database untuk menyesuaikan kode.

Tambahkan pada `backend/.env.local` dan environment backend Vercel Preview/Staging (Production hanya sesuai proses tim). Example memuat nama tanpa nilai. Secret harus representable sebagai header ASCII tanpa whitespace/control characters. Request internal yang sudah memakai service-role credential backend existing mempertahankan bypass yang secara eksplisit ada pada require_backend; user route tidak mendapat jalur ini. Missing/format invalid untuk request user mengembalikan HTTP 503 aman sebelum request database dikirim. Nilai salah yang masih berformat valid hanya bisa diketahui melalui penolakan gate database; kode tidak dapat memvalidasi digest bersama secara offline.

Tidak menggunakan prefix VITE_. Vite menolak nama environment gate/backend secret dengan prefix VITE_, selain pemeriksaan service role existing. Tidak memasukkan secret dalam source frontend, SW, storage, diagnostik atau response API. Worker service_role existing tetap menjalankan tujuan terbatasnya; credential bypass gate yang sudah ada tidak diperluas ke request pengguna.

## Files

Backend: database_client.py dan business_api.py baru; main.py memasang hook/router; security.py memeriksa disabled dan cross-identity; .env.example; test_backend_gate.py baru.
Frontend: auth.tsx, supabase.ts, Operations.tsx, SalesCart.tsx, Assistant.tsx dan vite.config.ts. tests/backend-gate.test.mjs baru. Dokumen ini dan BACKEND_GATE_TESTING.md.

## Staging deployment

1. Koordinasikan nilai gate existing dengan pengelola database. Jangan kirim secret di chat/log/Git. Set SUPABASE_BACKEND_GATE_SECRET pada backend Vercel environment staging yang sesuai project Supabase.
2. Pertahankan SUPABASE_URL, anon key, service role untuk fungsi internal existing, VAPID, Vault dan cron. Tidak ada SQL/migration untuk patch ini.
3. Review dan commit/push oleh tim bila siap; sesi ini tidak commit/push/merge. Deploy source terbaru untuk frontend dan backend, bukan redeploy commit lama.
4. Periksa `/api/v1/me` menggunakan sesi staging sah: 200 profil sendiri; tanpa token/expired 401; banned/nonaktif 403. Missing config 503 berarti pengaturan deployment perlu diselesaikan.
5. Periksa browser Network: tidak ada request business `/rest/v1/*`; browser tidak mengirim x-stockpilot-backend. Verifikasi direct PostgREST tanpa gate masih ditolak pada staging melalui akun uji, tanpa mengubah gate/RLS.
6. Lakukan checklist dalam dokumen testing. Tidak menyatakan produksi PASS dari mocks.

## Koordinasi dan blocker

Definisi gate dan konfigurasi pgrst yang diberikan berasal dari database bersama dan belum tercatat pada migration repo. Tim perlu menentukan pemilik/versioning konfigurasi tersebut dan jalur distribusi secret. Patch ini tidak membuat ulang gate atau mengubah database bersama. Secret aktual/live staging integration belum diverifikasi sesi ini. Seluruh perubahan dapat dimock-test tanpa secret aktual. RLS, gate, grants, VAPID, scheduler, Vault dan data produksi tidak diubah.

Referensi implementasi hook: https://www.python-httpx.org/advanced/event-hooks/ .
