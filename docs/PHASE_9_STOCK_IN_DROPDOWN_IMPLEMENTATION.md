# Phase 9 — Integrasi Stock-In dan standardisasi dropdown

Workspace: D:/stockpilot-frontend. Branch: revan. Melanjutkan perubahan lokal existing, tanpa commit/push/merge/deploy. Produk Kecap Testing Phase9/SKU-000001 dan database utama tidak diubah. Migration023–030, Backend Gate, RLS, VAPID, Vault, scheduler dan secret tidak disentuh.

## Root cause dan integrasi route

ManualStockIn sudah ada di src/components/ManualStockIn.tsx dan POST /api/v1/receiving/manual sudah memanggil RPC manual_stock_in dari027. Sebelumnya form hanya dapat dibuka sebagai tab manual pada route /penerimaan yang default-nya Purchase Order. Tidak ada route /stock-in, menu NAV/kelompok Stok, atau tombol menuju form ini dari Persediaan/detail. Ini masalah discoverability/integrasi, bukan kebutuhan membuat endpoint atau tabel baru.

| Akses | Implementasi |
|---|---|
| /stock-in | komponen ManualStockIn existing dengan heading standalone |
| Sidebar/lembar menu mobile | Stock-In pada grup Stok, hanya Owner/Admin |
| Persediaan | tombol Stock-In untuk manager dan Stock-Out untuk role yang diizinkan |
| Detail produk | /stock-in?product_id=<ID> membawa ID produk; form mengambil ulang data melalui API |
| /penerimaan | tab manual existing tetap menggunakan komponen yang sama; PO workflow tetap ada |
| /stock-out | route existing, Stock-Out nonpenjualan; tidak dicampur transaksi POS |

Layout NAV tetap menjadi route guard. Komponen manual dan dependency backend juga menegakkan Owner/Admin. Staf tidak diberi akses Stock-In atau data keuangan manager. Tidak ada halaman, mutation endpoint atau database proxy duplikat.

## Form Stock-In

- Shared async SearchCombobox memilih produk berdasarkan ID aktual, nama/SKU/QR dan exact identifier fallback. Scanner existing tetap dipakai untuk QR/HID/manual code.
- Produk deep-link dimuat ulang, supplier produk, unit, saldo dan harga jual existing ditampilkan. Data invalid/gagal muat tidak dianggap stok0.
- Quantity integer1..100000, expiry valid dan tidak lewat, sumber/catatan maksimal sesuai kontrak, harga baru opsional dengan validasi desimal exact. Expiry wajib karena RPC027 dan tabel batch memang mewajibkannya; sistem tidak mengarang tanggal.
- Batch code readonly: dihasilkan otomatis. Client tidak mengirim batch_code, stock, supplier override atau actor.
- Preview saldo dan konfirmasi barang fisik tidak menulis stok. Hanya POST existing /receiving/manual melakukan mutasi. Setelah respons sukses, saldo/harga dibaca ulang; kegagalan refresh bukan alasan membuat penerimaan ulang.
- Lock ref dipasang sebelum dialog konfirmasi untuk menahan double-click; attempt helper memakai key yang sama untuk payload sama, menolak perubahan payload pending, dan baru membersihkan key setelah respons sukses/penolakan definitif. Respons ambigu mengunci form dan menyediakan retry dengan data/key yang sama.
- Konteks retry saat ini disimpan dalam memori komponen. Jangan reload/meninggalkan halaman ketika status belum pasti; setelah reload, periksa movement/receipt dahulu sebelum memasukkan penerimaan baru. Tidak ada klaim pemulihan nonce lintas reload.

RPC027 existing tetap menjadi batas transaksi: request/product locks, actor/payload replay, batch otomatis023, inventory_transaction, optional price dan receipt berada dalam satu transaction. Error SQL semestinya rollback seluruhnya; ini hasil audit source, belum PostgreSQL live PASS. Audit stok existing dari005 dan audit harga024 tetap digunakan. Harga kosong menjadi p_price=null, mempertahankan product_prices sebelumnya. Edit produk tetap tidak menulis stock.

## Sistem komponen bersama

SearchCombobox.tsx diperluas, bukan dibuat ulang per halaman:

