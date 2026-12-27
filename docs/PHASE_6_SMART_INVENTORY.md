# Phase 6 smart inventory review

Available locally: scanner uses native BarcodeDetector when its advertised formats cover QR, EAN-13, EAN-8, UPC-A, UPC-E and Code 128, otherwise the ZXing fallback. Upload accepts PNG/JPEG up to 5 MB, checks file signature and dimensions and decodes on the device. Native detection can offer multiple codes; the ZXing fallback returns a single detected code. QR label generation is local, first verifies exact identifier lookup, and includes only product name, SKU and the identifier chosen for encoding. Generated identifiers are not saved to the database.

Stock opname provides a read-only preview and checks whether the recorded stock changed. This check does not make an adjustment safe against concurrent transactions. Adjustment remains disabled until a conditional database transaction is designed and tested.

Migration draft 016 is NO-GO and aborts intentionally. The proposed table alone does not ensure uniqueness across existing SKU, internal QR and retail barcode namespaces. Preflight and postflight are read-only; check collisions and privileges against the actual database before further design. Recovery after any future deployment must preserve barcode data until exports and dependencies are reviewed. No migration is applied by this work.

Manual browser checklist using existing approved QA data:
1. Open Persediaan as Owner and Staff, scan an existing QR with rear and front camera, close the modal and verify the camera indicator turns off.
2. Deny camera permission and test manual/USB input. Open an unknown code as Owner and Staff and verify only the Owner sees product preview creation.
3. Upload a valid PNG/JPEG and a corrupted file. Check size rejection and choose among multiple codes if the browser detects them.
4. Open product detail, verify QR corresponds to the selected product, download PNG, print multiple labels and scan a printed label.
5. In stock opname select a product, enter a physical count and reason, verify discrepancy, then check the revalidation message. No stock change should occur.
6. Repeat on mobile, in dark mode and during role switch. Camera and print behavior depends on the browser.

The read-only runner is supabase/tests/phase6_smart_inventory_readonly.py. It requests approved QA credentials locally, does not print financial values and performs no business writes. Alerts and barcode feature availability checks are marked blocked while those APIs do not exist.

Business-write tests, provider vision smoke tests and PostgreSQL concurrency/rollback tests are not performed by the runner. Coordinate and obtain separate approval before any actual business-write acceptance.
