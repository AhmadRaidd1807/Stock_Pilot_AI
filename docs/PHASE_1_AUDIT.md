# Audit awal Phase 1

Branch lokal revan. Audit berdasarkan source, migration 001 dan seed di repository. Belum ada metadata server yang diverifikasi. Build baseline TypeScript dan Vite lulus dengan peringatan bundle di atas 500 kB.

| Area | Temuan sebelum perubahan |
|---|---|
| Konfigurasi | URL template mengarah ke dashboard project lama, API berakhiran 8000y. Tidak ada .env.local pada checkout. README mengarahkan tim membuat project dan mengulang schema serta seed. Seed dapat menggandakan supplier atau gagal pada SKU unik. |
| Login | SDK sudah mendukung password, restore session, pendaftaran, daftar, penghapusan dan login passkey. Env kosong membuka login demo dengan role pilihan. UI meminta role, profil dengan role asing dianggap Staf. Profil gagal dimuat dapat meninggalkan sesi aktif. Listener hanya menangani sign-out. |
| Navigasi | Layout membatasi rute melalui pencocokan pathname persis. Normalisasi rute belum konsisten dengan router. Setter role lokal ada di provider. Link PO dan data contoh muncul juga di dashboard staf. |
| Data | Dashboard, katalog, grafik, audit dan jawaban AI memakai mock. Keputusan PO hanya mengubah array di memori. Filter katalog dan audit bekerja lokal. Tombol transaksi belum terhubung. Halaman lain placeholder. Belum ada backend, validasi API, maupun daftar/buat akun. |
| Database | 001 mencakup sembilan tabel, sembilan FK bisnis yang disebutkan dan profiles.id ke auth.users. on_auth_user_created mengisi profil default staf. Empat trigger operasional mengurus audit, keputusan PO dan mutasi stok. |
| Otorisasi | profiles_select membolehkan profil sendiri atau semua profil bagi manager. profiles_update membolehkan Owner mengubah profil termasuk role, bertentangan dengan akses akun hanya-baca. Cek grants dan policy tambahan di server. Public signup perlu dimatikan untuk provisioning khusus Admin. |
| Risiko lanjutan | Policy produk mengizinkan manager menulis kolom stock langsung. Policy movement menerima qty negatif untuk in/out. Perlu ditinjau sebelum mengaktifkan modul operasional. |
| Pemeliharaan | Label/pilihan role berulang di login, provider dan sidebar. Beberapa panggilan async tanpa penanganan exception atau pembatalan hasil lama. Passkey bergantung pada browser, origin dan konfigurasi Auth server. Asset /login.jpg tidak tersedia. |

## Hasil validasi lokal setelah implementasi

- Build TypeScript dan Vite lulus. Vite memberi peringatan ukuran chunk utama.
- Chrome headless membuka URL akun saat logout, masuk melalui form password, memulihkan sesi setelah reload dan memeriksa rute /Akun/. Respons Auth dan profiles disimulasikan pada batas jaringan. Admin melihat formulir, Owner hanya melihat daftar, Staf kembali ke dashboard dan role asing mendapat pesan profil gagal.
- Build dengan secret key sintetis pada env frontend ditolak sebelum bundling. Git mengabaikan kedua .env.local dan virtual environment.
- File Python backend dan suite uji lolos pemeriksaan sintaks. Instalasi dependency FastAPI terhalang pembatasan koneksi PyPI di sandbox. Suite HTTP, passkey perangkat, metadata server, dan provisioning end-to-end belum diverifikasi.
