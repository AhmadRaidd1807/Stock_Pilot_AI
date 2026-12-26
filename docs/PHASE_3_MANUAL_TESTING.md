# Skenario uji manual Phase 3

Gunakan project staging dan akun Owner, Admin, Staf terpisah. Siapkan supplier, produk, batch, dan stok uji. Catat stok awal, kode PO, identitas penerimaan, serta hasil audit. Pastikan migration dan backend/frontend yang cocok sudah disiapkan oleh tim.

1. Owner atau Admin membuat draft manual dengan beberapa produk, quantity dan harga. Pastikan subtotal/total, supplier, sumber manual, pencarian, filter, halaman berikutnya, dan detail benar. Uji supplier/produk tidak cocok, quantity 0 dan harga negatif: permintaan harus ditolak.
2. Edit draft manual dan periksa perubahan setelah reload. Perubahan melalui salinan draft lama harus ditolak. Buat draft AI melalui Assistant dan periksa sumber, item, dan supplier tanpa mengubah implementasi agen.
3. Buka approval sebagai Owner. Ubah stok atau harga produk sebelum menyetujui: draft harus ditandai untuk ditinjau. Refresh, tinjau lagi, lalu setujui; stok harus tetap sama. Buat PO lain dan tolak dengan alasan. Keputusan ulang harus ditolak.
4. Sebagai Admin dan Staf, coba keputusan melalui UI, backend, dan RPC langsung pada staging: semuanya harus ditolak. Staf juga harus ditolak saat membuat, menandai dipesan, atau menerima barang.
5. Tandai PO approved sebagai dipesan, lalu terima sebagian dengan batch valid. Pastikan riwayat, actor, waktu, sisa, movement dan stok sesuai. Terima sisa dan pastikan status received. Coba jumlah melebihi sisa atau batch produk lain: tolak tanpa mengubah data.
6. Ulangi request penerimaan dengan idempotency key dan payload sama: hanya satu penerimaan/movement. Coba payload berbeda dengan key sama: tolak. Uji dua penerimaan bersamaan dan kegagalan yang dipaksakan hanya di database disposable; pastikan tidak over-receive dan seluruh perubahan gagal di-rollback.
7. Pastikan rekomendasi membedakan draft, approved belum dipesan dan sisa PO dipesan. Cek Audit Log serta regresi login, akun, dashboard, inventory, penjualan, Reports dan Schedule. Laporan adalah sampel maksimal 100 baris; aksi run jadwal hanya mencatat waktu.

Gunakan `supabase/tests/phase_3_procurement.sql` hanya pada database lokal disposable. Skrip konkurensi `phase_3_concurrent.py` menyimpan penerimaan pada fixture dan tidak boleh diarahkan ke database bersama. Jangan gunakan data produksi untuk pengujian mutasi.

## Menyiapkan database lokal terisolasi dan menjalankan tes

Langkah berikut hanya untuk instance Supabase lokal kosong yang dapat dibuang. Jangan mengganti host `127.0.0.1` dengan URL/database bersama. Jangan menjalankan `supabase db reset` pada project yang sudah ada. Jangan salin data produksi ke fixture pengujian.

1. Pasang Docker Desktop, Supabase CLI dan PostgreSQL client (`psql`) sesuai dokumentasi resmi masing-masing. Jalankan Docker. Pastikan port lokal yang akan dipakai tidak digunakan instance lain. PostgreSQL harus mendukung `security_invoker` view (versi 15 atau lebih baru). Buat direktori baru khusus tes di luar repository, jalankan `supabase init`, kemudian `supabase start` di direktori tersebut. Gunakan instance baru dengan folder migration kosong; periksa `supabase status` secara privat untuk port DB dan kredensial lokal. Jangan kirim hasil status ke chat karena dapat memuat secret.
2. Dari root `D:\stockpilot-frontend`, jalankan perintah di bawah dengan mengganti port hanya jika status instance lokal menunjukkannya. `psql` meminta password database lokal secara interaktif. Periksa bahwa host tetap `127.0.0.1` dan database benar-benar instance tes. File 001–007 boleh dipakai di instance kosong ini saja; jangan dijalankan ulang pada database bersama. Skrip berhenti pada error; hentikan seluruh proses dan catat file/error bila ada kegagalan.

```powershell
$testPort = 54322
$files = @('001_schema.sql','002_readonly_profiles.sql','003_staff_creation_audit.sql','004_agent_approval.sql','005_inventory_integrity.sql','006_inventory_summary.sql','007_schedules.sql')
foreach ($name in $files) {
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $testPort -U postgres -d postgres -f "supabase/migrations/$name"
  if ($LASTEXITCODE -ne 0) { throw "Gagal pada $name; berhenti." }
}
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $testPort -U postgres -d postgres -f supabase/checks/phase_3_preflight.sql
```

