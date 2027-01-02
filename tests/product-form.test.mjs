import test from 'node:test';
import assert from 'node:assert/strict';
import {modules,nodes,text,mount} from './combobox-harness.mjs';
const base={name:'Beras',unit:'pcs',min_stock:'0',buy_price:'120.50',category_id:'category-id',supplier_id:'supplier-id',is_active:'true',sku:'MUST-NOT-SEND',qr_code:'PERMANENT',sell_price:'999',stock:'999'};
test('product create delegates SKU/stock and selling price; retains selected category/supplier IDs',()=>{
 const {productPayload}=modules()('src/lib/productForm.ts');const body=productPayload(base,false);
 assert.equal(body.category_id,'category-id');assert.equal(body.supplier_id,'supplier-id');assert.equal(body.buy_price,'120.50');
 for(const field of ['sku','stock','sell_price'])assert.equal(field in body,false);
 assert.throws(()=>productPayload({...base,category_id:''},false),/kategori/);
});
test('edit payload preserves identifiers and nullable legacy category/supplier',()=>{
 const {productPayload}=modules()('src/lib/productForm.ts');const body=productPayload({...base,category_id:'',category:'Legacy',supplier_id:''},true);
 assert.equal(body.category,'Legacy');assert.equal(body.supplier_id,null);
 for(const field of ['sku','qr_code','stock','sell_price'])assert.equal(field in body,false);
 assert.throws(()=>productPayload({...base,min_stock:'1.5'},true),/bilangan/);
});
test('product fields expose readonly SKU, zero initial stock and explicit searchable supplier/category',()=>{
 const load=modules();const fields=load('src/components/ProductFields.tsx').default({form:base,editing:false,manager:true,busy:false,set(){}});
 const inputs=nodes(fields).filter(n=>n.type==='input');
 assert.ok(inputs.some(n=>n.props.readOnly&&n.props.placeholder==='Dihasilkan otomatis oleh sistem'&&!n.props.required));
 assert.ok(inputs.some(n=>n.props.readOnly&&n.props.value==='0'));
 assert.deepEqual(nodes(fields).filter(n=>typeof n.type==='function'&&n.props.source).map(n=>n.props.source),['categories','suppliers']);
 const staff=load('src/components/ProductFields.tsx').default({form:base,editing:true,manager:false,busy:false,set(){}});
 assert.equal(text(staff).includes('Harga beli'),false);
 assert.equal(text(fields).includes('juga dapat diperbarui melalui Stock-In'),true);
});
test('combobox loads active categories, handles keyboard selection and keeps selection across searches',async()=>{
 const calls=[],selected=[];const row={id:'a',name:'Minuman',code:'CAT-0001',is_active:true};
 const box=mount({onChange:(id)=>{selected.push(id);box.setProps({value:id})}},async path=>{calls.push(path);return path==='/categories/a'?row:path.includes('none')?[]:[row]});
 try{
  box.input().props.onFocus();box.render();box.render();assert.match(text(box.tree),/Memuat kategori/);await box.settle();
  assert.ok(calls.some(path=>path.includes('&active=true')));
  box.key('ArrowDown');box.key('Enter');await box.settle();assert.deepEqual(selected,['a']);assert.match(box.input().props.value,/Minuman.*CAT-0001/);
  box.input().props.onFocus();box.input().props.onChange({target:{value:'none'}});box.render();await box.settle();
  assert.match(text(box.tree),/Tidak ada kategori/);box.key('Escape');assert.match(box.input().props.value,/Minuman/);assert.deepEqual(selected,['a']);
 }finally{box.close()}
});
test('combobox presents recoverable errors and supports supplier selection hydration without free text writes',async()=>{
 let fail=true;const chosen=[];const box=mount({source:'suppliers',label:'Supplier',value:'s',required:false,onChange:id=>chosen.push(id)},async path=>{
  if(path==='/suppliers/s')return {id:'s',name:'PT Supplier',code:'SUP-01'};
  if(fail)throw Error('Jaringan terputus');return [];
 });
 try{
  await box.settle();assert.match(box.input().props.value,/PT Supplier.*SUP-01/);
  box.input().props.onFocus();box.render();await box.settle();assert.match(text(box.tree),/Jaringan terputus/);
  fail=false;box.find(n=>n.type==='button'&&text(n)==='Coba lagi').props.onClick();box.render();await box.settle();assert.match(text(box.tree),/Tidak ada supplier/);
  box.input().props.onChange({target:{value:'teks bebas'}});box.render();box.key('Enter');assert.deepEqual(chosen,[]);
 }finally{box.close()}
});
test('keyboard wraps options, supports Home/End and refuses empty lists',()=>{
 const {optionIndex,selectionLabel}=modules()('src/lib/productForm.ts');
 assert.equal(optionIndex('ArrowDown',-1,2),0);assert.equal(optionIndex('ArrowDown',1,2),0);assert.equal(optionIndex('ArrowUp',0,2),1);
 assert.equal(optionIndex('Home',1,2),0);assert.equal(optionIndex('End',0,2),1);assert.equal(optionIndex('ArrowDown',0,0),-1);
 assert.match(selectionLabel({id:'a',name:'Kategori',code:'CAT-01',is_active:false}),/CAT-01.*nonaktif/);
});

