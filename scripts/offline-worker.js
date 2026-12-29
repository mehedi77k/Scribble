const prefix = "scribble-shell-";
const name = prefix + version;
self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(name);
  for (let i = 0; i < files.length; i += 8) {
    await cache.addAll(files.slice(i, i + 8).map(path => new Request(path, { cache: "reload" })));
  }
})()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && key !== name) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const path = url.pathname === "/" ? "/index.html" : decodeURI(url.pathname);
  if (url.origin !== location.origin || event.request.method !== "GET") return;
  if (/^\/vendor\/fonts\/mathjax-newcm-font\/svg\/dynamic\/[\w-]+\.js$/.test(path)) {
    event.respondWith((async () => {
      const cache = await caches.open(name);
      const cached = await cache.match(path);
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response.ok) await cache.put(path, response.clone()).catch(() => {});
      return response;
    })());
    return;
  }
  if (!files.includes(path)) return;
  event.respondWith(caches.open(name).then(async cache => (await cache.match(path)) || fetch(event.request)));
});
