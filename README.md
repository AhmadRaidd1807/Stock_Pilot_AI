# StockPilot AI – Frontend + Supabase (Tahap 2)

## Menjalankan
`npm install && npm run dev` — tanpa `.env.local` aplikasi berjalan dalam **mode demo** (data contoh).

## Menyambungkan Supabase
1. Buat project di supabase.com.
2. SQL Editor: jalankan `supabase/migrations/001_schema.sql`, lalu `supabase/seed.sql`.
3. Authentication → Users → Add user (centang Auto Confirm). Buat satu akun per peran.
4. Jadikan akun pertama Owner (SQL Editor):
   `update profiles set role = 'owner', full_name = 'Nama Anda' where id = (select id from auth.users where email = 'email@anda.com');`
   Peran lain: `'admin'` atau `'staf'` (default akun baru adalah staf).
5. Salin `.env.example` menjadi `.env.local`, isi URL dan anon key dari Settings → API.
6. Restart `npm run dev`, login dengan email dan password.

Penting: jangan memakai `service_role` key di frontend, dan jangan commit `.env.local`.

## Keamanan yang sudah dipasang di database
- RLS aktif di semua tabel; anon tidak bisa membaca apa pun.
- Hanya Owner yang bisa approve/reject PO (RLS + trigger, berlaku juga untuk service role/AI).
- Audit log tidak bisa diubah atau dihapus dari klien; terisi otomatis oleh trigger.
- Stok berubah hanya lewat `stock_movements`; penjualan otomatis menjadi stok keluar.

Roadmap: 1 Frontend ✔ → 2 Supabase ✔ → 3 CRUD nyata (ganti `src/lib/api.ts`) → 4 FastAPI + OpenAI Agent → 5 Anomali, kedaluwarsa, scheduler, PWA.
