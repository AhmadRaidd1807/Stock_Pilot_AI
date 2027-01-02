import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import ts from 'typescript';
function worker() {
  const handlers={}, displayed=[], navigated=[], opened=[];
  let focused=0, closed=0;
  const ctx=vm.createContext({URL,Promise,String,console,fakeDevice:'device-a',self:{location:{origin:'https://stockpilot.test'},
    addEventListener:(kind,fn)=>{handlers[kind]=fn;}, skipWaiting:async()=>{},
    registration:{getNotifications:async()=>[],showNotification:async(title,options)=>displayed.push({title,...options})},
    clients:{claim:async()=>{},matchAll:async()=>[{url:'https://stockpilot.test/',navigate:async url=>navigated.push(url),focus:async()=>{focused++;}}],openWindow:async url=>opened.push(url)}}});
  vm.runInContext(fs.readFileSync('public/sw.js','utf8'),ctx);
  vm.runInContext('bindingStore = async (mode, operation) => operation({ get: () => fakeDevice, put: value => { fakeDevice = value; } });',ctx);
  async function event(kind,data={}) {
    let work=Promise.resolve();
    handlers[kind]({...data,waitUntil:p=>{work=p;}}); await work;
  }
  return {ctx,handlers,displayed,navigated,opened,event,get focused(){return focused;},get closed(){return closed;}};
}
test('push displays generic content only for current device binding',async()=>{
  const w=worker(); await w.event('push',{data:{json:()=>({device:'device-a',title:'Stok Menipis',body:'SECRET financial value',tag:'n1',url:'https://evil.test/'})}});
  assert.equal(w.displayed.length,1); assert.equal(w.displayed[0].tag,'n1');
  assert.ok(!w.displayed[0].body.includes('SECRET')); assert.equal(w.displayed[0].data.url,'/notifikasi');
});
test('logged out or switched accounts cannot display old in-flight push',async()=>{
  const w=worker();
  for(const binding of [null,'device-b']) {
    w.ctx.fakeDevice=binding;
    await w.event('push',{data:{json:()=>({device:'device-a'})}});
  }
  assert.equal(w.displayed.length,0);
});
test('malformed push is ignored',async()=>{
  const w=worker(); await w.event('push',{data:{json:()=>{throw Error('bad');}}}); await w.event('push');
  assert.equal(w.displayed.length,0);
});
test('notification clicks always navigate same-origin notification center',async()=>{
  for(const value of ['https://evil.test/','//evil.test','javascript:alert(1)','/notifikasi?redirect=https://evil.test','/akun','/notifikasi']) {
    const w=worker(); let closed=false;
    await w.event('notificationclick',{notification:{close:()=>{closed=true;},data:{url:value}}});
    assert.equal(w.navigated[0],'https://stockpilot.test/notifikasi'); assert.equal(w.focused,1); assert.ok(closed); assert.equal(w.opened.length,0);
  }
});
test('click opens a window when no existing app window is available',async()=>{
  const w=worker();w.ctx.self.clients.matchAll=async()=>[];
  await w.event('notificationclick',{notification:{close(){},data:{url:'/notifikasi'}}});
  assert.equal(w.opened[0],'https://stockpilot.test/notifikasi');
});
test('cross-origin messages cannot change browser binding',async()=>{
  const w=worker();await w.event('message',{source:{url:'https://evil.test/'},data:{type:'PUSH_BINDING',device:'device-b'}});
  assert.equal(w.ctx.fakeDevice,'device-a');
});
test('logout message clears binding before acknowledgment',async()=>{
  const w=worker(); let acknowledged=false;
  await w.event('message',{source:{url:'https://stockpilot.test/'},data:{type:'PUSH_BINDING',device:null},ports:[{postMessage(){assert.equal(w.ctx.fakeDevice,null);acknowledged=true;}}]});
  assert.ok(acknowledged);
});
test('worker has no fetch cache handler and subscription change clears binding',async()=>{
  const w=worker();assert.equal(w.handlers.fetch,undefined);await w.event('pushsubscriptionchange');assert.equal(w.ctx.fakeDevice,null);
});
function browserModule() {
  let requested=0;
  const ctx=vm.createContext({exports:{},require:name=> name==='./supabase'?{supabase:null}:{accountRequest:async()=>{throw Error('not configured');}},
    window:{isSecureContext:true,Notification:{}},navigator:{serviceWorker:{},locks:undefined},
    Notification:{permission:'default',requestPermission:async()=>{requested++;return 'denied';}},localStorage:{getItem:()=>null},
    setTimeout,clearTimeout,Promise,Uint8Array,atob});
  ctx.window.PushManager={};
  const code=ts.transpileModule(fs.readFileSync('src/lib/webPush.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInContext(code,ctx);
  return {api:ctx.exports,ctx,get requested(){return requested;}};
}
test('browser module does not request permission on import or support check',()=>{
  const b=browserModule();assert.equal(b.requested,0);assert.equal(b.api.pushPermission(),'default');assert.equal(b.requested,0);
});
test('explicit enable requests permission and explains denial',async()=>{
  const b=browserModule();await assert.rejects(b.api.enablePush('user'),/pengaturan situs/);assert.equal(b.requested,1);
});
test('unsupported browsers keep notifications optional',async()=>{
  const b=browserModule();b.ctx.window.isSecureContext=false;
  assert.equal(b.api.pushPermission(),'unsupported');await assert.rejects(b.api.enablePush('user'),/Notification Center/);assert.equal(b.requested,0);
});
