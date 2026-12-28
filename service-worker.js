// Offline support. scripts/postbuild.js fills in the three placeholders below,
// so every build gets its own cache.
const BUILD_ID = "7a3a03183904";
const ENTRYPOINTS = ["/static/css/main.254a248b.css","/static/js/main.1b7cb09a.js"];
const HASHED_FILES = ["/static/css/main.254a248b.css","/static/js/main.1b7cb09a.js","/static/js/2.b2225253.chunk.js","/static/js/62.2116c20c.chunk.js","/static/js/713.ab1be1fb.chunk.js","/static/js/915.9aae987e.chunk.js","/static/js/283.065a3691.chunk.js","/static/js/639.4ec51dab.chunk.js","/static/js/266.e87932cc.chunk.js","/static/js/723.b6d510e9.chunk.js","/static/js/563.7cc7877a.chunk.js","/static/js/93.3bb427ae.chunk.js","/static/js/533.d254bf91.chunk.js","/static/js/527.bf50bdce.chunk.js","/static/js/255.818489fc.chunk.js","/static/js/31.723a0881.chunk.js","/static/js/117.63f08be3.chunk.js","/static/js/329.c41ade62.chunk.js","/static/js/976.db40de12.chunk.js","/static/js/321.a7256ab0.chunk.js","/static/js/207.9ba9449b.chunk.js","/static/css/887.8d3c0502.chunk.css","/static/js/887.ba126a3b.chunk.js","/static/js/451.ee0c4cdf.chunk.js","/static/js/335.fe5bed27.chunk.js","/static/js/918.6fcf3668.chunk.js","/static/js/858.16bb97bc.chunk.js","/static/js/57.0b4acf0d.chunk.js","/static/js/366.fe07ca3c.chunk.js","/static/js/717.ed90f199.chunk.js","/static/js/927.e7598305.chunk.js","/static/js/968.0b3c499c.chunk.js","/static/js/748.768c2612.chunk.js","/static/js/615.449047aa.chunk.js","/static/js/865.56104fed.chunk.js","/static/css/469.17f508f2.chunk.css","/static/js/469.db22fb6a.chunk.js","/static/js/534.9388efe2.chunk.js","/static/js/766.1296078c.chunk.js","/static/js/599.392a3938.chunk.js","/static/js/795.06eece1a.chunk.js","/static/js/680.cf0153c3.chunk.js","/static/js/773.edeade59.chunk.js","/static/js/408.fa86b6dd.chunk.js"];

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
