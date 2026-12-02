// The build inserts the digest of the complete, public, self-contained reader.
const digest = 'OFFLINE_READER_SHA256';
const cacheName = 'athlete-panel-offline-shell-' + digest;
const readerPath = '/offline-calendar.html';

async function reader() {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(readerPath);
  if (saved) return saved;
  const response = await fetch(readerPath, {
    credentials: 'omit',
    cache: 'reload',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Offline reader unavailable');
  const bytes = await response.clone().arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('') !== digest) {
    throw new Error('Incomplete offline reader');
  }
  await cache.put(readerPath, response.clone());
  return response;
}

self.addEventListener('install', (event) => {
  event.waitUntil(reader().then(() => self.skipWaiting()));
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
      reader().then(
        () => event.ports[0].postMessage(true),
        () => event.ports[0].postMessage(false),
      ),
    );
  }
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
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
