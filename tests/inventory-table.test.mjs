import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function component(path){const module={exports:{}};const jsx=(type,props)=>({type,props});
 const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext('(function(require,module,exports){'+code+'\n})')(()=>({jsx,jsxs:jsx}),module,module.exports);return module.exports.default;
}
function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);return node&&typeof node==='object'?[node,...nodes(node.props?.children)]:[]}
const row={id:'p',sku:'SKU-1',name:'Beras',stock:5,min_stock:2,category_id:'c',supplier_id:'s',sell_price:'100',buy_price:'75',qr_code:'OLD'};
const columns=['sku','name','stock','min_stock','category','supplier_name','sell_price','buy_price','batch_count','expiration_status'];
const labels=Object.fromEntries(columns.map(key=>[key,key]));
test('Owner/Admin actions remain available in desktop sticky cells and mobile cards',()=>{
 const Table=component('src/components/InventoryTable.tsx');for(const role of ['Owner','Admin']){
  const calls=[];const tree=Table({rows:[row],columns,labels,manager:true,render:(_,value)=>value,onView:value=>calls.push(['view',value.id]),onEdit:value=>calls.push(['edit',value.id])});
  const buttons=nodes(tree).filter(node=>node.type==='button');assert.equal(buttons.length,4);
  buttons.find(node=>node.props.title==='Edit Produk').props.onClick();buttons.find(node=>node.props.title==='Lihat Detail').props.onClick();assert.deepEqual(calls,[['edit','p'],['view','p']]);
  assert.ok(nodes(tree).some(node=>node.type==='td'&&node.props.className==='inventory-sticky-action'));
  assert.ok(nodes(tree).some(node=>node.type==='div'&&node.props.className==='inventory-cards'));
 }
});
test('Staff has detail access without Edit and loading disables all record actions',()=>{
 const Table=component('src/components/InventoryTable.tsx');const props={rows:[row],columns:columns.filter(key=>key!=='buy_price'),labels,render:(_,value)=>value,onView(){},onEdit(){}};
 const staff=nodes(Table({...props,manager:false}));assert.equal(staff.filter(node=>node.type==='button').length,2);assert.equal(staff.some(node=>node.props?.title==='Edit Produk'),false);
 assert.ok(nodes(Table({...props,manager:true,busy:true})).filter(node=>node.type==='button').every(node=>node.props.disabled));
});
test('Product detail exposes edit only to managers and retains operational fields / supplier / QR',()=>{
 const Detail=component('src/components/ProductDetails.tsx');let edited=0;
 const props={product:row,labels,busy:false,render:(_,value)=>value,onEdit:()=>edited++};
 const manager=nodes(Detail({...props,manager:true}));manager.find(node=>node.type==='button').props.onClick();assert.equal(edited,1);
 assert.equal(nodes(Detail({...props,manager:false})).some(node=>node.type==='button'),false);
 const values=manager.filter(node=>node.type==='dd').map(node=>node.props.children);assert.ok(values.includes('SKU-1'));assert.ok(values.includes('OLD'));assert.ok(values.includes(5));assert.ok(values.includes(2));
});
