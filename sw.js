// Red primero, caché como respaldo: así las actualizaciones llegan al
// recargar y la app sigue abriendo sin cobertura en el monte.
const CACHE = 'montes-en-foto-v2';
const ARCHIVOS = ['./', 'index.html', 'styles.css', 'app.js', 'geo.js', 'exif.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(claves => Promise.all(claves.filter(c => c !== CACHE).map(c => caches.delete(c))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.includes('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then(respuesta => {
        const copia = respuesta.clone();
        caches.open(CACHE).then(c => c.put(e.request, copia));
        return respuesta;
      })
      .catch(() => caches.match(e.request))
  );
});