test('optional selling price preserves blank, accepts zero and validates exact money before product writes',()=>{
 const {optionalSellingPrice,productMargin}=modules()('src/lib/productForm.ts');
 assert.equal(optionalSellingPrice(''),null);assert.equal(optionalSellingPrice('  '),null);assert.equal(optionalSellingPrice('0'),'0.00');assert.equal(optionalSellingPrice('12500.5'),'12500.50');
 for(const invalid of ['-1','NaN','Infinity','1.001','1000000000000'])assert.throws(()=>optionalSellingPrice(invalid));
 const margin=productMargin('75.00','100.00');assert.equal(margin.amount,'25.00');assert.equal(margin.margin,'25.00');
 assert.equal(productMargin('100.00','80.00').margin,'-25.00');assert.equal(productMargin('1','0').margin,null);
});
test('price-only write uses existing endpoint, preserves absent value, and retries without product/stock writes',async()=>{
 const {saveOptionalProductPrice}=modules()('src/lib/productForm.ts'),calls=[];
 const request=async(path,options)=>{calls.push({path,options});if(calls.length===1)throw Error('network')};
 assert.equal((await saveOptionalProductPrice('id',null,request)).saved,true);assert.equal(calls.length,0);
 const first=await saveOptionalProductPrice('id','12500.50',request);assert.equal(first.saved,false);assert.equal(first.retry.id,'id');
 const second=await saveOptionalProductPrice(first.retry.id,first.retry.price,request);assert.equal(second.saved,true);
 assert.equal(calls.length,2);assert.ok(calls.every(call=>call.path==='/product-prices/id'&&call.options.method==='PUT'));
 assert.deepEqual(JSON.parse(calls[0].options.body),{sell_price:'12500.50'});
 assert.equal((await saveOptionalProductPrice(undefined,'1.00',request)).saved,false);assert.equal(calls.length,2);
});
test('edit fields retain selected IDs, readonly SKU/QR/stock and manager-only optional selling price',()=>{
 const fields=modules()('src/components/ProductFields.tsx').default({form:base,editing:true,productId:'product-id',manager:true,busy:false,set(){}});
 const inputs=nodes(fields).filter(node=>node.type==='input');
 assert.ok(inputs.some(node=>node.props.readOnly&&node.props.value===base.sku));
 assert.ok(inputs.some(node=>node.props.readOnly&&node.props.value==='STOCKPILOT:PRODUCT:v1:product-id'));
 assert.ok(inputs.some(node=>node.props.readOnly&&node.props.value===base.stock));
 const combos=nodes(fields).filter(node=>typeof node.type==='function'&&node.props.source);assert.equal(combos[0].props.value,base.category_id);assert.equal(combos[1].props.value,base.supplier_id);
 const price=nodes(fields).find(node=>node.type==='label'&&text(node).startsWith('Harga jual'));assert.ok(price);assert.equal(nodes(price).find(node=>node.type==='input').props.required,undefined);
});
