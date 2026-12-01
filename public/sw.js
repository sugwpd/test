/* Offline Photo Quiz service worker.
 * - Precache app shell + the local question bank on install.
 * - Cache-first for PP-OCRv5 model/dictionary and ONNX Runtime WASM requests.
 * - Stale-while-revalidate for the question bank after install.
 * - Network-first navigation with an offline shell fallback.
 */
const VERSION = '1.1.0';
const SHELL_CACHE = `offline-quiz-shell-${VERSION}`;
const MODEL_CACHE = `offline-quiz-models-${VERSION}`;
const IMAGE_CACHE = `offline-quiz-images-${VERSION}`;

const scopeUrl = (path) => new URL(path, self.registration.scope).href;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/app.js',
  './assets/app.css',
  './data/questions.json',
  './data/questions.meta.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './icons/apple-touch-icon.png',
].map(scopeUrl);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('offline-quiz-') && key !== SHELL_CACHE && key !== MODEL_CACHE && key !== IMAGE_CACHE)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

function isModelRequest(url) {
  return url.pathname.includes('/models/pp-ocrv5/') || url.pathname.includes('/ort/');
}

function isNavigation(request) {
  return request.mode === 'navigate';
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(scopeUrl('./index.html'), response.clone());
    return response;
  } catch {
    return (await cache.match(request, { ignoreVary: true, ignoreSearch: true }))
      || (await cache.match(scopeUrl('./index.html'), { ignoreVary: true }))
      || Response.error();
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
  return response;
}

async function networkFirstStatic(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request, { ignoreVary: true })) || Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, { ignoreVary: true });
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  return cached || (await network) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isNavigation(request)) {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (isModelRequest(url)) {
    event.respondWith(cacheFirst(request, MODEL_CACHE));
    return;
  }

  if (url.pathname.includes('/images/questions/')) {
    event.respondWith(cacheFirst(request, IMAGE_CACHE));
    return;
  }

  if (url.pathname.endsWith('/data/questions.json')) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  if (url.pathname.includes('/assets/')) {
    event.respondWith(networkFirstStatic(request, SHELL_CACHE));
    return;
  }

  if (url.pathname.endsWith('.webmanifest') || url.pathname.includes('/icons/')) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
  }
});
