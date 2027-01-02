import test from 'node:test';
import assert from 'node:assert/strict';
import { createPushBrowser, FakeWorker, FakeRegistration, KEY_BYTES, PUBLIC_KEY } from './push-harness.mjs';

test('VAPID Base64URL conversion preserves 65 bytes, prefix, padded and unpadded forms',()=>{
  const {helpers}=createPushBrowser();
  for(const key of [PUBLIC_KEY,PUBLIC_KEY+'=','  '+PUBLIC_KEY+'\n'])assert.deepEqual(Array.from(helpers.applicationKey(key)),Array.from(KEY_BYTES));
});
test('VAPID malformed, quoted, internal whitespace, wrong length and prefix fail before subscribe',async()=>{
  for(const key of [null,'not-a-key','"'+PUBLIC_KEY+'"',PUBLIC_KEY.slice(0,20)+' '+PUBLIC_KEY.slice(20),Buffer.alloc(65,1).toString('base64url'),Buffer.alloc(64,4).toString('base64url')]){
    const b=createPushBrowser({key});
    if(key===null)assert.throws(()=>b.helpers.applicationKey(key),e=>e.code==='VAPID_FORMAT');
    else await assert.rejects(b.api.enablePush('user-a'),e=>e.stage==='vapid');
    assert.equal(b.subscribed,0);assert.equal(b.unsubscribed,0);
  }
});
test('active registration is reused without global ready, controller, or notification permission prompt',async()=>{
  const b=createPushBrowser();await b.api.enablePush('user-a');
  assert.equal(b.requested,0);assert.equal(b.subscribed,1);assert.equal(b.registered,1);
  const options=b.calls.find(call=>call.nativeSubscribe).nativeSubscribe;
  assert.equal(options.userVisibleOnly,true);assert.deepEqual(Array.from(options.applicationServerKey),Array.from(KEY_BYTES));
  assert.equal(b.api.binding().user,'user-a');
});
test('simultaneous SW registrations share one in-flight registration',async()=>{
  const b=createPushBrowser();const [a,c]=await Promise.all([b.api.registerPushWorker(),b.api.registerPushWorker()]);
  assert.equal(a,c);assert.equal(b.registered,1);
});
test('activation waits for this registration and removes lifecycle listeners',async()=>{
  const worker=new FakeWorker('installing'),registration=new FakeRegistration(null);
  registration.installing=worker;const b=createPushBrowser({registration});
  const pending=b.helpers.waitForActiveWorker(registration,100);
  registration.active=worker;registration.installing=null;worker.change('activated');
  assert.equal(await pending,registration);
});
test('redundant SW and activation timeout produce distinct errors without subscribing',async()=>{
  const worker=new FakeWorker('installing'),registration=new FakeRegistration(null);registration.installing=worker;
  const b=createPushBrowser({registration});const pending=b.helpers.waitForActiveWorker(registration,100);
  worker.change('redundant');await assert.rejects(pending,e=>e.code==='SW_REDUNDANT');
  await assert.rejects(b.helpers.waitForActiveWorker(new FakeRegistration(null),5),e=>e.code==='SW_ACTIVATION_TIMEOUT');
  assert.equal(b.subscribed,0);
});
test('wrong SW scope or script prevents registration without destroying subscriptions',async()=>{
  for(const kind of ['scope','script']){
    const b=createPushBrowser({existing:true});
    if(kind==='scope')b.registration.scope='https://stockpilot.test/other/';else b.registration.active.scriptURL='https://stockpilot.test/other.js';
    await assert.rejects(b.api.enablePush('user-a'),e=>e.code==='SW_SCOPE_OR_SCRIPT');
    assert.equal(b.subscribed,0);assert.equal(b.unsubscribed,0);
  }
});
test('valid native subscription is preserved when binding is absent or belongs to another account',async()=>{
  for(const owner of [undefined,{user:'user-a',device:'device-a'},{user:'other',device:'other-device'}]){
    const b=createPushBrowser({existing:true,owner});await b.api.enablePush('user-a');
    assert.equal(b.subscribed,0);assert.equal(b.unsubscribed,0);assert.equal(b.api.binding().user,'user-a');
  }
});
test('missing applicationServerKey is not evidence that a subscription is invalid',async()=>{
  const b=createPushBrowser({existing:true,existingExtra:{options:{applicationServerKey:null}}});
  await b.api.enablePush('user-a');assert.equal(b.unsubscribed,0);assert.equal(b.subscribed,0);
});
test('key mismatch and expired/incomplete subscriptions require explicit recovery',async()=>{
  const mismatch=Uint8Array.from(KEY_BYTES);mismatch[10]=9;
  for(const options of [{existingKey:mismatch},{existingExtra:{expirationTime:1}},{existingExtra:{toJSON:()=>({keys:{}})}}]){
    const b=createPushBrowser({existing:true,...options});
    await assert.rejects(b.api.enablePush('user-a'),e=>e.recoverable===true);
    assert.equal(b.unsubscribed,0);assert.equal(b.subscribed,0);
    await b.api.enablePush('user-a',{recover:true});assert.equal(b.unsubscribed,1);assert.equal(b.subscribed,1);
  }
});
test('recovery confirmation rechecks state and preserves a now-valid subscription',async()=>{
  const b=createPushBrowser({existing:true});await b.api.enablePush('user-a',{recover:true});
  assert.equal(b.unsubscribed,0);assert.equal(b.subscribed,0);
});
test('native removal failure does not attempt another subscription',async()=>{
  const b=createPushBrowser({existing:true,existingExtra:{expirationTime:1},unsubscribeFails:true});
  await assert.rejects(b.api.enablePush('user-a',{recover:true}),e=>e.code==='RECOVERY_UNSUBSCRIBE_FAILED');
  assert.equal(b.subscribed,0);
});
test('ownership conflict preserves native subscription until explicit confirmation and fresh backend denial',async()=>{
  let saves=0;const b=createPushBrowser({existing:true,api:(path,data,ApiError)=>{
    if(path==='/push/subscribe' && ++saves<=2)throw new ApiError('SECRET endpoint token',409);
  }});
  await assert.rejects(b.api.enablePush('user-a'),e=>e.code==='SUBSCRIPTION_OWNERSHIP_CONFLICT' && !e.message.includes('SECRET'));
  assert.equal(b.unsubscribed,0);await b.api.enablePush('user-a',{recover:true});
  assert.equal(b.unsubscribed,1);assert.equal(b.subscribed,1);
});
test('native push service failure is distinct from backend registration and never triggers removal',async()=>{
  const b=createPushBrowser({nativeError:Object.assign(new Error('Registration failed - push service error SECRET-ENDPOINT'),{name:'AbortError'})});
  b.api.setPushDiagnosticMode(true);
  await assert.rejects(b.api.enablePush('user-a'),e=>e.stage==='subscription' && e.code==='PUSH_SERVICE_ERROR' && !e.message.includes('SECRET-ENDPOINT'));
  assert.equal(b.calls.filter(c=>c.path==='/push/subscribe').length,0);assert.equal(b.unsubscribed,0);
  assert.ok(!JSON.stringify(b.api.getPushDiagnostics()).includes('SECRET'));
});
test('backend errors and preferences failure retain native subscription for a safe retry',async()=>{
  for(const failingPath of ['/push/subscribe','/push/preferences']){
    let failed=false;const b=createPushBrowser({api:(path,data,ApiError)=>{if(path===failingPath && !failed){failed=true;throw new ApiError('SECRET',503);}}});
    await assert.rejects(b.api.enablePush('user-a'),e=>e.code==='PUSH_HTTP_503');
    assert.equal(b.unsubscribed,0);assert.ok(b.sub);await b.api.enablePush('user-a');
    assert.equal(b.subscribed,1);assert.equal(b.unsubscribed,0);
  }
});
test('fallback serialization prevents duplicate subscribe in browsers without Web Locks',async()=>{
  const b=createPushBrowser();await Promise.all([b.api.enablePush('user-a'),b.api.enablePush('user-a')]);
  assert.equal(b.subscribed,1);
});
test('Windows, Android and iOS share subscription parameters and preserve device metadata',async()=>{
  for(const [userAgent,platform] of [['Chrome/131 Windows','Windows'],['Chrome/131 Android','Android'],['Safari iPhone','iOS/iPadOS']]){
    const b=createPushBrowser({userAgent});await b.api.enablePush('user-a');
    assert.equal(b.calls.find(call=>call.path==='/push/subscribe').data.platform,platform);
    assert.equal(b.calls.find(call=>call.nativeSubscribe).nativeSubscribe.userVisibleOnly,true);
  }
});
test('read-only inspection reports safe flags and no endpoint, keys, token or account identifiers',async()=>{
  const b=createPushBrowser({existing:true});b.api.setPushDiagnosticMode(true);
  const report=await b.api.inspectPush();assert.equal(report.vapidBytes,65);assert.equal(report.vapidPrefixValid,true);
  assert.equal(report.workerBuild,'registration-v2');assert.equal(report.subscription,'valid');
  assert.equal(b.subscribed,0);assert.equal(b.unsubscribed,0);
  const output=JSON.stringify({report,trace:b.api.getPushDiagnostics()});
  for(const secret of ['SECRET','user-a','device-a',PUBLIC_KEY])assert.ok(!output.includes(secret));
});
test('asset diagnostics distinguish HTML fallback, redirects and bad manifest',async()=>{
  const b=createPushBrowser({fetch:async path=>({status:200,ok:true,type:path==='/sw.js'?'opaqueredirect':'basic',redirected:false,
    headers:{get:()=> 'text/html'},json:async()=>({})})});
  const report=await b.api.inspectPush();assert.ok(report.codes.includes('SW_HTTP_OR_MIME'));assert.ok(report.codes.includes('MANIFEST_INVALID'));
});
test('reconcile never destroys valid subscription on account switch or remote device removal',async()=>{
  for(const options of [{owner:{user:'other',device:'other-device'}},{owner:{user:'user-a',device:'device-a'},devices:[]}]){
    const b=createPushBrowser({existing:true,...options});await b.api.reconcilePush('user-a');
    assert.equal(b.unsubscribed,0);assert.equal(b.api.binding(),null);
  }
});
test('logout cleanup remains scoped and removes this browser subscription',async()=>{
  const b=createPushBrowser({existing:true,owner:{user:'user-a',device:'device-a'}});await b.api.cleanupPush();
  assert.equal(b.unsubscribed,1);assert.equal(b.api.binding(),null);
  assert.equal(b.calls.filter(call=>call.path==='/push/unsubscribe').length,1);
});
test('logout during registration invalidates late registration before local binding is saved',async()=>{
  let unblock;const gate=new Promise(resolve=>{unblock=resolve;});let started;
  const reached=new Promise(resolve=>{started=resolve;});
  const b=createPushBrowser({api:async path=>{if(path==='/push/subscribe'){started();await gate;}}});
  const enabling=b.api.enablePush('user-a');await reached;
  const cleanup=b.api.cleanupPush();unblock();
  await assert.rejects(enabling,e=>e.code==='PUSH_SESSION_CHANGED');await cleanup;
  assert.equal(b.api.binding(),null);
});

test('offline, native denial, invalid parameters and backend network failure have distinct codes',async()=>{
  const b=createPushBrowser();
  for(const [name,online,code] of [['AbortError',false,'NETWORK_OFFLINE'],['NotAllowedError',true,'PUSH_NOT_ALLOWED'],['InvalidAccessError',true,'PUSH_KEY_REJECTED'],['InvalidStateError',true,'PUSH_INVALID_STATE']]){
    assert.equal(b.helpers.subscriptionFailure({name,message:'SECRET'},online).code,code);
  }
  for(const [reason,expected] of [['network','BACKEND_NETWORK_ERROR'],['timeout','BACKEND_TIMEOUT']]){
    const c=createPushBrowser({existing:true,api:(path,data,ApiError)=>{if(path==='/push/subscribe')throw new ApiError('SECRET',0,reason);}});
    await assert.rejects(c.api.enablePush('user-a'),e=>e.code===expected && !e.message.includes('SECRET'));
    assert.equal(c.unsubscribed,0);
  }
});
