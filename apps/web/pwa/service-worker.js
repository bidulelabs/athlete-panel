// The build inserts the digest of the complete, public, self-contained reader.
const digest = 'OFFLINE_READER_SHA256';
const readerPath = '/offline-calendar.html';

const pdfPath = '/workout-pdf-worker.mjs';
const pdfDigest = 'PDF_WORKER_SHA256';

const cacheName = 'athlete-panel-offline-shell-' + digest + pdfDigest;
const prepare = () => Promise.all([reader(), reader(pdfPath, pdfDigest)]);
async function reader(path = readerPath, expected = digest) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(path);
  if (saved) return saved;
  const response = await fetch(path, {
    credentials: 'omit',
    cache: 'reload',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Offline reader unavailable');
  const bytes = await response.clone().arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('') !== expected) {
    throw new Error('Incomplete offline reader');
  }
  await cache.put(path, response.clone());
  return response;
}

self.addEventListener('install', (event) => {
  event.waitUntil(prepare().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('athlete-panel-offline-shell-') && name !== cacheName)
          await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener('message', (event) => {
  if (event.data === 'prepare-offline-calendar' && event.ports[0]) {
    event.waitUntil(
      prepare().then(
        () => event.ports[0].postMessage(true),
        () => event.ports[0].postMessage(false),
      ),
    );
  }
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === 'GET' && url.origin === self.location.origin && url.pathname === pdfPath) {
    event.respondWith(reader(pdfPath, pdfDigest));
    return;
  }
  if (
    request.method !== 'GET' ||
    request.mode !== 'navigate' ||
    url.origin !== self.location.origin
  )
    return;
  if (!['/', '/calendar', '/calendar/', readerPath].includes(url.pathname)) return;
  event.respondWith(
    (async () => {
      if (url.pathname !== readerPath) {
        try {
          const response = await fetch(request, { signal: AbortSignal.timeout(10000) });
          if (response.status < 500) return response;
        } catch {
          /* Offline navigation uses only the public reader. */
        }
      }
      return reader().catch(
        () =>
          new Response(
            'Unavailable offline. Open Athlete Panel while online to prepare your calendar.',
            {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            },
          ),
      );
    })(),
  );
});
