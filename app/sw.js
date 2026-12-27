// Shows a notification when the shop says a refund is on a stub, even with the page closed.
self.addEventListener('push', e => {
  const { id, amount, declined, left, ready, asked, name, nudge } = e.data.json();
  const [title, body, to] = asked
    ? ['A buyer asked for a refund', `${asked} USDC${name ? `, ${name}` : ''}.`, './desk?test#requests']
    : nudge
      ? [
          'A buyer is waiting for a stub',
          `They paid for ${nudge}. Open the stub so you can refund them.`,
          './desk?test',
        ]
      : declined
        ? ['The seller answered', 'They declined your request. See what they said.']
        : ready
          ? ['Your stub is ready', 'If the seller refunds you, the money comes here.']
          : left
            ? [
                `${left} days left to collect`,
                `${amount} USDC is on your stub. After that the seller can take it back.`,
              ]
            : ['A refund is waiting', `${amount} USDC is on your stub. Choose where it goes.`];
  e.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: id ?? to,
      icon: './icon.png',
      data: to ?? './stub?stub=' + id,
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
