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

// A new version takes over at once rather than after every board tab closes, since it keeps nothing an older one relies on
self.addEventListener("install", () => self.skipWaiting());

// A worker that was just installed takes over the open tabs, so a click works in the tab that turned notifications on
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("notificationclick", (event) => {
  const data = event.notification.data || {};
  event.notification.close();
  const token = event.action && data.act ? data.act[event.action] : null;
  if (token) {
    // A button that didn't go through says so, rather than looking as if it did
    const failed = () => self.registration.showNotification("That didn't go through", { body: "Open the task to answer there.", icon: "/icon-maskable-192.png", badge: "/favicon-32.png", data: { url: data.url, act: {} } });
    event.waitUntil(
      fetch("/api/v1/notify/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) })
        .then((response) => (response.ok ? undefined : failed()))
        .catch(failed)
    );
    return;
  }
  const url = typeof data.url === "string" ? data.url : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((one) => one.url.startsWith(self.location.origin));
      // A tab this worker doesn't control can't be steered, so a new one opens instead
      if (open) return open.navigate(url).then((one) => one && one.focus()).catch(() => self.clients.openWindow(url));
      return self.clients.openWindow(url);
    })
  );
});
