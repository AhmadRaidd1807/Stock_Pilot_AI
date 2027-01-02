/** Registration-only helpers. No endpoint, key material, token or raw error is logged. */
export type PushStage = 'support' | 'permission' | 'config' | 'vapid' | 'service-worker' | 'subscription' | 'recovery' | 'backend-registration' | 'preferences' | 'binding' | 'network';
export class PushRegistrationError extends Error {
  constructor(public stage: PushStage, public code: string, message: string, public recoverable = false) {
    super(message + ' [' + code + ']');
    this.name = 'PushRegistrationError';
  }
}
export function applicationKey(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{87}=?$/.test(value.trim())) {
    throw new PushRegistrationError('vapid','VAPID_FORMAT','Public key notifikasi dari server bukan Base64URL P-256 yang valid. Hubungi pengelola; jangan membuat key baru.');
  }
  let raw: string;
  try { raw = atob(value.trim().replace(/=$/,'').replace(/-/g,'+').replace(/_/g,'/') + '='); }
  catch { throw new PushRegistrationError('vapid','VAPID_FORMAT','Public key notifikasi tidak dapat dibaca.'); }
  const key = Uint8Array.from(raw, x => x.charCodeAt(0));
  if (key.length !== 65 || key[0] !== 4) {
    throw new PushRegistrationError('vapid','VAPID_POINT','Public key notifikasi harus 65 byte dengan prefix P-256 uncompressed. Hubungi pengelola.');
  }
  return key;
}
export type SubscriptionState = 'none' | 'valid' | 'expired' | 'key-mismatch' | 'key-unknown' | 'invalid';
export function subscriptionState(sub: PushSubscription | null, key: Uint8Array, now = Date.now()): SubscriptionState {
  if (!sub) return 'none';
  if (sub.expirationTime !== null && sub.expirationTime !== undefined && sub.expirationTime <= now) return 'expired';
  const data = sub.toJSON();
  if (!sub.endpoint || !data.keys?.p256dh || !data.keys?.auth) return 'invalid';
  const existing = sub.options.applicationServerKey;
  if (!existing) return 'key-unknown';
  const bytes = new Uint8Array(existing);
  return bytes.length === key.length && bytes.every((byte,index) => byte === key[index]) ? 'valid' : 'key-mismatch';
}
export function subscriptionFailure(error: unknown, online: boolean): PushRegistrationError {
  if (error instanceof PushRegistrationError) return error;
  if (!online) return new PushRegistrationError('network','NETWORK_OFFLINE','Perangkat terdeteksi offline. Sambungkan internet lalu coba lagi; subscription yang ada dipertahankan.');
  const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
  // Inspect the native text only for classification; never retain or display it.
  const text = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : '';
  if (/push service error/i.test(text)) return new PushRegistrationError('subscription','PUSH_SERVICE_ERROR',
    'Chrome gagal mendaftar ke layanan push sebelum perangkat tersimpan di StockPilot. Coba lagi, lalu bandingkan Wi-Fi/data seluler. Jika tetap gagal, jalankan diagnostik di bawah. Penyebab layanan push belum dapat dipastikan dari pesan ini.');
  if (name === 'NotAllowedError') return new PushRegistrationError('permission','PUSH_NOT_ALLOWED','Browser menolak izin push. Periksa izin situs dan notifikasi aplikasi browser.');
  if (name === 'InvalidAccessError') return new PushRegistrationError('vapid','PUSH_KEY_REJECTED','Browser menolak parameter public key push. Jalankan diagnostik; jangan mengganti VAPID key yang sudah dipakai Windows tanpa verifikasi.');
  if (name === 'TypeError') return new PushRegistrationError('subscription','PUSH_PARAMETERS_REJECTED','Browser menolak parameter pendaftaran atau data subscription. Jalankan diagnostik untuk memeriksa public key dan Service Worker.');
  if (name === 'InvalidStateError') return new PushRegistrationError('subscription','PUSH_INVALID_STATE','Status subscription atau Service Worker tidak cocok. Jalankan diagnostik sebelum memilih pemulihan.');
  if (name === 'AbortError') return new PushRegistrationError('subscription','PUSH_ABORTED','Pendaftaran dihentikan oleh layanan push browser. Coba lagi tanpa menghapus data situs.');
  return new PushRegistrationError('subscription','PUSH_SUBSCRIBE_FAILED','Pendaftaran pada layanan push browser gagal. Jalankan diagnostik untuk membedakannya dari kegagalan backend.');
}
export function waitForActiveWorker(registration: ServiceWorkerRegistration, timeoutMs = 12000): Promise<ServiceWorkerRegistration> {
  return new Promise((resolve,reject) => {
    const watched = new Set<ServiceWorker>();
    const finish = (error?: PushRegistrationError) => {
      clearTimeout(timer);
      registration.removeEventListener('updatefound',check);
      watched.forEach(worker => worker.removeEventListener('statechange',check));
      if (error) reject(error); else resolve(registration);
    };
    const check = () => {
      if (registration.active?.state === 'activated') { finish(); return; }
      for (const worker of [registration.active,registration.installing,registration.waiting]) {
        if (worker && !watched.has(worker)) { watched.add(worker); worker.addEventListener('statechange',check); }
      }
      if (watched.size && [...watched].every(worker => worker.state === 'redundant')) {
        finish(new PushRegistrationError('service-worker','SW_REDUNDANT','Service Worker gagal diaktifkan. Muat ulang halaman lalu jalankan diagnostik.'));
      }
    };
    const timer = setTimeout(() => finish(new PushRegistrationError('service-worker','SW_ACTIVATION_TIMEOUT',
      'Service Worker belum aktif setelah 12 detik. Periksa koneksi dan respons sw.js melalui diagnostik, lalu muat ulang.')),timeoutMs);
    registration.addEventListener('updatefound',check);
    check();
  });
}
export function expectedWorker(registration: ServiceWorkerRegistration, origin: string): boolean {
  try {
    const script = new URL(registration.active?.scriptURL || '');
    return registration.scope === origin+'/' && script.origin === origin && script.pathname === '/sw.js';
  } catch { return false; }
}
export type DiagnosticEvent = { stage: PushStage; status: 'ok'|'error'|'info'; code: string; elapsedMs: number };
let diagnosticMode = false;
let events: DiagnosticEvent[] = [];
let start = 0;
export function setPushDiagnosticMode(enabled: boolean) { diagnosticMode = enabled; events = []; start = Date.now(); }
export function recordPushDiagnostic(stage: PushStage,status: DiagnosticEvent['status'],code: string) {
  if (diagnosticMode) events = [...events.slice(-49),{stage,status,code,elapsedMs:Date.now()-start}];
}
export function getPushDiagnostics() { return { version:2, enabled:diagnosticMode, events:events.map(event => ({...event})) }; }
