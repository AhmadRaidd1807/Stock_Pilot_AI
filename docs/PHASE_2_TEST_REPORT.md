# Hasil pengujian Phase 2

Baseline revan 6e26b6a. Tidak ada pengujian mutasi terhadap Supabase bersama.

| Jenis | Kasus dan hasil aktual | Status |
|---|---|---|
| HTTP lokal sebelum perubahan | Vite dan health FastAPI mengembalikan 200; OPTIONS dari origin localhost:5173 dengan Authorization mengembalikan 200 | PASS |
| Phase 1, HTTP mock | Kelima tes existing: RBAC akun, validasi sesi/input, CORS, pembacaan audit, partial provisioning dan reconciliation lulus sebelum dan sesudah integrasi | PASS |
| Phase 2, HTTP mock | Empat tes (banyak assertion): produk/supplier/batch, validasi dan batas role, PATCH qty/stock, mapping conflict/FK, sale dan movement melalui satu RPC per submit, payload retry sama, JWT pengguna, pembatasan proyeksi Staf, pagination dan respons 503 untuk upstream gagal | PASS |
| Browser Chrome dengan fixture jaringan | Login tiap role, reload melalui navigasi langsung ke persediaan/akun, katalog, tombol tambah sesuai role, direct /akun sebagai Staf, halaman audit manager, logout. Tiga role lulus pada Vite lokal port 5198. Percobaan pertama pada server lama 5173 sempat ditolak | PASS |
| Build | TypeScript strict dan Vite selesai. Peringatan ukuran chunk utama sekitar 833 kB | PASS |
| PostgreSQL sebenarnya | Constraint, grants efektif, view updatability, pemanggilan PostgREST, saldo atomik produk/batch, rollback, idempotensi bersamaan, JSON agregat dan audit SQL memerlukan staging. Tidak tersedia executable PostgreSQL maupun Docker lokal | BLOCKED |
| End-to-end live, passkey perangkat | Menunggu izin, staging, metadata live dan kredensial melalui sesi pengguna | NOT TESTED |
| Impor CSV | Ditunda sampai verifikasi transaksi database dan keputusan transaksi historis | NOT TESTED |

Mock menguji kontrak HTTP dan perilaku aplikasi. Mock tidak menjalankan fungsi PostgreSQL. Gunakan PHASE_2_MANUAL_TESTING.md sebelum menyatakan migration dan integritas saldo terverifikasi.

## Pemeriksaan sesudah sinkronisasi main 00b7333

PASS: 13 tes backend (akun, agen dan operasi dengan upstream simulasi), build TypeScript/Vite dan diff --check. Startup FastAPI diuji dengan dua alamat loopback HTTP dan menolak HTTP host nonlokal. Uji transaksi PostgreSQL siap di supabase/tests/phase_2_transactions.sql; status BLOCKED karena psql dan Docker belum terdeteksi. Concurrency, RLS efektif dan integrasi live belum diuji. Migration inventory dan dashboard kini bernomor 005 dan 006; 004 adalah migration agen/PO tim.
