import { supabase } from "./supabase";
import { accountRequest } from './accounts';
export type PushConfig = { enabled: boolean; public_key: string | null };
export type PushDevice = { id: string; device_name: string; browser: string; platform: string; last_seen_at: string };
export type PushPreferences = Record<'push_enabled'|'stock_alerts'|'expiry_alerts'|'anomaly_alerts'|'purchase_order_alerts'|'report_alerts'|'failure_alerts', boolean>;
const BINDING = 'stockpilot-push-binding';
type Binding = { user: string; device: string };
export const supportedPush = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const pushPermission = () => supportedPush() ? Notification.permission : 'unsupported';
export function binding(): Binding | null {
  try { return JSON.parse(localStorage.getItem(BINDING) || 'null'); } catch { return null; }
}
export async function registerPushWorker() {
  if (!supportedPush()) return null;
  return navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
}
async function workerBinding(device: string | null) {
  const registration = await registerPushWorker();
  if (!registration) return;
  const ready = await navigator.serviceWorker.ready;
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); reject(new Error('Service Worker belum siap.')); }, 4000);
    channel.port1.onmessage = () => { clearTimeout(timer); channel.port1.close(); resolve(); };
    ready.active?.postMessage({ type: 'PUSH_BINDING', device }, [channel.port2]);
  });
}
async function serialized<T>(operation: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request('stockpilot-push', operation);
  return operation();
}
async function cleanBrowser(notifyServer: boolean) {
  if (!supportedPush()) return;
  // Disable local display before any network operation or session change.
  await workerBinding(null).catch(() => {});
  try { localStorage.removeItem(BINDING); } catch { /* worker binding is already cleared */ }
  const registration = await navigator.serviceWorker.getRegistration('/');
  const sub = await registration?.pushManager.getSubscription();
  if (!sub) return;
  const removal = notifyServer ? accountRequest('/push/unsubscribe', {
    method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint })
  }, 2500).catch(() => {}) : Promise.resolve();
  await Promise.allSettled([removal, sub.unsubscribe()]);
}
export const cleanupPush = (notifyServer = true) => serialized(() => cleanBrowser(notifyServer));
export async function reconcilePush(user: string) {
  if (!supportedPush()) return;
  await serialized(async () => {
    const owner = binding();
    if (owner && owner.user !== user) await cleanBrowser(false);
    else if (owner && Notification.permission !== 'granted') await cleanBrowser(true);
    else if (owner) {
      const sub = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
      if (!sub) { await workerBinding(null); localStorage.removeItem(BINDING); }
      else {
        const config = await accountRequest<PushConfig>('/push/config');
        if (!config.enabled) return;
        const devices = await accountRequest<PushDevice[]>('/push/devices');
        const device = devices.find(item => item.id === owner.device);
        if (!device) { await cleanBrowser(false); return; }
        // Refresh only an already active device; remote deletion must not silently re-enrol it.
        await accountRequest('/push/subscribe', { method:'POST', body:JSON.stringify({
          endpoint:sub.endpoint, keys:sub.toJSON().keys, device_name:device.device_name,
          browser:device.browser, platform:device.platform
        }) });
        await workerBinding(owner.device);
      }
    }
  });
}
function applicationKey(value: string) {
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4-value.length%4)%4));
  return Uint8Array.from(raw, x => x.charCodeAt(0));
}
export async function enablePush(user: string) {
  if (!supportedPush()) throw new Error('Browser ini belum mendukung Web Push. Gunakan Notification Center.');
  // Called only by a user click, before awaits so mobile browsers retain user activation.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Izin belum diberikan. Ubah izin notifikasi melalui pengaturan situs pada browser.');
  return serialized(async () => {
    const assertUser = async () => { if ((await supabase?.auth.getSession())?.data.session?.user.id !== user) throw new Error('Sesi berubah. Masuk kembali sebelum mengaktifkan push.'); };
    await assertUser();
    const config = await accountRequest<PushConfig>('/push/config');
    if (!config.enabled || !config.public_key) throw new Error('Web Push belum diaktifkan oleh pengelola.');
    await registerPushWorker();
    const registration = await navigator.serviceWorker.ready;
    const owner = binding();
    let sub = await registration.pushManager.getSubscription();
    if (sub && (!owner || owner.user !== user)) {
      await cleanBrowser(true);
      sub = null;
    }
    const key = applicationKey(config.public_key);
    if (sub && sub.options.applicationServerKey &&
        Array.from(new Uint8Array(sub.options.applicationServerKey)).join() !== Array.from(key).join()) {
      await cleanBrowser(true); sub = null;
    }
    sub ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : /Firefox\//.test(navigator.userAgent) ? 'Firefox' : /Chrome\//.test(navigator.userAgent) ? 'Chrome' : 'Safari / browser';
    const platform = /Android/.test(navigator.userAgent) ? 'Android' : /iPhone|iPad/.test(navigator.userAgent) ? 'iOS/iPadOS' : /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'macOS' : 'Lainnya';
    const result = await accountRequest<{id:string}>('/push/subscribe', { method: 'POST', body: JSON.stringify({
      endpoint: sub.endpoint, keys: sub.toJSON().keys, device_name: browser+' '+platform, browser, platform
    }) });
    await assertUser();
    await accountRequest('/push/preferences', { method: 'PATCH', body: JSON.stringify({push_enabled:true}) });
    await assertUser();
    localStorage.setItem(BINDING, JSON.stringify({user, device:result.id}));
    await workerBinding(result.id);
    return result;
  });
}
