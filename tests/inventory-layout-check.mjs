// Local, read-only rendering fixture. No auth, API, shared database or browser profile.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const chrome=[process.env.CHROME_EXE,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(file=>file&&fs.existsSync(file));
if(!chrome){console.log('BLOCKED: local headless Chrome unavailable.');process.exitCode=2;}else{
 const module={exports:{}};
 const code=ts.transpileModule(fs.readFileSync('src/components/InventoryTable.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext('(function(require,module,exports){'+code+'\n})')(require,module,module.exports);
 const Table=module.exports.default;
 const columns=['sku','name','category','supplier_name','unit','stock','min_stock','stock_status','buy_price','sell_price','profit','batch_count','expiration_status','is_active'];
 const labels={sku:'SKU',name:'Nama produk',category:'Kategori',supplier_name:'Supplier',unit:'Satuan',stock:'Stok',min_stock:'Minimum stok',stock_status:'Status stok',buy_price:'Harga beli',sell_price:'Harga jual',profit:'Keuntungan',batch_count:'Jumlah batch',expiration_status:'Status kedaluwarsa',is_active:'Aktif'};
 const rows=Array.from({length:20},(_,i)=>({id:String(i),sku:'SKU-'+String(i).padStart(6,'0'),name:'ProdukDenganNamaSangatPanjangTanpaSpasiUntukMengujiWrapping'+i,category:'Kategori panjang',supplier_name:'Supplier dengan nama cukup panjang',unit:'pcs',stock:10,min_stock:2,stock_status:'Aman',buy_price:'Rp 10.000,00',sell_price:'Rp 12.500,00',profit:'Rp 2.500,00 (20%)',batch_count:3,expiration_status:'Mendekati 30 hari',is_active:'Aktif'}));
 const markup=renderToStaticMarkup(React.createElement(Table,{rows,columns,labels,manager:true,render:(_,value)=>value,onView(){},onEdit(){}}));
 const css=fs.readdirSync('dist/assets').find(file=>/^index-.*\.css$/.test(file));
 assert.ok(css,'Run production build before layout fixture');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'stockpilot-inventory-layout-'));
 try{
  for(const scenario of [{width:1280,height:720,dark:false},{width:820,height:720,dark:true},{width:390,height:844,dark:false},{width:390,height:844,dark:true}]){
   const file=path.join(root,'fixture.html');
   const script=`const area=document.querySelector('.inventory-scroll'),action=document.querySelector('td.inventory-sticky-action'),header=document.querySelector('th'),cards=document.querySelector('.inventory-cards');
    const mobile=getComputedStyle(area).display==='none';let initial=true,after=true,stickyHeader=true,opaque=true;
    if(!mobile){const a=area.getBoundingClientRect(),r=action.getBoundingClientRect();initial=r.right<=a.right+2&&r.left>=a.left;
      area.scrollLeft=area.scrollWidth;area.scrollTop=130;const b=action.getBoundingClientRect(),h=header.getBoundingClientRect();after=b.right<=a.right+2&&b.left>=a.left;stickyHeader=Math.abs(h.top-a.top)<=2;opaque=getComputedStyle(action).backgroundColor!=='rgba(0, 0, 0, 0)';}
    const result={viewport:innerWidth,dark:document.documentElement.classList.contains('dark'),mobile,noPageOverflow:document.documentElement.scrollWidth<=innerWidth,initial,after,stickyHeader,opaque,cardsVisible:mobile?getComputedStyle(cards).display!=='none':true,editVisible:mobile?Array.from(cards.querySelectorAll('.inventory-edit')).every(button=>{const r=button.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth}):true};
    const output=document.createElement('output');output.id='layout-result';output.textContent=JSON.stringify(result);document.body.append(output);`;
   fs.writeFileSync(file,'<!doctype html><html class="'+(scenario.dark?'dark':'')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+fs.readFileSync(path.join('dist/assets',css),'utf8')+'\n.fixture{box-sizing:border-box;max-width:100%;min-width:0;padding:16px}</style></head><body><main class="fixture">'+markup+'</main><script>'+script+'</script></body></html>');
   let output;try{output=execFileSync(chrome,['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--hide-scrollbars','--force-device-scale-factor=1','--user-data-dir='+path.join(root,'profile-'+scenario.width+'-'+scenario.dark),'--window-size='+scenario.width+','+scenario.height,'--virtual-time-budget=1200','--dump-dom','file:///'+file.replaceAll('\\','/')],{encoding:'utf8',timeout:25000,maxBuffer:4000000,windowsHide:true,stdio:['ignore','pipe','pipe']});}catch{console.log('BLOCKED: isolated headless Chrome could not start its GPU/renderer in this execution environment. No layout PASS claimed.');process.exitCode=2;break;}
   const match=output.match(/<output id="layout-result">([^<]+)<\/output>/);assert.ok(match,'Chrome did not produce layout metrics');
   const metrics=JSON.parse(match[1]);for(const key of ['noPageOverflow','initial','after','stickyHeader','opaque','cardsVisible','editVisible'])assert.equal(metrics[key],true,key+': '+JSON.stringify(metrics));
   assert.equal(metrics.mobile,scenario.width<768);console.log('PASS layout '+JSON.stringify(metrics));
  }
 }finally{
  const target=path.resolve(root),allowed=path.resolve(os.tmpdir())+path.sep+'stockpilot-inventory-layout-';
  if(!target.startsWith(allowed))throw Error('Refusing cleanup outside task temporary root');
  try{fs.rmSync(target,{recursive:true,force:true})}catch{console.log('Temporary Chrome files remain locked; no further cleanup attempted.')}
 }
}
