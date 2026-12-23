const CACHE = "klokke-v26";
const SHELL = ["./", "./style.css", "./app.js", "./pdf.js", "./font.woff2", "./icon-192.png?v=2", "./manifest.webmanifest"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request).then((r) => r || caches.match("./"))));
});
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || "Skoleklokken", { body: d.body || "", tag: d.tag, renotify: !!d.tag, icon: "icon-192.png?v=2", badge: "badge-96.png?v=2", lang: "da", vibrate: [120, 60, 120, 60, 240], actions: Array.isArray(d.actions) ? d.actions.slice(0, 2) : [], data: { url: d.url || "./" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let to = e.notification.data?.url || "./";
  if (e.action === "skriv") to = to.replace("#job=", "#skriv=");
  const url = new URL(to, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (l) => {
    if (!l.length) return self.clients.openWindow(url);
    l[0].postMessage({ open: new URL(url).hash });
    return l[0].focus();
  }));
});
