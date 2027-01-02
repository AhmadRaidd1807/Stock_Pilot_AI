import { supabase } from './supabase';
import { accountRequest, AccountRequestError } from './accounts';
import { applicationKey, expectedWorker, PushRegistrationError, PushStage, recordPushDiagnostic, subscriptionFailure, subscriptionState, waitForActiveWorker } from './pushSubscription';
export { getPushDiagnostics, setPushDiagnosticMode, PushRegistrationError } from './pushSubscription';
export type PushConfig = { enabled: boolean; public_key: string | null };
export type PushDevice = { id: string; device_name: string; browser: string; platform: string; last_seen_at: string };
export type PushPreferences = Record<'push_enabled'|'stock_alerts'|'expiry_alerts'|'anomaly_alerts'|'purchase_order_alerts'|'report_alerts'|'failure_alerts', boolean>;
const BINDING = 'stockpilot-push-binding';
type Binding = { user: string; device: string };
let registrationFlight: Promise<ServiceWorkerRegistration> | null = null;
let fallbackQueue: Promise<unknown> = Promise.resolve();
let lifecycle = 0;
export const supportedPush = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const pushPermission = () => supportedPush() ? Notification.permission : 'unsupported';
export function binding(): Binding | null {
  try {
    const value = JSON.parse(localStorage.getItem(BINDING) || 'null');
    return value && typeof value.user === 'string' && typeof value.device === 'string' ? value : null;
  } catch { return null; }
}
function failure(stage: PushStage, error: unknown): PushRegistrationError {
  if (error instanceof PushRegistrationError) return error;
  if (stage === 'subscription') return subscriptionFailure(error, navigator.onLine !== false);
  if (navigator.onLine === false) return new PushRegistrationError('network','NETWORK_OFFLINE','Perangkat terdeteksi offline saat tahap '+stage+'. Sambungkan internet lalu coba lagi.');
  if (error instanceof AccountRequestError && error.reason === 'network') return new PushRegistrationError('network','BACKEND_NETWORK_ERROR',
    'Browser tidak dapat menghubungi backend pada tahap '+stage+'. Periksa koneksi dan konfigurasi akses API. Ini terpisah dari pendaftaran layanan push browser.');
  if (error instanceof AccountRequestError && error.reason === 'timeout') return new PushRegistrationError(stage,'BACKEND_TIMEOUT',
    'Backend belum menjawab tahap '+stage+'. Perangkat mungkin sudah tersimpan; coba Hubungkan lagi tanpa menghapus subscription.');
  const status = error instanceof AccountRequestError ? error.status : 0;
  if (status === 401 || status === 403) return new PushRegistrationError(stage,'PUSH_SESSION_REJECTED','Sesi atau hak akses ditolak. Masuk kembali sebelum menghubungkan perangkat.');
  if (stage === 'backend-registration' && status === 409) return new PushRegistrationError(stage,'SUBSCRIPTION_OWNERSHIP_CONFLICT',
    'Layanan push browser tersedia, tetapi backend menolak kepemilikan subscription ini. Keluar dari akun lama atau gunakan pemulihan perangkat dengan konfirmasi.',true);
  if (status) return new PushRegistrationError(stage,'PUSH_HTTP_'+status,
    status === 429 ? 'Terlalu banyak percobaan. Tunggu satu menit lalu coba lagi.' : 'Backend belum menerima tahap '+stage+' (HTTP '+status+'). Subscription browser dipertahankan; coba lagi setelah koneksi atau layanan pulih.');
  if (stage === 'service-worker') return new PushRegistrationError(stage,'SW_REGISTRATION_FAILED','Service Worker tidak dapat didaftarkan. Periksa HTTPS, respons sw.js, dan scope melalui diagnostik.');
  if (stage === 'binding') return new PushRegistrationError(stage,'PUSH_BINDING_FAILED','Perangkat mungkin sudah tersimpan, tetapi sinkronisasi browser belum selesai. Coba Hubungkan lagi; subscription dipertahankan.');
  return new PushRegistrationError(stage,'PUSH_'+stage.toUpperCase().replace(/-/g,'_')+'_FAILED',
    'Tahap '+stage+' belum berhasil. Periksa koneksi dan sesi, lalu coba lagi. Subscription yang ada dipertahankan.');
}
async function step<T>(stage: PushStage, operation: () => Promise<T> | T): Promise<T> {
  try { const result = await operation(); recordPushDiagnostic(stage,'ok','COMPLETED'); return result; }
  catch(error) { const safe = failure(stage,error); recordPushDiagnostic(safe.stage,'error',safe.code); throw safe; }
}
export async function registerPushWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!supportedPush()) return null;
  if (!registrationFlight) {
    registrationFlight = (async () => {
      const registration = await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
      await waitForActiveWorker(registration);
      if (!expectedWorker(registration,window.location.origin)) throw new PushRegistrationError('service-worker','SW_SCOPE_OR_SCRIPT',
        'Service Worker aktif tidak cocok dengan scope dan sw.js StockPilot. Jalankan diagnostik sebelum mengubah data situs.');
      return registration;
    })();
  }
  const flight = registrationFlight;
  try { return await flight; }
  finally { if (registrationFlight === flight) registrationFlight = null; }
}
async function workerBinding(device: string | null, registration: ServiceWorkerRegistration) {
  const active = registration.active;
  if (!active || active.state !== 'activated') throw new PushRegistrationError('binding','SW_NOT_ACTIVE','Service Worker belum aktif untuk menyimpan status perangkat.');
  await new Promise<void>((resolve,reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); reject(new PushRegistrationError('binding','SW_BINDING_TIMEOUT',
      'Service Worker tidak menjawab sinkronisasi perangkat. Muat ulang lalu coba Hubungkan lagi.')); },4000);
    channel.port1.onmessage = event => {
      clearTimeout(timer); channel.port1.close();
      if (event.data?.ok === true) resolve(); else reject(new PushRegistrationError('binding','SW_BINDING_REJECTED','Service Worker menolak sinkronisasi perangkat.'));
    };
    active.postMessage({type:'PUSH_BINDING',device},[channel.port2]);
  });
}
async function serialized<T>(operation: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('stockpilot-push',operation);
  // Safari/older browsers still serialize local operations when Web Locks is unavailable.
  const result = fallbackQueue.then(operation,operation);
  fallbackQueue = result.catch(() => {});
  return result;
}
async function clearLocalBinding(registration?: ServiceWorkerRegistration) {
  try { localStorage.removeItem(BINDING); } catch { /* worker cleanup still attempted */ }
  if (registration?.active?.state === 'activated') await workerBinding(null,registration);
}
async function cleanBrowser(notifyServer: boolean) {
  if (!supportedPush()) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  await clearLocalBinding(registration).catch(() => {});
  const sub = await registration?.pushManager.getSubscription();
  if (!sub) return;
  const removal = notifyServer ? accountRequest('/push/unsubscribe', {
    method:'POST',body:JSON.stringify({endpoint:sub.endpoint})
  },2500).catch(() => {}) : Promise.resolve();
  await Promise.allSettled([removal,sub.unsubscribe()]);
}
// Logout / explicit disconnect are the only unconditional removal paths.
export function cleanupPush(notifyServer = true) {
  lifecycle++;
  try { localStorage.removeItem(BINDING); } catch { /* non-blocking logout */ }
  return serialized(() => cleanBrowser(notifyServer));
}
export async function reconcilePush(user: string) {
  if (!supportedPush()) return;
  const epoch = lifecycle;
  await serialized(async () => {
    const owner = binding();
    if (!owner) return;
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (owner.user !== user || Notification.permission !== 'granted') {
      // Account isolation does not require destroying an otherwise valid native subscription.
      await clearLocalBinding(registration); return;
    }
    const sub = await registration?.pushManager.getSubscription();
    if (!sub) { await clearLocalBinding(registration); return; }
    const config = await accountRequest<PushConfig>('/push/config');
    if (!config.enabled) return;
    const state = subscriptionState(sub,applicationKey(config.public_key));
    if (state !== 'valid' && state !== 'key-unknown') { recordPushDiagnostic('subscription','info','SUBSCRIPTION_'+state.toUpperCase().replace(/-/g,'_')); return; }
    const devices = await accountRequest<PushDevice[]>('/push/devices');
    const device = devices.find(item => item.id === owner.device);
    if (!device) { await clearLocalBinding(registration); return; }
    if (epoch !== lifecycle || (await supabase?.auth.getSession())?.data.session?.user.id !== user) return;
    await accountRequest('/push/subscribe',{method:'POST',body:JSON.stringify({
      endpoint:sub.endpoint,keys:sub.toJSON().keys,device_name:device.device_name,browser:device.browser,platform:device.platform
    })});
    if (epoch === lifecycle && registration) await workerBinding(owner.device,registration);
  });
}
function deviceInfo() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Safari / browser';
  const platform = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS/iPadOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : 'Lainnya';
  return {device_name:browser+' '+platform,browser,platform};
}
async function replaceSubscription(registration: ServiceWorkerRegistration,sub: PushSubscription) {
  await clearLocalBinding(registration);
  const removed = await sub.unsubscribe();
  const remaining = await registration.pushManager.getSubscription();
  if (!removed && remaining || remaining?.endpoint === sub.endpoint) throw new PushRegistrationError('recovery','RECOVERY_UNSUBSCRIBE_FAILED',
    'Browser belum berhasil melepas subscription yang bermasalah. Tutup dan buka kembali browser, lalu coba pemulihan lagi.');
  // Best effort cleanup scoped to this caller; never use old account credentials.
  await accountRequest('/push/unsubscribe',{method:'POST',body:JSON.stringify({endpoint:sub.endpoint})},2500)
    .catch(() => recordPushDiagnostic('recovery','info','SERVER_CLEANUP_PENDING'));
}
export async function enablePush(user: string, options: { recover?: boolean } = {}) {
  if (!supportedPush()) throw new PushRegistrationError('support','PUSH_UNSUPPORTED','Browser ini belum mendukung Web Push. Gunakan Notification Center.');
  const epoch = lifecycle;
  // Preserve user activation; never ask for permission when it is already granted.
  const permission = await step('permission',() => Notification.permission === 'granted' ? 'granted' : Notification.requestPermission());
  if (permission !== 'granted') throw new PushRegistrationError('permission','PUSH_PERMISSION_DENIED','Izin belum diberikan. Ubah izin notifikasi melalui pengaturan situs pada browser.');
  return serialized(async () => {
    const assertUser = async () => {
      if (epoch !== lifecycle || (await supabase?.auth.getSession())?.data.session?.user.id !== user) {
        throw new PushRegistrationError('permission','PUSH_SESSION_CHANGED','Sesi berubah. Masuk kembali sebelum mengaktifkan push.');
      }
    };
    await assertUser();
    const [config,registration] = await Promise.all([
      step('config',() => accountRequest<PushConfig>('/push/config')),
      step('service-worker',() => registerPushWorker())
    ]);
    if (!config.enabled || !config.public_key) throw new PushRegistrationError('config','PUSH_DISABLED','Web Push belum diaktifkan oleh pengelola.');
    const key = await step('vapid',() => applicationKey(config.public_key));
    if (!registration) throw new PushRegistrationError('service-worker','SW_UNAVAILABLE','Service Worker belum tersedia.');
    await assertUser();
    if (binding()?.user && binding()?.user !== user) await clearLocalBinding(registration);
    let sub = await step('subscription',() => registration.pushManager.getSubscription());
    const state = await step('subscription',() => subscriptionState(sub,key));
    recordPushDiagnostic('subscription','info','SUBSCRIPTION_'+state.toUpperCase().replace(/-/g,'_'));
    if (sub && ['expired','invalid','key-mismatch'].includes(state)) {
      if (!options.recover) throw new PushRegistrationError('subscription','SUBSCRIPTION_'+state.toUpperCase().replace(/-/g,'_'),
        state === 'key-mismatch' ? 'Subscription browser menggunakan public key yang berbeda. Subscription dipertahankan. Periksa konfigurasi lalu konfirmasikan pemulihan perangkat ini jika diperlukan.' :
          'Subscription browser sudah kedaluwarsa atau tidak lengkap. Gunakan pemulihan perangkat ini dengan konfirmasi.',true);
      await assertUser();
      await step('recovery',() => replaceSubscription(registration,sub!));
      sub = null;
    }
    if (!sub) sub = await step('subscription',() => registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key}));
    await assertUser();
    const save = (subscription: PushSubscription) => step('backend-registration',() => accountRequest<{id:string}>('/push/subscribe',{
      method:'POST',body:JSON.stringify({endpoint:subscription.endpoint,keys:subscription.toJSON().keys,...deviceInfo()})
    }));
    let result: {id:string};
    try { result = await save(sub); }
    catch(error) {
      // Only a freshly confirmed backend ownership conflict can replace a structurally valid subscription.
      if (!options.recover || !(error instanceof PushRegistrationError) || error.code !== 'SUBSCRIPTION_OWNERSHIP_CONFLICT') throw error;
      await assertUser();
      await step('recovery',() => replaceSubscription(registration,sub!));
      await assertUser();
      sub = await step('subscription',() => registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key}));
      await assertUser(); result = await save(sub);
    }
    await assertUser();
    await step('preferences',() => accountRequest('/push/preferences',{method:'PATCH',body:JSON.stringify({push_enabled:true})}));
    await assertUser();
    await step('binding',async () => {
      await workerBinding(result.id,registration);
      if (epoch !== lifecycle) { await clearLocalBinding(registration); throw new PushRegistrationError('binding','PUSH_SESSION_CHANGED','Sesi berubah saat perangkat disimpan.'); }
      localStorage.setItem(BINDING,JSON.stringify({user,device:result.id}));
    });
    return result;
  });
}
export type PushInspection = {
  secure: boolean; online: boolean; permission: string; displayMode: 'standalone'|'browser';
  swStatus?: number; swMimeValid?: boolean; swRedirected?: boolean; swNoCache?: boolean;
  manifestStatus?: number; manifestValid?: boolean; configEnabled?: boolean; vapidBytes?: number; vapidPrefixValid?: boolean;
  workerState?: string; workerMatches?: boolean; workerBuild?: 'registration-v2'|'unknown';
  subscription?: ReturnType<typeof subscriptionState>; codes: string[];
};
export async function inspectPush(): Promise<PushInspection> {
  const report: PushInspection = {secure:window.isSecureContext,online:navigator.onLine !== false,permission:pushPermission(),
    displayMode:window.matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser',codes:[]};
  if (!supportedPush()) { report.codes.push('PUSH_UNSUPPORTED'); return report; }
  const inspectAsset = async (path: string) => fetch(path,{cache:'no-store',credentials:'omit',redirect:'manual',signal:AbortSignal.timeout(6000)});
  await Promise.all([
    (async () => {
      try {
        const response = await inspectAsset('/sw.js');
        report.swStatus = response.status; report.swRedirected = response.type === 'opaqueredirect' || response.redirected || (response.status>=300 && response.status<400);
        report.swMimeValid = /^(application|text)\/(javascript|ecmascript|x-javascript)(;|$)/i.test(response.headers.get('Content-Type') || '');
        report.swNoCache = /no-cache|no-store|max-age=0/i.test(response.headers.get('Cache-Control') || '');
        if (!response.ok || !report.swMimeValid || report.swRedirected) report.codes.push('SW_HTTP_OR_MIME');
      } catch { report.codes.push('SW_HTTP_UNAVAILABLE'); }
    })(),
    (async () => {
      try {
        const response = await inspectAsset('/manifest.webmanifest'); report.manifestStatus = response.status;
        const manifest = await response.json(); report.manifestValid = response.ok && manifest.scope === '/' && manifest.start_url === '/' && manifest.display === 'standalone';
        if (!report.manifestValid) report.codes.push('MANIFEST_INVALID');
      } catch { report.codes.push('MANIFEST_UNAVAILABLE'); }
    })()
  ]);
  try {
    const config = await step('config',() => accountRequest<PushConfig>('/push/config'));
    report.configEnabled = config.enabled;
    if (!config.enabled) { report.codes.push('PUSH_DISABLED'); return report; }
    const key = await step('vapid',() => applicationKey(config.public_key)); report.vapidBytes = key.length; report.vapidPrefixValid = key[0] === 4;
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) { report.codes.push('SW_NOT_REGISTERED'); return report; }
    report.workerState = ['activated','activating','installing','installed','redundant'].includes(registration.active?.state || '') ? registration.active?.state : 'none';
    report.workerMatches = expectedWorker(registration,window.location.origin);
    const subscription = await registration.pushManager.getSubscription(); report.subscription = subscriptionState(subscription,key);
    report.workerBuild = await new Promise<'registration-v2'|'unknown'>(resolve => {
      if (!registration.active) { resolve('unknown'); return; }
      const channel = new MessageChannel();
      const timer = setTimeout(() => { channel.port1.close(); resolve('unknown'); },1000);
      channel.port1.onmessage = event => { clearTimeout(timer); channel.port1.close(); resolve(event.data?.version === 'registration-v2' ? 'registration-v2' : 'unknown'); };
      registration.active.postMessage({type:'PUSH_DIAGNOSTICS'},[channel.port2]);
    });
  } catch(error) { report.codes.push(error instanceof PushRegistrationError ? error.code : 'INSPECTION_UNAVAILABLE'); }
  return report;
}
