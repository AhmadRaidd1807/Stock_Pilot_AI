# StockPilot AI – Frontend (Tahap 1)
Jalankan: `npm install && npm run dev`

Tahap 1 (v2) memakai data contoh (`src/lib/mock.ts`). Semua akses data lewat `src/lib/api.ts`,
jadi pada tahap berikutnya hanya file itu yang diganti ke Supabase / FastAPI.

Roadmap: 1 Frontend (ini) → 2 Supabase (skema, Auth, RLS) → 3 CRUD nyata → 4 FastAPI + OpenAI Agent → 5 Anomali, kedaluwarsa, scheduler, PWA.
Catatan: hak akses wajib divalidasi di backend (RLS/FastAPI); pembatasan menu di sini hanya tampilan.
