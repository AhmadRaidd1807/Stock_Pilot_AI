# Implementasi Phase 2

Master produk, supplier, dan batch memakai GET daftar/detail, POST, PATCH pada /api/v1/products, /api/v1/suppliers dan /api/v1/batches. Pencarian dan pagination memakai q, offset, limit. Buka detail supplier untuk produk terkait. Penghapusan/arsip belum tersedia. Batch mengikuti produk dan menyimpan tanggal kedaluwarsa yang sebenarnya.

GET/POST /api/v1/stock-movements serta GET/POST /api/v1/sales dan GET /api/v1/sales/{id} memakai JWT dan profil Phase 1. POST hanya memanggil inventory_transaction. ID permintaan dipertahankan selama formulir yang sama dibuka. Setelah timeout, periksa histori sebelum membuka formulir baru. Adjustment adalah delta bertanda dengan alasan wajib. Stok awal nol. Produk tanpa batch dapat ditransaksikan langsung. Batch pertama mensyaratkan saldo produk nol; setelah itu setiap transaksi harus memilih batch milik produk. Barang non-expirable dapat tetap tanpa batch.

| Operasi | Owner | Admin | Staf |
|---|---|---|---|
| Lihat persediaan, batch, catat masuk/keluar dan penjualan | Ya | Ya | Ya |
| Ubah master atau adjustment | Ya | Ya | Tidak |
| Audit Log dan daftar akun | Ya | Ya | Tidak |
| Buat akun staf | Tidak | Ya | Tidak |

Dashboard memakai satu GET /api/v1/dashboard/summary?days=7 dan fungsi agregasi numeric PostgreSQL. Hari toko menggunakan Asia/Jakarta. Stok rendah berarti 0 < stock <= min_stock; stok kosong dihitung terpisah. Threshold expiry sementara 30 hari dan dapat diubah lewat EXPIRY_WARNING_DAYS. Statistik finansial dashboard hanya untuk manager. Modul PO dan agen mengikuti implementasi main; mode agen bergantung pada konfigurasi backend. Impor CSV menunggu validasi mesin transaksi dan aturan histori, alokasi batch serta rollback impor.

backend/security.py memuat dependency autentikasi yang sama untuk main dan router operasional. backend/operations.py mengatur validasi, role, filter dan komunikasi REST/RPC. Operations.tsx memuat katalog dan transaksi. Dashboard.tsx merender hasil agregasi. Login, passkey, akun dan audit tetap memakai jalur Phase 1.
