// Service worker of an app's folder. The build (scripts/lib/install.mjs) adds it and writes its configuration in
// self.WEBCRAFTS, above this line:
// - isolate: makes the pages of the folder cross-origin isolated (see webcrafts-coi.js). The worker forwards every
//   request and adds the COOP/COEP headers to the response, plus CORP so that same-site resources load under
//   require-corp. Opaque responses (no-cors, cross-origin) can't be modified and are returned as they are.
// - packed: files of the folder that are stored gzipped (<file>.gz) because of GitHub Pages' size limit, and are served
//   decompressed.
const { isolate, packed, sizes } = self.WEBCRAFTS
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

// Returns a response with the original bytes of a gzipped one for `path`. For a HEAD request it only has the headers.
const inflate = (gz, path, request) => {
  const headers = new Headers({ 'Content-Type': TYPES[path.split('.').pop().toLowerCase()] ?? 'application/octet-stream' })
  const size = packedSizes.get(path)
  if (size !== undefined) headers.set('Content-Length', String(size))
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(gz.body.pipeThrough(new DecompressionStream('gzip')), { status: 200, headers })
}

// Serves a packed file. The list of this worker may be out of date, if the site was rebuilt with other files packed and
// the new worker hasn't taken control yet. In that case the other version of the file is tried: the unpacked one here,
// and the packed one in plain().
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
  // Chrome throws an error when a worker fetches one of these requests again.
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return
  const url = new URL(request.url)
  const mine = url.origin === self.location.origin && (request.method === 'GET' || request.method === 'HEAD')
  if (mine && packedSizes.has(url.pathname)) return event.respondWith(unpack(url.pathname, request).then(isolated))
  if (isolate || mine) event.respondWith((mine ? plain(url.pathname, request) : fetch(request)).then(isolated))
})
