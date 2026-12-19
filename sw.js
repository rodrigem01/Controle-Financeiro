// Permite instalar o app e abri-lo sem internet.
// Com internet, busca sempre a versão mais nova; sem internet, usa a cópia salva.
const CACHE = 'controle-financeiro-v1';
const FILES = ['./', 'manifest.json', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Não interfere nas chamadas ao Gemini
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const isPage = request.mode === 'navigate';
    try {
      const response = await fetch(request.url, { cache: 'no-cache' });
      if (response.ok) await cache.put(isPage ? './' : request, response.clone());
      return response;
    } catch (err) {
      const saved = await cache.match(isPage ? './' : request, { ignoreSearch: true });
      if (saved) return saved;
      throw err;
    }
  })());
});
