import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {modules,nodes,text,mount} from './combobox-harness.mjs';
test('static option search and selection use no API and controlled values persist',async()=>{
 const changes=[],calls=[];const options=[{id:'cash',name:'Tunai'},{id:'qris',name:'QRIS manual'}];
 const box=mount({source:undefined,label:'Metode',options,value:'cash',onChange:value=>{changes.push(value);box.setProps({value})}},async path=>{calls.push(path);return []});
 try{box.input().props.onFocus();box.render();box.input().props.onChange({target:{value:'QRIS'}});box.render();box.render();
  assert.equal(nodes(box.tree).filter(n=>n.props?.role==='option').length,1);box.key('ArrowDown');box.key('Enter');assert.deepEqual(changes,['qris']);assert.equal(box.input().props.value,'QRIS manual');assert.equal(calls.length,0);
 }finally{box.close()}
});
test('static compatibility adapter retains uncontrolled selection and first-option defaults',()=>{
 const children=[{type:'option',props:{value:'a',children:'Aktif'}},{type:'option',props:{value:'b',children:'Nonaktif'}}];let selected;
 const box=mount({children,onChange:event=>selected=event.target.value,source:undefined,value:undefined},async()=>{throw Error('Static option must not fetch')},'Select');
 try{assert.equal(box.tree.props.value,'a');box.tree.props.onChange('b');box.render();assert.equal(selected,'b');assert.equal(box.tree.props.value,'b')}finally{box.close()}
});
test('async paging appends unique results and resets on dependent supplier changes',async()=>{
 const calls=[];const box=mount({source:'products',params:{supplier_id:'s1'},label:'Produk PO',value:'',onChange(){}},async url=>{
  calls.push(url);const search=new URLSearchParams(url.split('?')[1]);return Array.from({length:search.get('offset')==='25'?1:25},(_,n)=>({id:search.get('supplier_id')+'-'+(Number(search.get('offset'))+n),name:'Produk '+n,sku:'SKU-'+n}));
 });
 try{box.input().props.onFocus();box.render();await box.settle();assert.equal(nodes(box.tree).filter(n=>n.props?.role==='option').length,25);
  box.find(n=>n.type==='button'&&text(n)==='Muat berikutnya').props.onClick();box.render();await box.settle();assert.equal(nodes(box.tree).filter(n=>n.props?.role==='option').length,26);
  box.setProps({params:{supplier_id:'s2'}});box.render();await box.settle();assert.ok(calls.some(url=>url.includes('supplier_id=s2')&&url.includes('offset=0')));assert.ok(nodes(box.tree).filter(n=>n.props?.role==='option').every(n=>n.props.id));
 }finally{box.close()}
});
test('static multi-selection, disabled rows, Escape and clear share the same control',()=>{
 let values=[];const box=mount({source:undefined,options:[{id:'a',name:'Owner'},{id:'b',name:'Admin',disabled:true}],multiple:true,values,required:false,onChange(){},onValuesChange:next=>{values=next;box.setProps({values})}},async()=>[]);
 try{box.input().props.onFocus();box.render();box.render();box.key('ArrowDown');box.key('Enter');assert.deepEqual(Array.from(values),['a']);box.key('End');box.key('Enter');assert.deepEqual(Array.from(values),['a']);box.key('Escape');assert.equal(box.input().props['aria-expanded'],false);
  box.find(n=>n.type==='button'&&n.props['aria-label']?.startsWith('Hapus')).props.onClick();assert.equal(values.length,0);
 }finally{box.close()}
});
test('all frontend selection controls use shared components; dialogs/actions/checks remain semantic',()=>{
 const files=[];function scan(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const file=dir+'/'+item.name;if(item.isDirectory())scan(file);else if(file.endsWith('.tsx'))files.push(file)}}scan('src');
 const native=[];for(const file of files){const source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);function visit(node){if((ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node))&&['select','datalist'].includes(node.tagName.getText(source)))native.push(file);ts.forEachChild(node,visit)}visit(source)}assert.deepEqual(native,[]);
 const combo=fs.readFileSync('src/components/SearchCombobox.tsx','utf8');assert.ok(combo.includes('showPopover'));assert.ok(combo.includes("closest('dialog')"));assert.ok(combo.includes('createPortal'));assert.ok(combo.includes('visualViewport'));assert.ok(combo.includes("'pointerdown'"));
});
test('Stock-In route, manager-only navigation and product deep link reuse existing form/RPC',()=>{
 const app=fs.readFileSync('src/App.tsx','utf8'),layout=fs.readFileSync('src/components/Layout.tsx','utf8'),ops=fs.readFileSync('src/pages/Operations.tsx','utf8'),form=fs.readFileSync('src/components/ManualStockIn.tsx','utf8');
 assert.match(app,/path="stock-in" element={<ManualStockIn standalone/);assert.match(layout,/to: "\/stock-in", label: "Stock-In", roles: OA/);assert.ok(ops.includes('/stock-in?product_id='));assert.ok(form.includes("params.get('product_id')"));assert.ok(form.includes("'/receiving/manual'"));assert.ok(form.includes('lock.current=true'));assert.ok(form.includes('readOnly'));assert.ok(!form.includes("'/batches'"));
});

test('identifier fallback respects dependent supplier and active product constraints',async()=>{
 const calls=[];const box=mount({source:'products',params:{supplier_id:'s1',active:'true'},label:'Produk',onChange(){}},async url=>{calls.push(url);return url.startsWith('/product-identifiers/')?{id:'p',name:'Kecap',sku:'00001',supplier_id:'s2',is_active:true}:[]});
 try{box.input().props.onFocus();box.input().props.onChange({target:{value:'00001'}});box.render();box.render();await box.settle();assert.ok(calls.some(url=>url.includes('/product-identifiers/lookup?code=00001')));assert.equal(nodes(box.tree).filter(n=>n.props?.role==='option').length,0)}finally{box.close()}
});

test('popup positioning stays within narrow viewport and opens above near modal bottom',()=>{
 const {comboPosition}=modules()('src/lib/combobox.ts');
 const top=comboPosition({left:300,top:380,bottom:420,width:270},{width:390,height:480});
 assert.ok(top.left>=8);assert.ok(top.left+top.width<=382);assert.ok(top.top>=8);assert.ok(top.top+top.maxHeight<=472);assert.ok(top.top<380);
 const narrow=comboPosition({left:-30,top:10,bottom:50,width:600},{width:320,height:220,top:20});
 assert.ok(narrow.left>=8);assert.ok(narrow.width<=304);assert.ok(narrow.top+narrow.maxHeight<=232);
});
test('archived category filters can select existing data without relaxing create forms',async()=>{
 const row={id:'old',name:'Arsip',is_active:false},selected=[];
 const box=mount({source:'categories',params:{active:'all'},allowInactive:true,onChange:id=>selected.push(id)},async url=>{assert.equal(new URLSearchParams(url.split('?')[1]).has('active'),false);return [row]});
 try{box.input().props.onFocus();box.render();await box.settle();box.key('ArrowDown');box.key('Enter');assert.deepEqual(selected,['old'])}finally{box.close()}
});