- single selection statis/API, static multiple-selection saat dibutuhkan; kontrol checkbox/radio yang lebih tepat tidak diubah;
- Select adalah adapter declarative option existing menuju SearchCombobox, termasuk controlled/uncontrolled/default value dan disabled state;
- API search debounced180ms, AbortController, halaman25 dengan Muat berikutnya, deduplikasi, selected-ID hydration, cache label pilihan agar tidak fetch detail berulang setelah memilih;
- label utama/sekunder, SKU/kode, optional clear, validasi required, loading/empty/error/retry, keyboard Arrow/Home/End/Enter/Escape/Tab, ARIA listbox/combobox;
- dependent params seperti supplier_id mengatur produk PO; parent mereset item ketika supplier berubah; duplicate item dinonaktifkan;
- kategori nonaktif tidak bisa ditetapkan pada create, tetapi pilihan existing tetap di-hydrate; filter laporan/inventory boleh memilih kategori arsip secara eksplisit;
- portal ke dialog terdekat/body dan Popover top layer jika tersedia, fixed positioning serta clamping viewport, resize/scroll/visualViewport, click outside dan Escape. Actual clipping pada browser tetap perlu acceptance;
- CSS .combo-* memakai token surface/ink/line/teal untuk light/dark, field height/font/border/chevron/focus/disabled konsisten dan reduced-motion dipertahankan.

Static options tidak membuat request API. FK yang disimpan adalah ID; query pencarian tidak menjadi FK. Nilai statis role/metode/status/unit tetap kode yang diharapkan API. Tidak ada UUID mentah sebagai label pilihan. SKU/QR lookup literal existing tetap digunakan; tidak mengakses Supabase business tables dari browser.

## Cakupan seluruh src

Audit JSX final:29 callsite Select statis dan19 callsite SearchCombobox/Picker API dalam14 file,0 native select/datalist. Angka adalah callsite source, bukan jumlah instance dinamis. Rincian mesin: STOCK_IN_DROPDOWN_AUDIT.json.

| Halaman/modul | Kontrol yang distandardisasi |
|---|---|
| Persediaan/ProductFields | kategori, supplier, satuan, status aktif, filter/sort; Edit dan harga existing dipertahankan |
| Supplier/Batch/Stock Movements | pemilih FK dan jenis/status/sort melalui Operations; input nama/kontak/angka tidak diubah menjadi dropdown |
| Stock-In | produk async, sumber statis, scanner existing, deep link produk |
| Stock-Out | produk/batch dependent, jenis transaksi; alasan tetap required pada route nonpenjualan |
| Categories | status filter; checkbox aktif/nonaktif edit tetap semantik checkbox |
| PurchaseOrders | supplier async, produk berdasarkan supplier, batch, filter status/supplier; tidak lagi memuat semua halaman opsi lewat allPages |
| Receiving | pilihan item dari PO yang telah dimuat memakai Select; kode QR tetap input/scanner identifier |
| POS | pemilih produk/kategori async, metode bayar, metode histori, ukuran struk; catalog tile dan HID/scanner bukan dropdown dan tetap ada |
| SalesCart | produk dan batch async; batch penjualan dibatasi saldo positif dan expiry, FEFO/backend checks tetap berlaku |
| StockCount | produk async; review preview existing dipertahankan, tidak mengaktifkan adjustment yang sebelumnya belum atomic |
| Dashboard | periode transaksi statis |
| Labels | ukuran/media cetak statis |
| Reports/preset | jenis, periode, kategori/supplier, status, urut; kategori filter tetap mengirim nama canonical ke kontrak laporan existing dari ID pilihan |
| Schedule | filter status, jenis tugas, frekuensi, hari; date/interval numeric tetap semantik existing |
| Settings/AutomationPanel | zona waktu; audience/preferences checkbox dan switch tidak diganti |
| Accounts | tidak ditemukan dropdown role/status: role creation fixed dan status berupa tombol existing. Tidak menambah role editor yang melampaui RBAC |
| Audit/Approval/Notifications/Login/Assistant | tidak ditemukan selection dropdown tambahan; search/date/buttons/radio/checkbox tetap dipertahankan |
| Stock Assignment | tidak ditemukan file, route atau selector modul ini pada source aktif. Tidak mengarang modul/claim compatibility; kontribusi branch lain perlu integrasi terpisah bila memang ada |

## File perubahan tugas ini

