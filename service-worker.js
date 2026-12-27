self.addEventListener('install', event => { self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (_) {}
  const title = payload.title || 'Nova ordem de serviço';
  const options = {
    body: payload.body || 'Uma nova O.S. aguarda a manutenção.',
    icon: '/erimax-pwa.svg',
    badge: '/erimax-pwa.svg',
    tag: payload.tag || ('erimax-os-' + (payload.os_id || Date.now())),
    renotify: false,
    requireInteraction: true,
    silent: false,
    vibrate: [500, 250, 500, 250, 500],
    actions: [
      { action: 'silenciar', title: 'Silenciar' },
      { action: 'assumir', title: 'Assumir O.S.' }
    ],
    data: { url: payload.url || (payload.os_id ? '/?os=' + payload.os_id : '/index.html'), os_id: payload.os_id || null, tag: payload.tag || ('erimax-os-' + (payload.os_id || '')) }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  const action = event.action || 'abrir';
  const baseTarget = new URL(data.url || (data.os_id ? '/?os=' + data.os_id : '/index.html'), self.location.origin);
  if (action === 'silenciar' && data.os_id) {
    baseTarget.searchParams.set('os', data.os_id);
    baseTarget.searchParams.set('action', 'silenciar');
  }
  const target = baseTarget.href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        client.postMessage({ type: action === 'silenciar' ? 'ERIMAX_SILENCE_ALERT' : 'ERIMAX_OPEN_OS', os_id: data.os_id, action });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
