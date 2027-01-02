# Backend gate testing

## Automated vs live

Automated tests menggunakan MockTransport, bukan database bersama. JWT invalid/expired disimulasikan dengan penolakan Auth server 401/403; verifikasi token sesungguhnya tetap tanggung jawab Supabase Auth. Tidak ada token/secret produksi digunakan.

Hasil verifikasi: **191 backend PASS**, **46 frontend PASS**, production build PASS, git diff check PASS. Backend menambahkan pengujian bahwa jalur internal service_role existing tetap bekerja tanpa gate secret pengguna. Tidak ada live integration PASS.

Cakupan baru: hook menjaga user JWT, header gate hanya pada origin database/path PostgREST, missing/malformed config fail-closed, origin/port/scheme lain ditolak sebelum jaringan, redirect tidak diikuti, forged browser header tidak diteruskan, no secret pada output profil, JWT rejected/missing, profil semua role, banned/disabled/cross-identity, harga read semua role/write manager, payload invalid/spoofed user ditolak. Existing agent tests memeriksa ownership/role dan Web Push/Android/SW regression tetap dijalankan.

Frontend unit menjalankan transport SDK yang sebenarnya melalui transpilation: Auth tetap diizinkan, request direct PostgREST ditolak. Audit regression memeriksa fitur tidak kembali memanggil tabel/RPC langsung. Ini bukan browser acceptance React/session di perangkat fisik.

## Perintah

```powershell
$env:STOCKPILOT_DISABLE_DOTENV='1'
$modules = Get-ChildItem backend/test_*.py | ForEach-Object { 'backend.' + $_.BaseName }
& backend/.venv/Scripts/python.exe -m unittest @modules
node --experimental-strip-types --test tests/*.test.mjs tests/*.test.ts
npm run build
git diff --check
```

Sebagian negative fixture runner existing mencetak FAIL sebagai isi skenario; summary unittest dan exit code menentukan hasil suite, bukan pesan fixture.

## Manual acceptance staging — semuanya belum diuji live

- Login password Owner/Admin/Staf, restore sesudah reload, token refresh dan passkey. Profil dari `/me`, tidak dari PostgREST browser.
- Token invalid/expired dan staf banned/nonaktif ditolak. Tidak menampilkan cached user setelah backend memberi 401/403. Saat upstream 5xx sesaat, user terverifikasi tetap mendapat kesempatan retry.
- Logout, idle 15 menit, switch akun dan cleanup push. Hasil profil dari sesi lama tidak boleh menimpa sesi baru.
- Dashboard, products/suppliers/batches/inventory, movements, stock adjustment, sales dan cart tetap bekerja sesuai role.
- Harga jual: semua role membaca; staf tidak dapat PUT; manager mengubah dan reload menampilkan nilai baru. Bila produk sukses tetapi harga gagal, pesan partial success muncul.
- PO approval hanya role yang berwenang, reports/financial projection, audit dan account management tetap sesuai kebijakan existing.
- AI history/rename/archive: akun lain tidak dapat membaca atau mengubah run milik akun pertama, staf ditolak. Kegagalan archive sebagian tidak dianggap atomik.
- Automation, Notification Center/read-unread, Web Push devices/preferences/test, dispatcher existing, Android diagnostic/recovery dan SW tetap berjalan. Tidak merotasi VAPID.
- Direct PostgREST dengan JWT pengguna tanpa gate tetap ditolak. Jangan menghapus gate untuk menjalankan uji.
- Browser request/source/storage/SW/diagnostik tidak berisi backend secret/service role. Response profile hanya fields model Profile.
- Missing/wrong gate pada staging mengakibatkan gagal aman; jangan cetak secret untuk debugging.

Live integration BLOCKED sampai nilai gate existing dipasang oleh tim pada backend staging dan pengujian akun sah dilakukan. Tidak ada klaim production PASS, real-device Android PASS, atau perubahan database produksi.
