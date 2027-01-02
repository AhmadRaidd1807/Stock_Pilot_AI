import vm from 'node:vm';
import fs from 'node:fs';
import ts from 'typescript';
import { MessageChannel } from 'node:worker_threads';
export const KEY_BYTES = Uint8Array.from({length:65},(_,index)=>index===0?4:17);
export const PUBLIC_KEY = Buffer.from(KEY_BYTES).toString('base64url');
export class FakeWorker extends EventTarget {
  constructor(state='activated') { super(); this.state=state;this.scriptURL='https://stockpilot.test/sw.js'; }
  change(state) { this.state=state;this.dispatchEvent(new Event('statechange')); }
  postMessage(data,ports) {
    ports[0].postMessage(data.type==='PUSH_DIAGNOSTICS'?{version:'registration-v2'}:{ok:true}); ports[0].close();
  }
}
export class FakeRegistration extends EventTarget {
  constructor(worker=new FakeWorker()) { super();this.active=worker;this.installing=null;this.waiting=null;this.scope='https://stockpilot.test/'; }
}
export function createPushBrowser(options={}) {
  let requested=0,subscribed=0,unsubscribed=0,registered=0,sessionUser='user-a';
  let permission=options.permission ?? 'granted';
  let current=null;
  const storage=new Map();
  const calls=[];
  const registration=options.registration ?? new FakeRegistration();
  const makeSub=(key=KEY_BYTES,extra={})=>({
    endpoint:'https://fcm.googleapis.com/SECRET-ENDPOINT',expirationTime:null,
    options:{applicationServerKey:new Uint8Array(key).buffer},
    toJSON:()=>({keys:{p256dh:'SECRET-P256DH',auth:'SECRET-AUTH'}}),
    unsubscribe:async()=>{unsubscribed++;if(options.unsubscribeFails)return false;current=null;return true;},...extra
  });
  if(options.existing)current=makeSub(options.existingKey ?? KEY_BYTES,options.existingExtra ?? {});
  if(options.owner)storage.set('stockpilot-push-binding',JSON.stringify(options.owner));
  registration.pushManager={getSubscription:async()=>current,subscribe:async config=>{
    subscribed++;calls.push({nativeSubscribe:config});
    if(options.nativeError)throw options.nativeError;
    current=makeSub(config.applicationServerKey);return current;
  }};
  class AccountRequestError extends Error { constructor(message,status,reason="http"){super(message);this.status=status;this.reason=reason;} }
  const accountRequest=async(path,request={})=>{
    const data=request.body?JSON.parse(request.body):null;calls.push({path,data});
    if(options.api) { const override=await options.api(path,data,AccountRequestError);if(override!==undefined)return override; }
    if(path==='/push/config')return {enabled:true,public_key:options.key ?? PUBLIC_KEY};
    if(path==='/push/devices')return options.devices ?? [{id:'device-a',browser:'Chrome',platform:'Android',device_name:'Chrome Android'}];
    if(path==='/push/subscribe')return {id:'device-a'};
    return {};
  };
  const ctx=vm.createContext({URL,Promise,Error,Uint8Array,ArrayBuffer,Date,Set,atob,setTimeout,clearTimeout,MessageChannel,
    window:{isSecureContext:true,Notification:{},PushManager:{},location:{origin:'https://stockpilot.test'},matchMedia:()=>({matches:false})},
    navigator:{onLine:true,userAgent:options.userAgent ?? 'Chrome/131.0.0 Android',serviceWorker:{
      register:async()=>{registered++;return registration;},getRegistration:async()=>registration,
      get ready(){throw Error('Global ready must not be used');}
    }},Notification:{get permission(){return permission;},requestPermission:async()=>{requested++;permission=options.permissionResult ?? 'granted';return permission;}},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    fetch:options.fetch ?? (async path=>({status:200,ok:true,type:'basic',redirected:false,headers:{get:name=>name==='Content-Type'?'application/javascript':'no-cache'},json:async()=>({scope:'/',start_url:'/',display:'standalone'})})),AbortSignal});
  const modules={};
  const load=(path,name)=>{
    const result={};
    const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const wrapper=vm.runInContext('(function(exports,require){'+code+'\n})',ctx);
    wrapper(result,moduleName=>{
      if(moduleName==='./supabase')return {supabase:{auth:{getSession:async()=>({data:{session:{user:{id:sessionUser}}}})}}};
      if(moduleName==='./accounts')return {accountRequest,AccountRequestError};
      if(modules[moduleName])return modules[moduleName];
      throw Error('Unexpected dependency: '+moduleName);
    });
    modules[name]=result;return result;
  };
  const helpers=load('src/lib/pushSubscription.ts','./pushSubscription');
  const api=load('src/lib/webPush.ts','./webPush');
  return {api,helpers,ctx,registration,calls,makeSub,storage,
    get requested(){return requested;},get subscribed(){return subscribed;},get unsubscribed(){return unsubscribed;},get registered(){return registered;},
    get sub(){return current;},set sub(value){current=value;},set user(value){sessionUser=value;}
  };
}
