// Offline support. scripts/postbuild.js fills in the three placeholders below,
// so every build gets its own cache.
const BUILD_ID = "0c51642358e9";
const ENTRYPOINTS = ["/static/css/main.ef11e0bf.css","/static/js/main.b13700eb.js"];
const HASHED_FILES = ["/static/css/main.ef11e0bf.css","/static/js/main.b13700eb.js","/static/js/2.a288b20c.chunk.js","/static/js/665.dcbb5634.chunk.js","/static/js/122.1a077234.chunk.js","/static/js/564.909c33a9.chunk.js","/static/js/283.cb68e4e9.chunk.js","/static/js/639.88f1f384.chunk.js","/static/js/477.3419ca59.chunk.js","/static/js/723.1692fa2e.chunk.js","/static/js/563.04673b68.chunk.js","/static/js/282.1a17844b.chunk.js","/static/js/942.34c469f7.chunk.js","/static/js/527.0ca5342c.chunk.js","/static/js/255.ede83d6a.chunk.js","/static/js/31.9d0ce16d.chunk.js","/static/js/117.626e063e.chunk.js","/static/js/329.6e2da920.chunk.js","/static/js/396.7ad81f3a.chunk.js","/static/js/231.158435d2.chunk.js","/static/js/207.2d57dff7.chunk.js","/static/css/254.378e8c4b.chunk.css","/static/js/254.73af1184.chunk.js","/static/js/451.ee0c4cdf.chunk.js","/static/js/158.6117b366.chunk.js","/static/css/103.acbe8071.chunk.css","/static/js/103.d224c7cb.chunk.js","/static/js/286.50a77a11.chunk.js","/static/js/964.301d9b36.chunk.js","/static/js/280.511a3bac.chunk.js","/static/media/qr-scanner-worker.min.11136fec90f750fb962e.js"];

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

// Pages that were opened before keep working offline after a deploy, if their files did not change.
async function keepUnchangedFiles(oldNames) {
  const cache = await caches.open(CACHE_NAME);
  const stored = new Set((await cache.keys()).map((request) => new URL(request.url).pathname));
  const missing = HASHED_FILES.filter((url) => !stored.has(url));
  for (const name of oldNames) {
    const oldCache = await caches.open(name);
    await Promise.all(missing.map(async (url) => {
      const response = await oldCache.match(url);
      if (response) await cache.put(url, response);
    }));
  }
}

// Runs when this worker opens a page, not when it activates: at activation, a page
// that the previous worker just opened offline may still need files from the old cache.
async function deleteOldCaches() {
  const names = await caches.keys();
  // One of these can belong to a newer worker that is about to take over.
  if (self.registration.installing || self.registration.waiting) return;
  const oldNames = names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME);
  if (oldNames.length === 0) return;
  await keepUnchangedFiles(oldNames);
  await Promise.all(oldNames.map((name) => caches.delete(name)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Files that a page loaded before this worker controlled it (see src/serviceWorker.js).
async function cacheLoadedFiles(urls) {
  const cache = await caches.open(CACHE_NAME);
  const paths = urls.map((url) => new URL(url)).filter((url) => url.origin === self.location.origin).map((url) => url.pathname);
  await Promise.all(
    HASHED_FILES.filter((url) => paths.includes(url)).map(async (url) => {
      // A file that is missing here is stored the next time the page is opened online.
      if (!(await cache.match(url))) await cache.add(url).catch(() => {});
    })
  );
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'CACHE_LOADED_FILES') event.waitUntil(cacheLoadedFiles(event.data.urls));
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
