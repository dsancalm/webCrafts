import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename, dirname, join, relative, sep } from 'node:path'
import { constants, gzipSync } from 'node:zlib'

// Turning a release's web zip into the folder the site serves.

// Cargo's leftovers, found in builds whose site folder doubled as cargo's target folder.
const CARGO_LEFTOVERS = ['build', 'deps', 'incremental', 'examples', '.fingerprint', '.cargo-lock']
// Host configuration for Netlify/Cloudflare/Apache, which GitHub Pages ignores, and archive debris.
const HOST_FILES = new Set(['_headers', '_redirects', '.htaccess', 'nginx.conf', '.DS_Store', '__MACOSX'])

export const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? walk(p) : [p]
  })

// A release archive: a .zip, or a .tar.gz (MailCraft's web build).
function unzip(zip, dir) {
  mkdirSync(dir, { recursive: true })
  if (zip.endsWith('.tar.gz')) execFileSync('tar', ['-xzf', zip, '-C', dir], { stdio: ['ignore', 'ignore', 'inherit'] })
  else execFileSync('unzip', ['-q', '-o', zip, '-d', dir], { stdio: ['ignore', 'ignore', 'inherit'] })
  // Most archives hold one folder (name-web-1.2.3/) with the site in it.
  const top = readdirSync(dir).filter((f) => !HOST_FILES.has(f))
  if (top.length === 1 && lstatSync(join(dir, top[0])).isDirectory()) return join(dir, top[0])
  return dir
}

// Removes what the site doesn't need. Returns the paths removed, relative to `root`. `keepGz` keeps the
// precompressed twins, for an app whose page fetches them itself (Paint.RS).
export function clean(root, { keepGz = false } = {}) {
  const removed = []
  const rm = (p) => {
    rmSync(p, { recursive: true, force: true })
    removed.push(relative(root, p))
  }
  if (existsSync(join(root, '.fingerprint')) || existsSync(join(root, '.cargo-lock'))) {
    for (const f of CARGO_LEFTOVERS) if (existsSync(join(root, f))) rm(join(root, f))
  }
  for (const f of readdirSync(root)) if (HOST_FILES.has(f)) rm(join(root, f))
  // Precompressed twins (x.wasm.gz next to x.wasm) are only for servers that send them with
  // Content-Encoding, which Pages doesn't. A .gz with no twin is something the app fetches itself: kept.
  for (const f of walk(root)) {
    if (keepGz && f.endsWith('.gz')) continue
    const twin = f.replace(/\.(gz|br)$/, '')
    if (twin !== f && existsSync(twin)) rm(f)
  }
  return removed
}

