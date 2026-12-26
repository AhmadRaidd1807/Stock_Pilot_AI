# Review database Phase 3

1. Jalankan `supabase/checks/phase_3_preflight.sql` di SQL Editor dengan hak baca. Hasil menunjukkan objek dan definisi yang tersedia; keberadaan file migration di repository tidak membuktikan penerapan di Supabase.
2. Cocokkan fungsi, trigger, policy, grant, versi PostgreSQL dan nomor migration dengan skema aktual tim. Tinjau migration `008_procurement.sql` secara menyeluruh, termasuk SECURITY DEFINER, search_path, RLS, akses RPC langsung, dan hak tingkat kolom. Catat perbedaan sebelum mengambil keputusan.
3. Uji migration pada Supabase lokal/staging yang terisolasi dan data uji. Migration mengubah privileges dan fungsi existing sehingga penerapan kode, schema cache, backend, dan frontend harus dikoordinasikan. Jangan jalankan ulang 001–007 pada database bersama.
4. Setelah deployment yang disetujui, jalankan `supabase/checks/phase_3_postflight.sql` sebagai pemeriksaan read-only. Nilai `inconsistent_receipts`, `over_received`, dan `inconsistent_fulfillment` diharapkan 0; periksa juga policy/grants dan output lain secara manual.

**Pemulihan:** siapkan backup yang telah diverifikasi serta snapshot definisi fungsi, trigger, policy, dan grant sebelum deployment. Jika gagal, hentikan penulisan pengadaan dan investigasi bersama tim; susun migration korektif sesuai kondisi aktual. Jangan menghapus penerimaan atau mengembalikan stok secara manual. Rollback kode saja bisa tidak kompatibel dengan perubahan grant dan fungsi. Jangan menerapkan SQL pada project bersama tanpa persetujuan.

Perlu review khusus: sebelum 009, RPC `decide_po` lama masih dapat diakses; 009 dirancang untuk mencabut akses tersebut. Penerapan dan pengujian 008/009 belum diverifikasi di sesi ini.

## Pembaruan review keamanan dan rollout

Riwayat Git lokal menunjukkan migration 007 ada dalam riwayat tim; file 007 dan 008 pada working tree saat ini belum terlacak. Tidak ditemukan riwayat 008 maupun 009 pada refs lokal yang tersedia; ini tidak membuktikan kondisi semua remote atau lingkungan tim. Preflight yang dilaporkan pengguna menunjukkan komponen utama 008 belum ada pada database bersama, bukan bukti lengkap histori migration.

008 diperiksa secara statis: transaksi eksplisit; hak tulis PO dicabut; RLS untuk receipt manager; fungsi mutasi SECURITY DEFINER dengan search_path kosong; penerimaan mengunci PO, memakai advisory lock berdasarkan key dan inventory_transaction, menolak sisa berlebih serta menyimpan receipt dan audit dalam transaksi yang sama. Keamanan batch bergantung pada trigger dan fungsi 005 yang benar-benar terpasang. Hak SECURITY DEFINER, grant turunan, trigger, versi PostgreSQL dan perbedaan live harus ditinjau; pemeriksaan source tidak membuktikan perilaku runtime atau rollback.

009 wajib segera mengikuti 008 sebelum mengaktifkan akses pengguna: tutup akses keputusan selama rollout karena 008 sendiri masih mengizinkan RPC lama. 009 mencabut EXECUTE legacy, memeriksa privilege efektif termasuk warisan, memvalidasi revision di bawah row lock dan mengembalikan PT409 bila basi. Wrapper tetap dapat memanggil helper lewat privilege pemilik yang diverifikasi migration. Pasca-deploy periksa bahwa legacy authenticated/anon = false/false, reviewed authenticated/anon = true/false, wrapper_owner_can_call_helper = true, serta RLS, definisi dan search_path. Periksa pula akun khusus/service dan keanggotaan role sesuai kondisi aktual. Kedua migration harus direview dan diuji di database terisolasi; jangan terapkan pada database bersama dari instruksi ini.

Preflight dan postflight juga memeriksa CREATE pada schema public untuk role anon/authenticated. Nilai true memerlukan investigasi sebelum deployment karena sebagian SECURITY DEFINER lama memakai search_path public.
