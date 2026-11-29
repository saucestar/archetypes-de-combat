/* Service worker : rend le site installable et utilisable hors ligne.
   - pages : réseau d'abord, copie en cache si pas de connexion ;
   - données (data/*.json) : cache tout de suite, puis mise à jour en arrière-plan ;
   - images, polices, scripts : cache d'abord (ils sont versionnés par ?v=).
   Les appels à Supabase (autre domaine) ne passent jamais par le cache. */
const VERSION = "ac-v1";
const CORE = ["./", "index.html", "config.js", "manifest.webmanifest",
  "assets/js/supabase.min.js", "assets/js/three.min.js", "data/roster.json",
  "assets/icons/apple-touch-icon.png", "assets/icons/icon-192.png", "favicon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function put(req, res) {
  if (res && res.ok && res.type === "basic") {
    const copy = res.clone();
    caches.open(VERSION).then(c => c.put(req, copy));
  }
  return res;
}

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;

  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then(r => put("index.html", r))
      .catch(() => caches.match("index.html")));
    return;
  }
  if (url.pathname.includes("/data/") || url.pathname.endsWith("config.js")) {
    e.respondWith(caches.match(req).then(hit => {
      const net = fetch(req).then(r => put(req, r)).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => put(req, r))));
});

/* La page peut demander de tout télécharger pour jouer hors ligne. */
self.addEventListener("message", e => {
  if (!e.data || e.data.type !== "cache-all") return;
  const urls = e.data.urls || [];
  let done = 0;
  const port = e.ports[0];
  e.waitUntil(caches.open(VERSION).then(async c => {
    for (let i = 0; i < urls.length; i += 6) {
      await Promise.all(urls.slice(i, i + 6).map(u =>
        c.match(u).then(hit => hit || fetch(u).then(r => { if (r.ok) return c.put(u, r); }).catch(() => {}))));
      done = Math.min(urls.length, i + 6);
      if (port) port.postMessage({ done, total: urls.length });
    }
  }));
});
