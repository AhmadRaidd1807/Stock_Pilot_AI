import test from 'node:test';import assert from 'node:assert/strict';import {modules} from './combobox-harness.mjs';
const helper=()=>modules()('src/lib/stockIn.ts');
test('stock-in request delegates batch/stock generation and preserves absent selling price',()=>{
 const {stockInBody}=helper();const body=stockInBody({id:'p'},'2','2099-01-01','Stok awal','Catatan','','2027-01-02');
 assert.equal(body.qty,2);assert.equal(body.sell_price,null);assert.equal(body.reason,'Stok awal: Catatan');assert.equal('batch_code' in body,false);assert.equal('stock' in body,false);assert.equal('supplier_id' in body,false);
 assert.equal(stockInBody({id:'p'},'2','2099-01-01','Retur','','8000.50','2027-01-02').sell_price,'8000.50');
});
test('stock-in validates integral quantity, actual expiry, active product and reason before request',()=>{
 const {stockInBody}=helper(),make=(qty='1',expiry='2099-01-01',reason='Stok awal',price='')=>stockInBody({id:'p'},qty,expiry,reason,'',price,'2027-01-02');
 for(const qty of ['0','-1','1.5','100001','NaN'])assert.throws(()=>make(qty));
 for(const date of ['','2026-12-31','2027-02-30'])assert.throws(()=>make('1',date));
 assert.throws(()=>make('1','2099-01-01',''));assert.throws(()=>make('1','2099-01-01','Stok awal','NaN'));
 assert.throws(()=>stockInBody({id:'p',is_active:false},'1','2099-01-01','Stok awal','','','2027-01-02'));
});
test('stock-in retry keeps one key; altered pending data denied; confirmed new receipt gets fresh key',()=>{
 const {stockInAttempt,stockInBody}=helper();let ids=0;const attempt=stockInAttempt(()=>String(++ids)),body=stockInBody({id:'p'},'1','2099-01-01','Stok awal','','','2027-01-02');
 assert.equal(attempt.prepare(body).request_id,'1');assert.equal(attempt.prepare(body).request_id,'1');assert.equal(ids,1);assert.throws(()=>attempt.prepare({...body,qty:2}));attempt.clear();assert.equal(attempt.prepare(body).request_id,'2');
});
