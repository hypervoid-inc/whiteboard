// Whiteboard's service worker: it shows what a board sends while no tab is open, and answers a notification's button with the one-time token that came with it.
self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = {};
  }
  const title = typeof message.title === "string" ? message.title : "Whiteboard";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof message.body === "string" ? message.body : "",
      tag: typeof message.tag === "string" ? message.tag : undefined,
      icon: "/icon-maskable-192.png",
      badge: "/favicon-32.png",
      data: { url: message.url, act: message.act || {} },
      actions: Array.isArray(message.actions) ? message.actions.slice(0, 2) : []
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  const data = event.notification.data || {};
  event.notification.close();
  const token = event.action && data.act ? data.act[event.action] : null;
  if (token) {
    event.waitUntil(fetch("/api/v1/notify/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }).catch(() => undefined));
    return;
  }
  const url = typeof data.url === "string" ? data.url : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((one) => one.url.startsWith(self.location.origin));
      if (open) return open.navigate(url).then((one) => one && one.focus());
      return self.clients.openWindow(url);
    })
  );
});
