# Verifikasi manual

Dari root, jalankan backend\.venv\Scripts\python -m uvicorn backend.main:app --reload --port 8000 dan npm run dev di terminal terpisah. Verifikasi health, login tiga role, refresh sesi, logout, akses langsung /akun dan /audit, passkey dan reconciliation Phase 1.

Setelah review dan izin pada target staging, jalankan pemeriksaan read-only, lalu migration 005 dan 006 berurutan. Jalankan kembali pemeriksaan. Gunakan SKU uji yang unik, catat UUID produk, movement dan sales.

1. Admin membuat supplier dan produk nol, lihat detail dan edit kategori. Coba SKU yang sama, min_stock negatif, serta supplier ID invalid. Harapkan penolakan, tanpa produk tambahan.
2. Catat stok masuk 20, keluar 3 sebagai Staf, jual 5. Verifikasi saldo 12, satu sale dan tiga movement. Adjustment +2 oleh Owner dengan alasan menghasilkan 14. Staf harus ditolak saat mencoba adjustment atau edit produk.
3. Uji keluar 15 saat saldo 14. Saldo, histori dan audit harus tetap. Ulang permintaan identik dengan request_id yang sama dua kali termasuk secara bersamaan; periksa satu transaksi. Dengan dua UUID berbeda coba keluarkan 10 bersamaan. Maksimal satu sukses.
4. Pada produk kedua mulai saldo nol, buat batch dengan expiry sebenarnya. Masukkan 20 ke batch. Jual 5 dengan memilih batch itu. Saldo produk dan batch harus sama-sama 15. Coba batch milik produk lain dan transaksi tanpa batch; keduanya harus ditolak. Coba tambah batch pertama pada produk non-batch bersaldo positif; perlu rekonsiliasi.
5. Bandingkan dashboard dan histori periodik dengan data staging. Periksa total SKU, nilai stock x buy_price, produk minimum, expiry qty positif, grafik dan kegiatan. Dashboard staf harus menyembunyikan nilai persediaan dan omzet.
6. Periksa actor, entity dan hasil di Audit Log, sekaligus transaksi penjualan dan movement yang dibuat trigger. Verifikasi pembuatan staf, audit dan reconciliation Phase 1 hanya pada lingkungan yang diizinkan. Pertahankan histori uji.

Query cek saldo satu SKU:

    select p.sku,p.stock,sum(b.qty) batch_qty from public.products p
    left join public.product_batches b on b.product_id=p.id
    where p.sku='SKU-UJI' group by p.id;

### Menguji instance lokal yang terisolasi

Frontend Vite development menerima Project URL http://127.0.0.1:54321 atau localhost dengan port eksplisit. Gunakan URL dan public key instance lokal untuk frontend/backend. Jalankan dengan konfigurasi khusus lokal, termasuk SUPABASE_SERVICE_ROLE_KEY lokal atau kosong, supaya key project bersama tidak terbawa. Pertahankan file env tim. Preview production tetap menggunakan HTTPS Supabase.

Jika Docker dan Supabase CLI siap, inisialisasi stack pada direktori percobaan terpisah, salin migrations/001 hingga 006 ke supabase/migrations di sana, lalu jalankan supabase start dari direktori percobaan. Periksa status dan URL lokal. Pada instance disposable dengan schema terpasang, jalankan dari root repo:

    psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f supabase/tests/phase_2_transactions.sql

Masukkan password DB lokal jika diminta. Script memerlukan hak fixture lokal, menulis data di satu transaksi dan mengakhirinya dengan rollback. Uji ini mencakup sale trigger, retry, oversell, adjustment staf dan actor audit. Uji RLS melalui API dan dua sesi bersamaan tetap diperlukan.
