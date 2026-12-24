// Offline support. scripts/postbuild.js fills in the two placeholders below,
// so every build gets its own cache.
const BUILD_ID = "c7862e496e77";
const ENTRYPOINTS = ["/static/css/main.f37a8a95.css","/static/js/main.8f1aebb8.js"];

const CACHE_PREFIX = 'hob-tools-';
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_ID}`;
const APP_SHELL = '/index.html';

async function precache() {
  const cache = await caches.open(CACHE_NAME);
  // Skip the HTTP cache: it can still hold the page of the previous build.
  const page = await fetch(APP_SHELL, { cache: 'reload' });
  const html = page.ok ? await page.clone().text() : '';
  if (!ENTRYPOINTS.every((url) => html.includes(url))) {
    // The browser keeps the current service worker and retries on a later visit.
    throw new Error(`${APP_SHELL} does not belong to build ${BUILD_ID}`);
  }
  await cache.addAll(ENTRYPOINTS);
  await cache.put(APP_SHELL, page);
}

// Runs when this worker opens a page, not when it activates: at activation, a page
// that the previous worker just opened offline may still need files from the old cache.
async function deleteOldCaches() {
  const names = await caches.keys();
  // One of these can belong to a newer worker that is about to take over.
  if (self.registration.installing || self.registration.waiting) return;
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

async function openPage(request) {
  try {
    // Revalidate, so a page from the HTTP cache never asks for files that a deploy removed.
    return await fetch(request.url, {
      cache: 'no-cache',
      credentials: 'same-origin',
      redirect: 'manual',
    });
  } catch (err) {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(APP_SHELL)) || Response.error();
  }
}

async function fetchAndCache(event, cache) {
  const response = await fetch(event.request);
  if (response.status === 200) {
    event.waitUntil(cache.put(event.request, response.clone()));
  }
  return response;
}

async function cacheFirst(event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(event.request);
  if (cached) return cached;
  // Look in the cache of the previous build too, and keep what is still in use.
  const previous = await caches.match(event.request);
  if (!previous) return fetchAndCache(event, cache);
  event.waitUntil(cache.put(event.request, previous.clone()));
  return previous;
}

async function networkFirst(event) {
  const cache = await caches.open(CACHE_NAME);
  try {
    return await fetchAndCache(event, cache);
  } catch (err) {
    return (await cache.match(event.request)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Everything not handled here, such as API calls, goes straight to the network.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(openPage(request));
    event.waitUntil(deleteOldCaches());
  } else if (url.pathname.startsWith('/static/')) {
    // The build puts a content hash in every file name under /static/.
    if (!url.pathname.endsWith('.map')) event.respondWith(cacheFirst(event));
  } else if (['manifest', 'image'].includes(request.destination)) {
    event.respondWith(networkFirst(event));
  }
});
