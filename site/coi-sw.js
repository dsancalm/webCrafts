// Service worker of an app's folder, set up by the build (scripts/lib/install.mjs), which puts its job in
// self.WEBCRAFTS above this line:
// - isolate: makes the pages in its folder cross-origin isolated (see webcrafts-coi.js): it passes every
//   request through and adds COOP/COEP to the answers, plus CORP so same-site resources load under
//   require-corp. Opaque (no-cors cross-origin) answers can't be changed and are passed through as is.
// - packed: files of the folder stored gzipped (<file>.gz) to fit GitHub Pages' size limit, served decompressed.
const { isolate = false, packed = [], sizes = {} } = self.WEBCRAFTS ?? { isolate: true }
const packedPaths = new Set(packed.map((p) => new URL(p, self.location).pathname))
// The original size of each packed file, by path, for Content-Length.
const packedSizes = new Map(packed.map((p) => [new URL(p, self.location).pathname, sizes[p]]))

const TYPES = {
  wasm: 'application/wasm',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  otf: 'font/otf',
  ttf: 'font/ttf',
}

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('message', (event) => {
  if (event.data === 'claim') self.clients.claim()
})

const isolated = (response) => {
  if (!isolate || response.status === 0) return response
  const headers = new Headers(response.headers)
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
  if (!headers.has('Cross-Origin-Resource-Policy')) headers.set('Cross-Origin-Resource-Policy', 'same-site')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

// The original bytes of a gzipped answer for `path` (only its headers, for a HEAD request).
const inflate = (gz, path, request) => {
  const headers = new Headers({ 'Content-Type': TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream' })
  if (packedSizes.get(path) !== undefined) headers.set('Content-Length', String(packedSizes.get(path)))
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(gz.body.pipeThrough(new DecompressionStream('gzip')), { status: 200, headers })
}

// A packed file. If this worker's list is stale (the site was rebuilt with other files packed and the new
// worker hasn't taken over yet), the other form of the file is tried: here the plain one, and in plain() the
// packed one.
async function unpack(path, request) {
  const gz = await fetch(`${path}.gz`, { credentials: 'same-origin' })
  if (gz.status === 404) return fetch(request)
  return gz.ok ? inflate(gz, path, request) : gz
}

async function plain(path, request) {
  const response = await fetch(request)
  if (response.status !== 404 || request.mode === 'navigate') return response
  const gz = await fetch(`${path}.gz`, { credentials: 'same-origin' })
  return gz.ok ? inflate(gz, path, request) : response
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  // Chrome throws on these when they're re-fetched from a worker.
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return
  const url = new URL(request.url)
  const mine = url.origin === self.location.origin && (request.method === 'GET' || request.method === 'HEAD')
  if (mine && packedPaths.has(url.pathname)) return event.respondWith(unpack(url.pathname, request).then(isolated))
  // A worker from before the app was packed (isolated apps have one) looks for packed files too.
  if (isolate) return event.respondWith((mine ? plain(url.pathname, request) : fetch(request)).then(isolated))
  if (mine && packed.length) event.respondWith(plain(url.pathname, request))
})
