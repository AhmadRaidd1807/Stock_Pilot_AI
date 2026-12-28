# Phase 7 - Sistem Otomatis

## Cara kerja
Supabase Cron memanggil `automation_tick()` tiap 5 menit. Fungsi itu menjalankan jadwal yang jatuh tempo, mengulang job gagal, lalu memantau stok, kedaluwarsa, dan anomali. Tidak perlu server worker atau service role key.

## Mengaktifkan
1. Pastikan 001-008 sudah diterapkan (khususnya 007_schedules dan 008_procurement).
2. SQL Editor: jalankan `supabase/migrations/018_automation.sql`.
3. SQL Editor: jalankan `supabase/migrations/019_automation_cron.sql`.
4. Deploy backend dan frontend versi ini.
5. Tunggu 5 menit, buka Jadwal Otomatis. Peringatan "Penjadwal belum aktif" harus hilang.

## Aturan
- Jadwal berlaku sejak dibuat atau diubah; tidak ada eksekusi mundur. Bila penjadwal sempat mati, hanya slot terbaru yang dijalankan.
- Jadwal bulanan berjalan pada hari terpilih yang pertama tiap bulan.
- Draft PO otomatis: stok di bawah minimum, jumlah = max(minimum - stok, MOQ). Dilewati bila sudah ada pesanan berjalan atau ditolak dalam 7 hari terakhir. Persetujuan tetap oleh Owner.
- Lonjakan penjualan: hari ini >= 10 unit dan >= 3x rata-rata hari berpenjualan (min. 5 hari dalam 30 hari). Penyesuaian besar: >= 10 unit dan >= 20% stok.
- Briefing dan ringkasan mingguan dibuat dengan aturan tetap. Narasi AI dibuat saat Owner/Admin menekan "Tulis ringkasan AI" (dibatasi per hari).
- Notifikasi hanya di dalam aplikasi (belum email, push, atau WhatsApp).

## Penerima notifikasi
Stok rendah/habis dan kedaluwarsa: Owner, Admin, Staf. Anomali dan draft PO: Owner. Briefing, laporan, kegagalan: Owner, Admin.

## Perlu diuji di project asli
Migration baru diuji di PostgreSQL 16 lokal dengan tiruan skema `auth`, belum di Supabase. pg_cron dan provider AI belum diuji.
