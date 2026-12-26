# Laporan uji Phase 3

Hasil sesi ini (26 Desember 2026):

| Pemeriksaan | Hasil | Batasan |
|---|---|---|
| `npm run build` | PASS | Build Vite berhasil; bundle JS menghasilkan peringatan ukuran lebih dari 500 kB. |
| `backend\.venv\Scripts\python.exe -m unittest discover -s backend` | PASS, 21 tes | HTTP upstream menggunakan mock. Tidak membuktikan SQL, RLS atau transaksi pada PostgreSQL. |
| Uji PostgreSQL transaksi dan rollback | BLOCKED | Tidak ditemukan `psql`; database lokal belum terverifikasi. Skrip `supabase/tests/phase_3_procurement.sql` belum dijalankan. |
| Uji konkurensi | BLOCKED | Memerlukan database lokal disposable dan fixture; `phase_3_concurrent.py` melakukan commit pada fixture. |
| Supabase live dan pengujian browser tiga role | BELUM DIUJI | Tidak ada verifikasi status migration 001–008 atau hasil live pada sesi ini. |
| Git branch/status dan kontribusi terbaru | BLOCKED | Git menolak repository karena pemeriksaan kepemilikan Windows. Jangan menganggap branch atau working tree telah diverifikasi. |

Tes mock mencakup sebagian kontrak dan validasi HTTP, bukan pembuktian penuh penerimaan parsial/penuh, penolakan duplikasi/over-receiving, penguncian, rollback, audit, atau integrasi AI pada database asli. Ulangi tes tersebut di lingkungan terisolasi sebelum penggunaan live.

## Hasil sesi keamanan 26 Desember 2026

- Git status berhasil dibaca: branch revan dengan perubahan lokal tim dan file migration 007/008 yang belum terlacak. Riwayat lokal memperlihatkan 007; tidak ditemukan 008/009 pada refs lokal.
- PASS: `backend\.venv\Scripts\python.exe -m unittest discover -s backend` — 22 tes, HTTP mock; mencakup validasi revision, penolakan role pada API, pengiriman revision dan respons konflik tiruan. Ini bukan uji RPC langsung atau PostgreSQL.
- PASS: `npm run build` — peringatan bundle JS >500 kB.
- PASS: `py_compile` pada kedua skrip concurrency; ini hanya pemeriksaan sintaks Python.
- BLOCKED: migrasi 008/009, akses RPC langsung, stale revision atomik, edit bersamaan, approval ganda, receiving parsial/penuh/ganda/berlebih/bersamaan, rollback, audit, dan PO AI pada PostgreSQL sebenarnya. `psql`, Docker, dan Supabase CLI tidak ditemukan. Script SQL dan dua script concurrency telah disiapkan, belum dijalankan.
- BELUM DIUJI: Supabase bersama, UI browser tiga role, dan integrasi live. Preflight yang disampaikan pengguna menunjukkan komponen utama 008 belum tersedia; verifikasi lengkap tetap diperlukan.
