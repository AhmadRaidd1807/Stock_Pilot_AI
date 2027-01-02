/* No API/auth/private data caching. This worker handles push only. */
function bindingStore(mode, operation) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('stockpilot-push', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('settings', mode);
      const result = operation(transaction.objectStore('settings'));
      transaction.oncomplete = () => { db.close(); resolve(result.result); };
      transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  });
}
function safeTarget(value) {
  try {
    const target = new URL(value || '/notifikasi', self.location.origin);
    if (target.origin !== self.location.origin || target.pathname !== '/notifikasi') return '/notifikasi';
    return target.pathname;
  } catch { return '/notifikasi'; }
}
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (!event.source?.url || new URL(event.source.url).origin !== self.location.origin) return;
  if (event.data?.type === 'PUSH_DIAGNOSTICS') {
    // Version only: never expose the stored device binding or subscription information.
    event.ports[0]?.postMessage({version:'registration-v2'});
    return;
  }
  if (event.data?.type !== 'PUSH_BINDING') return;
  event.waitUntil(bindingStore('readwrite', store => store.put(event.data.device || null, 'device'))
    .then(async () => {
      if (!event.data.device) {
        const notifications = await self.registration.getNotifications();
        notifications.forEach(notification => notification.close());
      }
      event.ports[0]?.postMessage({ok:true});
    }));
});
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let data;
    try { data = event.data?.json(); } catch { return; }
    const device = await bindingStore('readonly', store => store.get('device'));
    // Suppress already-in-flight messages for a logged-out or different browser binding.
    if (!device || !data || data.device !== device) return;
    await self.registration.showNotification(String(data.title || 'StockPilot AI').slice(0,100), {
      body: 'Ada pembaruan penting. Buka StockPilot AI untuk melihat detail.',
      icon: '/icons/icon-192.png', badge: '/icons/badge-96.png',
      tag: String(data.tag || 'stockpilot-update').slice(0,120),
      data: {url:safeTarget(data.url)}, renotify: false
    });
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(safeTarget(event.notification.data?.url), self.location.origin).href;
    const windows = await self.clients.matchAll({ type:'window', includeUncontrolled:true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.navigate(url); await client.focus(); return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
self.addEventListener('pushsubscriptionchange', event => {
  // No JWT in the worker. Re-enrol from settings after the next authenticated visit.
  event.waitUntil(bindingStore('readwrite', store => store.put(null,'device')));
});
