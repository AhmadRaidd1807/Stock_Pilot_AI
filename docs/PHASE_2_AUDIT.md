# Audit dan urutan implementasi Phase 2

Baseline revan 6e26b6a. Login, profil, akun, reconciliation dan audit menggunakan Supabase. Kedua origin development dan bearer client sudah tersedia. Sebelum perubahan lima tes backend lulus, Vite dan health HTTP 200, production build lulus. Audit struktur berdasar migration 001–003. Drift server perlu diperiksa dengan phase_2_readonly.sql.

Dashboard, persediaan dan data grafik mengambil mock dari lib/api. Tombol transaksi hanya presentasi. Supplier dan penjualan placeholder. PO dan asisten simulasi dipertahankan. Model mock memakai nama supplier dan camelCase; API operasional memakai UUID FK dan snake_case.

Produk memiliki stock >= 0, batch qty >= 0. Produk tanpa batch ada di seed. Trigger movement menambah delta pada produk dan menulis audit, belum memvalidasi pasangan produk-batch atau menyesuaikan batch. Qty negatif untuk in/out diizinkan baseline. Sale membuat movement sehingga insert kedua dari backend akan menggandakan pengurangan. Policy manager FOR ALL serta grants luas memungkinkan edit stock atau qty lewat REST. Belum ada idempotensi. Tidak ada mekanisme archive. Produk dengan histori harus dipertahankan.

Urutan: master dan pembatasan kolom, batch dan rekonsiliasi, transaksi atomik, penjualan melalui trigger, dashboard agregat lalu regresi dan review database. Transaksi batch memakai pilihan eksplisit pengguna. Tidak ada alokasi otomatis maupun perbaikan saldo historis.