App.tsx; Layout.tsx; ManualStockIn.tsx; SearchCombobox.tsx; ProductFields.tsx; SalesCart.tsx; StockCount.tsx; AutomationPanel.tsx; Operations.tsx; PurchaseOrders.tsx; POS.tsx; Categories.tsx; Dashboard.tsx; Labels.tsx; Receiving.tsx; Reports.tsx; Schedule.tsx; index.css; lib/productForm.ts (tipe pilihan), lib/stockIn.ts, lib/combobox.ts; backend/operations.py (filter category_id/available dan pencarian QR); backend/test_stock_in_integration.py; tests/combobox-harness.mjs, product-form.test.mjs, global-dropdown.test.mjs, stock-in.test.mjs; dokumen ini dan JSON audit.

## Hasil verifikasi

- Backend full regression:231 PASS, mocked transports/dependencies; termasuk7 tes Stock-In/selector baru.
- Frontend full regression:72 PASS; state simulation/helper/struktur JSX, termasuk static/async, paging/dependent, inactive filter, keyboard, idempotency dan popup geometry.
- Production build:PASS; warning ukuran chunk existing tetap ada.
- git diff --check:PASS.
- Browser acceptance desktop/mobile/modal/light/dark: BELUM dilakukan pada perubahan ini. Chrome headless pada pengujian sebelumnya terblokir renderer/GPU; tidak ada klaim popup top-layer/visual clipping PASS hanya berdasarkan unit test.
- PostgreSQL live/RLS/concurrency/audit/rollback: BELUM dilakukan. Tidak ada SQL atau test write pada database utama. Fixture API tidak membuktikan atomicity database.
-39 acceptance Persediaan adalah hasil yang dilaporkan pengguna sebelum refactor; perlu retest, bukan diklaim lulus ulang otomatis.

Backend suite menggunakan backend/.venv dan AGENT_LLM_ANSWERS=false untuk isolasi provider mock. Beberapa fixture negatif existing mencetak FAIL diagnostic yang memang diuji; ringkasan unittest OK/exit status adalah hasil suite.

## Manual acceptance setelah source terbaru dijalankan

1. Login Owner/Admin: menu Stock-In tampil di grup Stok. Staf: menu tidak ada dan direct /stock-in ditolak/redirect. Stock-Out tetap terpisah dari POS.
2. Buka dari Persediaan dan detail produk. Pastikan ID, nama/SKU, supplier, saldo, harga existing benar. Pada produk pengujian jangan langsung submit tanpa tindakan manual yang disetujui operator.
3. Cari nama/SKU/kode, scan QR existing, ketik identifier tidak dikenal/ambiguous, ganti produk cepat: data lama tidak diterapkan. Coba dataset>25 dan Muat berikutnya.
4. Quantity0/negatif/desimal/lebih batas, expiry invalid/lewat, harga negatif/NaN/lebih2desimal ditolak. Batch readonly dan tidak ada request insert batch terpisah.
5. Penerimaan manual yang diizinkan: cek saldo sebelum/sesudah, satu batch otomatis, satu movement, audit actor dan harga. Harga kosong mempertahankan harga sebelumnya. Tidak ada nominal struk lama berubah.
6. Double-click/timeout: ulangi payload dan key sama, jangan reload saat ambigu. Pastikan satu penerimaan/batch; rollback/concurrency test hanya di database disposable.
7. Retest39 Inventory acceptance: Add/Edit, kategori/supplier existing, SKU/QR/stock readonly, selling-price single source, sticky table. Unit/status baru memakai komponen yang sama.
8. PO: ubah supplier -> item direset; search produk hanya supplier terpilih; duplicate item disabled; save/review/approve/order/receive tetap sesuai peran. Legacy receiving batch selector tetap dependent.
9. POS/Sales: nama/SKU/QR, category filter, payment selection/history, batch layak jual/FEFO, current-price revalidation dan receipt historis. Stock-Out tidak mencatat sale.
10. Di setiap modul tabel audit: pilih statis/API, clear/required/disabled, edit hydrate, error/retry/empty, kategori arsip, keyboard/screen reader. Static options tidak boleh memanggil API.
11. Desktop/tablet/mobile, keyboard terbuka, light/dark: buka dropdown di bagian bawah modal/card/table overflow; scroll/resize/klik luar/Escape. Panel tidak terpotong, tidak tertinggal setelah dialog ditutup, dan pilihan tetap terpilih.
12. Accounts/status, automation audience/preferences, stock count preview, notification/push/logout/idle regression tetap seperti sebelumnya. Modul Stock Assignment yang tidak ada source-nya tidak diberi status PASS.

Tidak ada dependency baru, migration, secret, database mutation atau deploy otomatis. Langkah live/manual tetap dikendalikan operator.
