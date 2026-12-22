// Service worker de ShirelApp: permite abrirla como app (también sin internet).
// Estrategia "red primero": si hay conexión siempre carga la versión más nueva;
// si no la hay, usa la copia guardada.
const CACHE = 'shirelapp-v6';
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/sim.js',
  'js/renderer.js',
  'js/paints.js',
  'js/color.js',
  'js/tonos.js',
  'vendor/mixbox.js',
  'fonts/nunito.woff2',
  'icon-180.png',
  'icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' }) // revalida siempre: que no se mezclen versiones
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
