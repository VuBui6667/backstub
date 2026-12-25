// Shows a notification when the shop says a refund is on a stub, even with the page closed.
self.addEventListener('push', e => {
  const { id, amount } = e.data.json();
  e.waitUntil(
    self.registration.showNotification('A refund is waiting', {
      body: `${amount} USDC is on your stub. Choose where it goes.`,
      tag: id,
      data: './?stub=' + id,
    }),
  );
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data, self.registration.scope).href;
  e.waitUntil(
    self.clients
      .matchAll({ type: 'window' })
      .then(all => all.find(c => c.url === url)?.focus() ?? self.clients.openWindow(url)),
  );
});