// wasm-bindgen's JS imports ./snippets/… from its own folder. A build that moved that JS into a subfolder but
// left snippets/ at the top (PhotoCraft: app/photocraft-web.js) gets a copy of it next to the JS.
function placeSnippets(root) {
  const top = join(root, 'snippets')
  if (!existsSync(top)) return
  for (const f of walk(root)) {
    const dir = dirname(f)
    if (!f.endsWith('.js') || dir === root || f.startsWith(top + sep) || existsSync(join(dir, 'snippets'))) continue
    if (/["'`]\.\/snippets\//.test(readFileSync(f, 'utf8'))) cpSync(top, join(dir, 'snippets'), { recursive: true })
  }
}

// Puts `snippet` as early in the page as possible: after <meta charset>, else after <head>, else after <html>.
export function injectEarly(html, snippet) {
  for (const re of [/<meta\s+charset[^>]*>/i, /<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i]) {
    const m = html.match(re)
    if (m) return html.slice(0, m.index + m[0].length) + snippet + html.slice(m.index + m[0].length)
  }
  return snippet + html
}

// Root-absolute references ("/app.js") to files of the build only work at the root of a domain. Those that name
// one of the build's own top-level files or folders are made relative ("./app.js"), so the app works in its folder.
export function relativize(html, names) {
  return html.replace(/(["'`])\/([^"'`\/?#\s][^"'`?#\s]*)/g, (m, quote, path) => (names.has(path.split('/')[0]) ? `${quote}./${path}` : m))
}

// Apps that need cross-origin isolation (SharedArrayBuffer) get it from a service worker, as Pages can't
// send COOP/COEP headers. Their module scripts are held back (type changed) until the page is isolated,
// so the app doesn't start, and fail, on the visit that installs the worker; coi.js starts them.
export function holdModules(html) {
  return html.replace(/<script\b([^>]*)\btype=(["']?)module\2(?=[\s/>])/gi, '<script$1type=$2text/x-webcrafts-module$2')
}

// Apps with drafts (apps.json `drafts`, Craft apps only) get webcrafts-drafts.js (site/drafts.js) right after their
// canvas: it keeps copies of unsaved work in the browser, and puts the app in the Craft web host mode, a mark on the
// canvas that the app reads when it starts.
export function addDrafts(html, id) {
  const canvas = html.match(new RegExp(`<canvas\\b[^>]*\\bid=["']?${id}_canvas\\b[^>]*>\\s*</canvas>`, 'i'))
  if (!canvas) throw new Error(`drafts: the page has no <canvas id="${id}_canvas">`)
  return html.replace(canvas[0], (tag) => `${tag}\n<script src="webcrafts-drafts.js" data-app="${id}"></script>`)
}

// `drafts` and `recents` hold the app's id, for an app with drafts, or with recent files only (apps.json `recents`):
// that one needs nothing of the page, so its script goes in the head.
export function patchPage(html, { iconFile, isolated, names = new Set(), drafts, recents }) {
  let out = relativize(html, names)
  if (drafts) out = addDrafts(out, drafts)
  let head = recents && !drafts ? `\n<script src="webcrafts-drafts.js" data-app="${recents}"></script>` : ''
  if (iconFile && !/<link\b[^>]*\brel=["']?(shortcut )?icon\b/i.test(out)) head += `\n<link rel="icon" href="${iconFile}">`
  if (isolated) {
    out = holdModules(out)
    head += '\n<script src="webcrafts-coi.js"></script>'
  }
  return head ? injectEarly(out, head) : out
}

// The app's own service worker, if it registers one. Ours (for isolation or packed files) would take its folder.
const hasOwnWorker = (root) =>
  walk(root).some((f) => /\.(m?js|html?)$/i.test(f) && !basename(f).startsWith('webcrafts-') && /serviceWorker\s*\??\.\s*register\b/.test(readFileSync(f, 'utf8')))

// The service worker of an app folder, with what it has to do: add the isolation headers, and serve the
// packed files (stored gzipped as <file>.gz) decompressed. `packed` holds paths relative to the folder.
function writeWorker(dir, siteDir, { isolate, packed = [], sizes = {} }) {
  const config = `self.WEBCRAFTS = ${JSON.stringify({ isolate: Boolean(isolate), packed, sizes })}\n`
  writeFileSync(join(dir, 'webcrafts-coi-sw.js'), config + readFileSync(join(siteDir, 'coi-sw.js'), 'utf8'))
  cpSync(join(siteDir, 'coi.js'), join(dir, 'webcrafts-coi.js'))
}

// Packing: GitHub Pages counts a site's stored bytes (1 GB at most) and can't send Content-Encoding, so the
// biggest files of an app are stored gzipped, and its service worker hands the page the original bytes. Not
// packed: the page (loaded before the worker is in charge) and files that are already compressed.
const PACK_MIN = 512 * 1024
const NO_PACK = /\.(html?|png|jpe?g|gif|webp|avif|ico|mp3|mp4|m4a|ogg|opus|webm|flac|woff2?|zip|gz|br|zst|xz|7z)$/i

const localPath = (url) => url.replace(/^\.\//, '').split(/[?#]/)[0]
const HREF = /\bhref=["']?([^"'\s>]+)/i

// Files the browser fetches before the worker is in charge, so they can't be packed: the page's classic scripts
// and stylesheets (module scripts are held back until then).
export function loadedEarly(html) {
  const names = new Set()
  for (const tag of html.match(/<(script|link)\b[^>]*>/gi) ?? []) {
    const isScript = /^<script/i.test(tag)
    if (isScript ? /\btype=["']?(module|text\/x-webcrafts-module)\b/i.test(tag) : !/\brel=["']?stylesheet\b/i.test(tag)) continue
    const src = tag.match(isScript ? /\bsrc=["']?([^"'\s>]+)/i : HREF)?.[1]
    if (src) names.add(localPath(src))
  }
  return names
}

// Writes a gzipped copy (<file>.gz) of each of the app's big files that compresses well, next to it: the
// build then decides whether to pack the app (packApp) or not (discardPack). Returns the paths (relative
// to `dir`), their sizes and the bytes packing would save.
export function packFiles(dir) {
  const packed = []
  const sizes = {}
  let saved = 0
  const early = loadedEarly(readFileSync(join(dir, 'index.html'), 'utf8'))
  for (const f of walk(dir)) {
    const name = relative(dir, f)
    if (NO_PACK.test(name) || name.startsWith('webcrafts-') || early.has(name) || existsSync(`${f}.gz`)) continue
    const size = statSync(f).size
    if (size < PACK_MIN) continue
    const gz = gzipSync(readFileSync(f), { level: constants.Z_BEST_COMPRESSION })
    if (gz.length > size * 0.9) continue // not worth a service worker
    writeFileSync(`${f}.gz`, gz)
    packed.push(name)
    sizes[name] = size
    saved += size - gz.length
  }
  return { packed, sizes, saved }
}

// Takes back what packFiles wrote, for an app that stays as it is.
export function discardPack(dir, packed) {
  for (const name of packed) rmSync(join(dir, `${name}.gz`), { force: true })
}

// Preloads of a packed file would be fetched before the worker is in charge, and fail: they're dropped.
export function dropPreloads(html, packed) {
  const names = new Set(packed)
  return html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\brel=["']?(preload|modulepreload|prefetch)\b/i.test(tag)) return tag
    const href = tag.match(HREF)?.[1]
    return href && names.has(localPath(href)) ? '' : tag
  })
}

// Packs an installed app with the files packFiles gzipped: keeps only their .gz, and sets up the worker that
// serves them decompressed, plus the page script that installs the worker and holds the app's modules until
// it's in charge.
export function packApp(dir, { packed, sizes }, { isolated, siteDir }) {
  for (const name of packed) rmSync(join(dir, name))
  writeWorker(dir, siteDir, { isolate: isolated, packed, sizes })
  const page = join(dir, 'index.html')
  let html = dropPreloads(readFileSync(page, 'utf8'), packed)
  if (!isolated) html = injectEarly(holdModules(html), '\n<script src="webcrafts-coi.js" data-webcrafts="pack"></script>')
  writeFileSync(page, html)
}

// Unzips `zip` and installs the app into `dest` (replacing what was there). Returns the install's facts.
export function installZip(zip, dest, { app, iconPath, siteDir }) {
  const tmp = mkdtempSync(join(dirname(dest), `.tmp-${app.id}-`))
  try {
    // Checked under its final name: a link back in through the zip's top folder (../app-web/f) would dangle.
    const root = join(tmp, basename(dest))
    renameSync(unzip(zip, join(tmp, '.x')), root)
    const removed = clean(root, { keepGz: app.keepGz })
    // unzip and tar keep symbolic links: one out of the folder would serve, and publish, a file of the runner.
    const inside = realpathSync(root) + sep
    const link = walk(root).find((f) => lstatSync(f).isSymbolicLink() && !(existsSync(f) && realpathSync(f).startsWith(inside)))
    if (link) throw new Error(`the zip has a link out of the app's folder: ${relative(root, link)}`)
    if (!existsSync(join(root, 'index.html'))) throw new Error('the zip has no index.html')
    placeSnippets(root)
    let iconFile
    if (iconPath && existsSync(iconPath)) {
      iconFile = 'webcrafts-icon.png'
      cpSync(iconPath, join(root, iconFile))
    }
    if (app.isolated) writeWorker(root, siteDir, { isolate: true })
    if (app.drafts || app.recents) cpSync(join(siteDir, 'drafts.js'), join(root, 'webcrafts-drafts.js'))
    const ownWorker = hasOwnWorker(root)
    const page = join(root, 'index.html')
    const names = new Set(readdirSync(root))
    writeFileSync(page, patchPage(readFileSync(page, 'utf8'), { iconFile, isolated: app.isolated, names, drafts: app.drafts && app.id, recents: app.recents && app.id }))
    rmSync(dest, { recursive: true, force: true })
    renameSync(root, dest)
    const files = walk(dest)
    return {
      files: files.length,
      bytes: files.reduce((n, f) => n + statSync(f).size, 0),
      removed,
      ownWorker,
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