Expected: dependency yang dibutuhkan hadir, `empty_drafts=0`, `missing_snapshots=0`, objek receipt/view/revision fulfillment 008 belum ada. Tinjau output lengkap: data dan grants dapat berbeda. Pastikan 007 juga benar-benar tersedia, bukan hanya file-nya.

3. Setelah review SQL dan hanya di instance testing tersebut, jalankan 008 dan segera 009 tanpa membuka akses aplikasi ke pengguna di antara keduanya. Jika salah satu gagal, jangan lanjutkan deployment; baca error dan review kondisi aktual. Masing-masing file memiliki transaksi sendiri, jadi keberhasilan 008 tidak otomatis dibatalkan jika 009 gagal.

```powershell
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $testPort -U postgres -d postgres -f supabase/migrations/008_procurement.sql
if ($LASTEXITCODE -ne 0) { throw '008 gagal; berhenti.' }
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $testPort -U postgres -d postgres -f supabase/migrations/009_approval_revision_security.sql
if ($LASTEXITCODE -ne 0) { throw '009 gagal; tutup akses dan investigasi.' }
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $testPort -U postgres -d postgres -f supabase/checks/phase_3_postflight.sql
```

Expected postflight: RLS aktif pada ketiga tabel PO/receipt; authenticated dapat SELECT tetapi tidak INSERT/UPDATE/DELETE langsung; legacy RPC `authenticated_execute=false` dan `anon_execute=false`; reviewed RPC `true` dan `false`; fungsi keputusan SECURITY DEFINER dengan search_path kosong; `wrapper_owner_can_call_helper=true`; tiga penghitung inkonsistensi = 0. Periksa juga policies, inherited grants dan definisi semua fungsi. Jika kolom/baris yang diharapkan tidak muncul, anggap gagal dan investigasi.

4. Jalankan tes SQL yang membuat fixture sendiri dalam transaksi dan berakhir rollback:

```powershell
psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $testPort -U postgres -d postgres -f supabase/tests/phase_3_procurement.sql
```

Expected: proses exit code 0 dan perintah terakhir `ROLLBACK`, tanpa pesan assertion/error. Tes ini mencakup revision valid/kosong/lama, akses legacy dan role, duplikasi, validasi snapshot, persetujuan tanpa perubahan stok, penerimaan parsial/penuh/ganda/berlebih, rollback yang dipaksakan dan draft AI. Output sukses tersebut belum tersedia pada sesi ini.

5. Tes dua sesi memakai fixture terpisah dan **melakukan commit**; gunakan hanya database lokal disposable. Siapkan Owner lokal dan draft manual dengan minimal satu item melalui UI staging, pastikan revision dan nilai total dapat dibaca. Siapkan file password PostgreSQL privat untuk login lokal noninteraktif `psql -w`; jangan bagikan file itu. Masukkan UUID fixture yang benar pada perintah berikut. Script mengunci PO, menjalankan approval bersamaan dan menyimpan edit dengan kenaikan revision:

```powershell
.\backend\.venv\Scripts\python.exe supabase/tests/phase_3_edit_approval_concurrent.py --actor <UUID_OWNER> --po <UUID_DRAFT_MANUAL> --port 54322
```

Expected: `PASS: edit committed and stale approval rejected`; draft tetap berstatus draft dan revision naik satu. Siapkan fixture lain berupa PO approved yang sudah ditandai ordered, satu item belum diterima dan batch valid bila diperlukan. Jalankan script berikut dengan UUID item, PO, Owner dan batch fixture:

```powershell
.\backend\.venv\Scripts\python.exe supabase/tests/phase_3_concurrent.py --actor <UUID_OWNER> --po <UUID_PO_ORDERED> --item <UUID_ITEM> --batch <UUID_BATCH> --port 54322
```

Expected: `PASS: concurrent receipt serialized, duplicate quantity rejected`, hanya satu receipt tersimpan dan stok bertambah satu kali sebesar quantity fixture. Jangan gunakan kedua skrip ini pada Supabase bersama. Sesuaikan port hanya untuk instance lokal yang terverifikasi.

6. Sesudah tes SQL, uji UI/API Owner, Admin dan Staf menggunakan skenario di atas. Coba HTTP decision tanpa revision: 422; revision lama: 409; Owner revision terbaru: approved/rejected; Admin/Staf: 403. Buka ulang draft dan bandingkan isi/catatan sebelum keputusan. Uji direct RPC legacy menggunakan sesi authenticated staging: permission denied; RPC reviewed Admin/Staf juga ditolak. Catat hasil aktual tanpa menampilkan token. Gunakan database terisolasi untuk membuktikan bahwa approval tidak mengubah stock dan receipt atomik.
