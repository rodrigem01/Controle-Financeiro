// Permite instalar o app e abri-lo sem internet.
// Com internet, busca sempre a versão mais nova; sem internet, usa a cópia salva.
const CACHE = 'controle-financeiro-v2';
const FILES = ['./', 'manifest.json', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => /^controle-financeiro-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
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

// ---------------------------------------------------------------------------
// Avisos de contas com o app fechado (Android decide quando checar)
// ---------------------------------------------------------------------------
const DATA_CACHE = 'controle-financeiro-dados';

function localISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function brl(value) {
  return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

async function checkBills() {
  const cache = await caches.open(DATA_CACHE);
  const saved = await cache.match('avisos.json');
  if (!saved) return;
  const data = await saved.json();
  const now = new Date();
  const today = localISO(now);
  if (data.lastNotified === today) return;

  const month = today.slice(0, 7);
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const paid = new Set(data.paid || []);
  const urgent = (data.bills || [])
    .map((bill) => ({ ...bill, daysLeft: Math.min(bill.day, lastDay) - now.getDate() }))
    .filter((bill) => !paid.has(`${bill.id}|${month}`) && bill.daysLeft <= 2)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  if (urgent.length === 0) return;

  const when = (n) => (n < 0 ? 'atrasada' : n === 0 ? 'vence hoje' : n === 1 ? 'vence amanhã' : `vence em ${n} dias`);
  await self.registration.showNotification(urgent.length === 1 ? 'Conta para pagar' : `${urgent.length} contas para pagar`, {
    body: urgent.map((b) => `${b.name}: ${when(b.daysLeft)}${b.amount > 0 ? ` (${brl(b.amount)})` : ''}`).join('\n'),
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: 'contas',
  });
  data.lastNotified = today;
  await cache.put('avisos.json', new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'avisar-contas') event.waitUntil(checkBills());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) =>
      list.length ? list[0].focus() : self.clients.openWindow('./')
    )
  );
});

// ---------------------------------------------------------------------------
// Receber comprovantes pelo menu "Compartilhar" do Android
// ---------------------------------------------------------------------------
const SHARE_CACHE = 'controle-financeiro-compartilhado';

async function receiveShare(request) {
  try {
    const form = await request.formData();
    const file = form.getAll('comprovante').find((item) => typeof item !== 'string' && item.size > 0);
    const text = ['title', 'text', 'url'].map((key) => form.get(key)).filter((v) => typeof v === 'string' && v.trim()).join('\n');
    const cache = await caches.open(SHARE_CACHE);
    await Promise.all([cache.delete('compartilhado'), cache.delete('compartilhado-texto')]);
    if (file) {
      await cache.put('compartilhado', new Response(file, {
        headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Nome': encodeURIComponent(file.name || '') },
      }));
    }
    if (text) await cache.put('compartilhado-texto', new Response(text));
  } catch (err) {
    console.error('Compartilhar', err);
  }
  return Response.redirect(new URL('./?compartilhado=1', self.location).href, 303);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/compartilhar')) {
    event.respondWith(receiveShare(event.request));
  }
});
