# Phase 3: implementasi pengadaan

Kode workspace sudah memuat rancangan PO manual dan AI, tetapi belum tervalidasi pada PostgreSQL atau Supabase bersama. Deployment kode ini bergantung pada migration 008; jangan menganggapnya siap produksi sebelum review dan uji database selesai.

- `/pengadaan`: daftar dan filter, draft manual, detail, penandaan dipesan, dan penerimaan per item. `/persetujuan` tetap menjadi panel keputusan Owner.
- `GET /api/v1/purchase-orders` dan `GET /api/v1/purchase-orders/{id}` membaca daftar/detail. `POST /api/v1/purchase-orders`, `PATCH /api/v1/purchase-orders/{id}`, `POST /api/v1/purchase-orders/{id}/order`, dan `POST /api/v1/purchase-orders/{id}/receipts` menangani draft, pemesanan dan penerimaan. Endpoint decision dan refresh existing dipertahankan.
- Owner dan Admin dapat membuat/mengubah draft manual, menandai dipesan dan menerima barang. Hanya Owner memutuskan PO. Staf tidak memiliki akses tersebut; perlu review tim sebelum penambahan akses.
- Approval `draft/approved/rejected` terpisah dari fulfillment `pending_order/ordered/partially_received/received`. Menyetujui tidak mencatat penerimaan atau menambah stok. Tandai dipesan hanya ketika pesanan benar-benar disampaikan ke supplier.
- Perhitungan rekomendasi agen mengurangi sisa PO yang sudah dipesan; draft dan approved yang belum dipesan dilaporkan terpisah, bukan dianggap stok atau pesanan berjalan. Draft AI baru dilewati ketika usulan atau PO yang menunggu pemesanan sudah ada.
- Laporan memakai maksimal 100 baris per sumber dan menampilkan error. Ekspor mengikuti sampel tersebut, bukan agregat lengkap. Endpoint run jadwal hanya mencatat waktu, tidak menjalankan job.

Penerimaan menggunakan item dan batch existing; pembuatan batch/expiry dilakukan di modul Batch. Pengujian keamanan dan konsistensi harus dilakukan pada database uji sebelum digunakan.

## Pembaruan keamanan approval (26 Desember 2026)

Keputusan `POST /api/v1/purchase-orders/{id}/decision` mensyaratkan `revision` berupa integer non-negatif dan selalu memanggil `decide_po_reviewed`. Body tanpa revision, bernilai null, atau berupa string ditolak HTTP 422. Owner mengirim revision yang terbaca pada panel; perubahan draft/refresh menaikkan revision. SQL 009 mengunci baris, membandingkan revision dan memanggil helper keputusan dalam transaksi yang sama. Revisi lama menghasilkan PT409/HTTP 409; buka ulang dan tinjau perubahan. Approval tetap hanya untuk Owner. Panel kini menampilkan catatan pengadaan dan revision.

SQL 009 mencabut EXECUTE helper lama dari PUBLIC, anon dan authenticated; pengecekan inherited grants dan hak pemilik wrapper membuat migration gagal jika hak tidak sesuai. Fungsi lama tetap dipakai sebagai helper internal. Terapkan 008 dan 009 berurutan dengan akses PO dinonaktifkan selama proses dan koordinasikan deployment API/frontend. Jangan menggunakan API baru pada schema yang belum memiliki kedua migration. Perilaku database ini belum dibuktikan pada PostgreSQL sesi ini.
