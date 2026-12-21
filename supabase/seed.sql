-- Data awal contoh (jalankan setelah 001_schema.sql)
insert into suppliers (name, lead_time_days, moq) values
  ('CV Sumber Pangan', 3, 12), ('PT Pangan Makmur', 4, 10), ('UD Maju Jaya', 2, 6),
  ('PT Tirta Abadi', 3, 24), ('CV Rasa Nusantara', 3, 6), ('PT Bersih Lestari', 5, 12);

insert into products (sku, name, category, unit, supplier_id, buy_price, min_stock, stock)
select v.sku, v.name, v.cat, v.unit, s.id, v.price, v.minst, v.stock from (values
  ('MYK-002', 'Minyak Goreng 1 Liter', 'Sembako', 'pouch', 'CV Sumber Pangan', 16500, 20, 5),
  ('BRS-005', 'Beras Premium 5 Kg', 'Sembako', 'sak', 'PT Pangan Makmur', 68000, 15, 4),
  ('GLA-002', 'Gula Pasir 1 Kg', 'Sembako', 'pcs', 'CV Sumber Pangan', 14500, 15, 9),
  ('SSU-001', 'Susu UHT Full Cream 1L', 'Minuman', 'kotak', 'UD Maju Jaya', 18500, 20, 6),
  ('MIE-001', 'Mi Instan Goreng', 'Makanan', 'bungkus', 'PT Pangan Makmur', 2700, 40, 12),
  ('TLR-001', 'Telur Ayam Negeri 1 Kg', 'Sembako', 'kg', 'UD Maju Jaya', 27000, 15, 3),
  ('AIR-600', 'Air Mineral 600 ml', 'Minuman', 'botol', 'PT Tirta Abadi', 3000, 48, 72),
  ('BSK-010', 'Biskuit Assorted', 'Makanan', 'kaleng', 'CV Rasa Nusantara', 32000, 10, 0),
  ('DTR-090', 'Deterjen Bubuk 800 g', 'Rumah Tangga', 'pcs', 'PT Bersih Lestari', 21500, 12, 28),
  ('SBN-004', 'Sabun Mandi Batang', 'Rumah Tangga', 'pcs', 'PT Bersih Lestari', 3100, 20, 52),
  ('TEH-003', 'Teh Celup 25 Kantong', 'Minuman', 'kotak', 'UD Maju Jaya', 7200, 12, 11),
  ('ROT-007', 'Roti Tawar', 'Makanan', 'bungkus', 'CV Rasa Nusantara', 13000, 6, 8)
) as v(sku, name, cat, unit, supplier, price, minst, stock) join suppliers s on s.name = v.supplier;

insert into product_batches (product_id, batch_code, expiry_date, qty)
select p.id, 'B-' || p.sku, v.d::date, p.stock from (values
  ('MYK-002', '2027-03-10'), ('SSU-001', '2026-12-30'), ('TLR-001', '2026-12-26'), ('ROT-007', '2026-12-24')
) as v(sku, d) join products p on p.sku = v.sku;
