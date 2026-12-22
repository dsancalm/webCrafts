import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { addDrafts, clean, discardPack, dropPreloads, holdModules, injectEarly, installZip, loadedEarly, packApp, packFiles, patchPage, relativize } from '../scripts/lib/install.mjs'
import { loadCatalog } from '../scripts/lib/catalog.mjs'
import { makeZip, tempDir } from './helpers.mjs'

const site = join(import.meta.dirname, '..', 'site')

test('injectEarly goes after <meta charset>, else <head>, else <html>', () => {
  assert.equal(injectEarly('<html><head><meta charset="utf-8"><title>x</title>', '<i>'), '<html><head><meta charset="utf-8"><i><title>x</title>')
  assert.equal(injectEarly('<html lang="en"><head lang="x"><title>x</title>', '<i>'), '<html lang="en"><head lang="x"><i><title>x</title>')
  assert.equal(injectEarly('<!doctype html><html lang="en"><title>x</title>', '<i>'), '<!doctype html><html lang="en"><i><title>x</title>')
  assert.equal(injectEarly('<title>x</title>', '<i>'), '<i><title>x</title>')
  // <header> isn't <head>
  assert.equal(injectEarly('<html><header>', '<i>'), '<html><i><header>')
})

test('relativize rewrites root-absolute references to files of the build only', () => {
  const names = new Set(['app-1.js', 'app-1_bg.wasm', 'assets'])
  const html = `<link rel="modulepreload" href="/app-1.js"><link href='/assets/x.css'>
<script type="module">import init from '/app-1.js'; init({ module_or_path: '/app-1_bg.wasm' })</script>
<a href="/">home</a><a href="/other/">x</a><script src="//cdn.example/x.js"></script><img src="https://e.com/a.png"><img src="./ok.png">`
  const out = relativize(html, names)
  assert.match(out, /href="\.\/app-1\.js"/)
  assert.match(out, /href='\.\/assets\/x\.css'/)
  assert.match(out, /from '\.\/app-1\.js'/)
  assert.match(out, /module_or_path: '\.\/app-1_bg\.wasm'/)
  assert.match(out, /href="\/"/)
  assert.match(out, /href="\/other\/"/)
  assert.match(out, /src="\/\/cdn\.example\/x\.js"/)
  assert.match(out, /src="\.\/ok\.png"/)
})

test('holdModules defers module scripts only, quoted or not', () => {
  assert.equal(holdModules('<script type=module src=a.js></script><script type=modules>'), '<script type=text/x-webcrafts-module src=a.js></script><script type=modules>')
  const html = '<script type="module" src="./bootstrap.mjs"></script><script src="x.js"></script><script defer type=\'module\'>go()</script>'
  assert.equal(
    holdModules(html),
    '<script type="text/x-webcrafts-module" src="./bootstrap.mjs"></script><script src="x.js"></script><script defer type=\'text/x-webcrafts-module\'>go()</script>',
  )
})

test('patchPage adds an icon only when missing, and the isolation script for isolated apps', () => {
  const plain = '<html><head><meta charset="utf-8"></head><body><script type="module" src="a.js"></script></body></html>'
  const out = patchPage(plain, { iconFile: 'webcrafts-icon.png' })
  assert.match(out, /<meta charset="utf-8">\n<link rel="icon" href="webcrafts-icon.png">/)
  assert.match(out, /type="module"/)
  const withIcon = '<head><link rel="icon" href="own.svg"></head>'
  assert.equal(patchPage(withIcon, { iconFile: 'webcrafts-icon.png' }), withIcon)
  assert.equal(patchPage("<link href=a.png rel='shortcut icon'>", { iconFile: 'i.png' }), "<link href=a.png rel='shortcut icon'>")
  assert.match(patchPage('<head><link rel="stylesheet" href="a.css"><link rel="apple-touch-icon" href="a.png"></head>', { iconFile: 'i.png' }), /rel="icon" href="i.png"/)
  const iso = patchPage(plain, { isolated: true })
  assert.match(iso, /<script src="webcrafts-coi.js"><\/script>/)
  assert.match(iso, /type="text\/x-webcrafts-module" src="a.js"/)
  assert.ok(iso.indexOf('webcrafts-coi.js') < iso.indexOf('a.js'))
})

test('clean drops host files, compressed twins and cargo leftovers', () => {
  const root = tempDir()
  const files = ['index.html', '_headers', '.htaccess', 'app.wasm', 'app.wasm.gz', 'app.js.br', 'app.js', 'pack.bin.gz', 'build/x.js']
  for (const f of files) {
    mkdirSync(join(root, f, '..'), { recursive: true })
    writeFileSync(join(root, f), f)
  }
  // build/ is the app's own here: no cargo marker.
  const removed = clean(root).sort()
  assert.deepEqual(removed, ['.htaccess', '_headers', 'app.js.br', 'app.wasm.gz'])
  assert.ok(existsSync(join(root, 'pack.bin.gz')), 'a .gz without twin is kept')
  assert.ok(existsSync(join(root, 'build/x.js')))

  // An app whose page fetches the .gz copies itself keeps them.
  const own = tempDir()
  for (const f of ['index.html', 'font.ttf', 'font.ttf.gz']) writeFileSync(join(own, f), f)
  assert.deepEqual(clean(own, { keepGz: true }), [])
  assert.ok(existsSync(join(own, 'font.ttf.gz')))

  writeFileSync(join(root, '.cargo-lock'), '')
  mkdirSync(join(root, 'deps'))
  assert.deepEqual(clean(root).sort(), ['.cargo-lock', 'build', 'deps'])
})

test('addDrafts puts the drafts script right after the canvas, so it hears the app start', () => {
  // WordCraft's page (apps/wordcraft-web/index.html), as trunk writes it.
  const html = '<head><script type="module">import init from "./w.js"</script></head><body>\n  <canvas id="wordcraft_canvas"></canvas>\n  <div id="wordcraft_loading">Loading</div></body>'
  assert.equal(
    addDrafts(html, 'wordcraft'),
    '<head><script type="module">import init from "./w.js"</script></head><body>\n  <canvas id="wordcraft_canvas"></canvas>\n<script src="webcrafts-drafts.js" data-app="wordcraft"></script>\n  <div id="wordcraft_loading">Loading</div></body>',
  )
  // A page whose canvas moved or was renamed fails the install rather than shipping an app that keeps no drafts.
  assert.throws(() => addDrafts('<canvas id="wordcraft_canvas_old"></canvas><canvas id="other"></canvas>', 'wordcraft'), /no <canvas id="wordcraft_canvas">/)
  // Host mode is the script's to turn on: in the page, it would stay on with nobody to download the saves if the
  // script didn't run.
  assert.doesNotMatch(addDrafts(html, 'wordcraft'), /data-host/)
  assert.doesNotMatch(patchPage(html, {}), /webcrafts-drafts/)
  assert.match(patchPage(html, { drafts: 'wordcraft' }), /<canvas id="wordcraft_canvas"><\/canvas>\n<script src="webcrafts-drafts\.js"/)
})

test('installZip ships the drafts script with the apps that keep drafts', () => {
  const out = tempDir()
  const zip = makeZip({ 'index.html': '<html><body><canvas id="wordcraft_canvas"></canvas></body></html>' })
  installZip(zip, join(out, 'wordcraft'), { app: { id: 'wordcraft', drafts: true }, siteDir: site })
  assert.equal(readFileSync(join(out, 'wordcraft', 'webcrafts-drafts.js'), 'utf8'), readFileSync(join(site, 'drafts.js'), 'utf8'))
  assert.match(readFileSync(join(out, 'wordcraft', 'index.html'), 'utf8'), /<script src="webcrafts-drafts\.js" data-app="wordcraft">/)
  // With recent files only, in the head: nothing of the page is needed, and Lemon Studio's has no canvas.
  installZip(makeZip({ 'index.html': '<html><head></head><body></body></html>' }), join(out, 'recents'), { app: { id: 'lemon-studio', recents: true }, siteDir: site })
  assert.ok(existsSync(join(out, 'recents', 'webcrafts-drafts.js')))
  assert.match(readFileSync(join(out, 'recents', 'index.html'), 'utf8'), /<head>\n<script src="webcrafts-drafts\.js" data-app="lemon-studio"><\/script>/)
  installZip(zip, join(out, 'plain'), { app: { id: 'plain' }, siteDir: site })
  assert.ok(!existsSync(join(out, 'plain', 'webcrafts-drafts.js')))
})

test("the drafts script knows every app the catalog gives it to, and can copy the documents of those with drafts", () => {
  const source = readFileSync(join(site, 'drafts.js'), 'utf8').match(/const CRAFTS = (\{[\s\S]*?\n  \})\n/)[1]
  const crafts = new Function(`return ${source}`)()
  const { apps } = loadCatalog(join(site, '..', 'apps.json'))
  const flagged = apps.filter((a) => a.drafts || a.recents)
  assert.deepEqual(flagged.map((a) => [a.id, Boolean(a.drafts)]).sort(), Object.entries(crafts).map(([id, c]) => [id, Boolean(c.front)]).sort())
})

test('installZip flattens the top folder, patches the page and reports sizes', () => {
  const zip = makeZip({
    'app-web-1.0/index.html': '<!doctype html><html><head><meta charset="utf-8"><title>App</title></head><body></body></html>',
    'app-web-1.0/app_bg.wasm': 'wasm',
    'app-web-1.0/_headers': '/*',
    'app-web-1.0/LICENSE-MIT': 'MIT',
  })
  const out = tempDir()
  const icon = join(out, 'icon.png')
  writeFileSync(icon, 'png')
  const facts = installZip(zip, join(out, 'app'), { app: { id: 'app' }, iconPath: icon, siteDir: site })
  assert.equal(facts.files, 4) // index.html, wasm, license, icon
  assert.deepEqual(facts.removed, ['_headers'])
  assert.ok(existsSync(join(out, 'app', 'LICENSE-MIT')))
  assert.match(readFileSync(join(out, 'app', 'index.html'), 'utf8'), /webcrafts-icon\.png/)
  assert.ok(!existsSync(join(out, 'app', 'webcrafts-coi.js')))
})

// PhotoCraft's zip ships its wasm-bindgen JS in app/ but its snippets/ at the top: the browser asks for
// app/snippets/…, gets a 404, and the app never starts. The copy has to sit where the import resolves.
test('installZip puts snippets/ next to the JS that imports it, when the build left it elsewhere', () => {
  const out = tempDir()
  const zip = makeZip({
    'pc-web/index.html': '<html><meta charset="utf-8"><script type="module">import "./boot.js"</script></html>',
    'pc-web/boot.js': "import './app/pc.js'",
    'pc-web/app/pc.js': "import { f } from './snippets/eframe-1/inline0.js'",
    'pc-web/snippets/eframe-1/inline0.js': 'export function f() {}',
    'pc-web/worker/w.js': 'self.onmessage = () => {}',
    'pc-web/lib/up.js': "import '../snippets/eframe-1/inline0.js'",
  })
  installZip(zip, join(out, 'pc'), { app: { id: 'pc' }, siteDir: site })
  assert.equal(readFileSync(join(out, 'pc', 'app', 'snippets', 'eframe-1', 'inline0.js'), 'utf8'), 'export function f() {}')
  assert.ok(existsSync(join(out, 'pc', 'snippets', 'eframe-1', 'inline0.js')), 'the top copy stays for the top-level JS')
  assert.ok(!existsSync(join(out, 'pc', 'worker', 'snippets')), 'only folders whose JS imports snippets get a copy')
  assert.ok(!existsSync(join(out, 'pc', 'lib', 'snippets')), 'an import of ../snippets/ already reaches the top copy')
})

test('installZip sets up isolation files for isolated apps and rejects zips without a page', () => {
  const out = tempDir()
  const zip = makeZip({ 'index.html': '<html><meta charset="utf-8"><script type="module" src="./b.mjs"></script></html>', 'b.mjs': '' })
  installZip(zip, join(out, 'iso'), { app: { id: 'iso', isolated: true }, siteDir: site })
  assert.ok(existsSync(join(out, 'iso', 'webcrafts-coi.js')))
  assert.ok(existsSync(join(out, 'iso', 'webcrafts-coi-sw.js')))
  assert.throws(() => installZip(makeZip({ 'readme.txt': 'x' }), join(out, 'bad'), { app: { id: 'bad' }, siteDir: site }), /no index\.html/)
  assert.ok(!existsSync(join(out, 'bad')))
})

test('installZip takes a .tar.gz too (MailCraft publishes its web build as one)', () => {
  const src = tempDir()
  mkdirSync(join(src, 'mail-web-1.0'))
  writeFileSync(join(src, 'mail-web-1.0', 'index.html'), '<html><meta charset="utf-8"></html>')
  const tgz = join(tempDir(), 'mail-web-1.0.tar.gz')
  execFileSync('tar', ['-czf', tgz, '-C', src, 'mail-web-1.0'])
  const out = tempDir()
  installZip(tgz, join(out, 'mail'), { app: { id: 'mail' }, siteDir: site })
  assert.ok(existsSync(join(out, 'mail', 'index.html')), 'the top folder is flattened as with a zip')
})

// unzip and tar keep an archive's symbolic links: one leading out of the app's folder would serve, and publish,
// a file of the machine that builds the site.
test('installZip refuses an archive with a link out of its folder, and keeps the links inside it', (t) => {
  const outside = tempDir()
  writeFileSync(join(outside, 'index.html'), 'a file of the runner')
  const zipOf = (make) => {
    const src = tempDir()
    make(src)
    const zip = join(tempDir(), 'app-web.zip')
    execFileSync('zip', ['-q', '-y', '-r', zip, '.'], { cwd: src })
    return zip
  }
  const out = tempDir()
  const inside = zipOf((src) => {
    writeFileSync(join(src, 'index.html'), '<html></html>')
    symlinkSync('index.html', join(src, 'alias.html'))
  })
  installZip(inside, join(out, 'inside'), { app: { id: 'inside' }, siteDir: site })
  assert.ok(lstatSync(join(out, 'inside', 'alias.html')).isSymbolicLink())
  // A link back in through the name of the zip's top folder, which the installed folder doesn't keep.
  const back = zipOf((src) => {
    mkdirSync(join(src, 'app-web'))
    writeFileSync(join(src, 'app-web', 'index.html'), '<html></html>')
    symlinkSync('../app-web/index.html', join(src, 'app-web', 'alias.html'))
  })
  assert.throws(() => installZip(back, join(out, 'back'), { app: { id: 'back' }, siteDir: site }), /link out of the app's folder: alias\.html/)
  assert.ok(!existsSync(join(out, 'back')))

  const leak = zipOf((src) => {
    writeFileSync(join(src, 'index.html'), '<html></html>')
    symlinkSync(join(outside, 'index.html'), join(src, 'leak.txt'))
  })
  const probe = tempDir()
  execFileSync('unzip', ['-q', leak, '-d', probe], { stdio: 'ignore' })
  if (!lstatSync(join(probe, 'leak.txt')).isSymbolicLink()) return t.skip('this unzip turns links that lead out into plain files')
  assert.throws(() => installZip(leak, join(out, 'leak'), { app: { id: 'leak' }, siteDir: site }), /link out of the app's folder: leak\.txt/)
  assert.ok(!existsSync(join(out, 'leak')))
  // A lone top-level link to a folder isn't the app's folder either.
  const top = zipOf((src) => symlinkSync(outside, join(src, 'app-web')))
  assert.throws(() => installZip(top, join(out, 'top'), { app: { id: 'top' }, siteDir: site }), /link out of the app's folder: app-web/)
  assert.ok(!existsSync(join(out, 'top')))
})

test('installZip notices an app that registers its own service worker', () => {
  const out = tempDir()
  const own = makeZip({ 'index.html': '<html></html>', 'boot.js': "navigator.serviceWorker.register('sw.js')" })
  assert.equal(installZip(own, join(out, 'own'), { app: { id: 'own' }, siteDir: site }).ownWorker, true)
  const optional = makeZip({ 'index.html': '<html></html>', 'boot.js': "navigator.serviceWorker?.register('sw.js')" })
  assert.equal(installZip(optional, join(out, 'optional'), { app: { id: 'optional' }, siteDir: site }).ownWorker, true)
  const none = makeZip({ 'index.html': '<html></html>', 'boot.js': 'start()' })
  assert.equal(installZip(none, join(out, 'none'), { app: { id: 'none' }, siteDir: site }).ownWorker, false)
})

// Packing is what lets more apps fit in GitHub Pages' 1 GB: it has to shrink what is stored, and give back
// exactly the original bytes.
test('packFiles gzips big compressible files only, and the .gz holds the original bytes; discardPack takes it back', () => {
  const dir = tempDir()
  const wasm = Buffer.alloc(2 * 1024 * 1024, 'wasm-ish code ')
  writeFileSync(join(dir, 'app_bg.wasm'), wasm)
  writeFileSync(join(dir, 'index.html'), Buffer.alloc(1024 * 1024, '<p>'))
  writeFileSync(join(dir, 'small.js'), 'x'.repeat(1000))
  writeFileSync(join(dir, 'noise.bin'), randomBytes(1024 * 1024))
  writeFileSync(join(dir, 'photo.png'), Buffer.alloc(1024 * 1024))
  const { packed, sizes, saved } = packFiles(dir)
  assert.deepEqual(packed, ['app_bg.wasm'])
  assert.deepEqual(sizes, { 'app_bg.wasm': wasm.length }, 'the worker gives the original size as Content-Length')
  assert.deepEqual(gunzipSync(readFileSync(join(dir, 'app_bg.wasm.gz'))), wasm)
  assert.equal(saved, wasm.length - statSync(join(dir, 'app_bg.wasm.gz')).size)
  for (const kept of ['app_bg.wasm', 'index.html', 'small.js', 'noise.bin', 'photo.png']) assert.ok(existsSync(join(dir, kept)), `${kept} stays until the build decides`)
  for (const plain of ['index.html', 'small.js', 'noise.bin', 'photo.png']) assert.ok(!existsSync(join(dir, `${plain}.gz`)), `${plain} isn't packed`)
  discardPack(dir, packed)
  assert.ok(!existsSync(join(dir, 'app_bg.wasm.gz')) && existsSync(join(dir, 'app_bg.wasm')))
})

// The page's classic scripts and stylesheets load on the first visit, before the worker is in charge: packed,
// they would fail.
test('packFiles leaves out what the page loads before the worker is in charge', () => {
  const dir = tempDir()
  writeFileSync(join(dir, 'index.html'), '<link rel="stylesheet" href="./big.css"><script src="classic.js"></script><script type="module" src="./mod.js"></script>')
  for (const f of ['big.css', 'classic.js', 'mod.js']) writeFileSync(join(dir, f), Buffer.alloc(1024 * 1024, 'code '))
  assert.deepEqual(packFiles(dir).packed, ['mod.js'])
  assert.deepEqual([...loadedEarly('<script src="a.js?v=1"></script><link href=b.css rel=stylesheet><link rel="icon" href="c.png">')], ['a.js', 'b.css'])
})

test('dropPreloads drops only preloads of packed files', () => {
  const html = '<link rel="preload" href="./app_bg.wasm" as="fetch"><link rel="modulepreload" href="app.js"><link rel="preload" href="font.woff2"><link rel="stylesheet" href="app.js">'
  assert.equal(dropPreloads(html, ['app_bg.wasm', 'app.js']), '<link rel="preload" href="font.woff2"><link rel="stylesheet" href="app.js">')
})

test('packApp hands the packed files to the folder\'s service worker and holds the app until it is in charge', () => {
  const dir = tempDir()
  writeFileSync(join(dir, 'index.html'), '<html><head><meta charset="utf-8"><link rel="preload" href="./a_bg.wasm"></head><script type="module" src="./a.js"></script></html>')
  writeFileSync(join(dir, 'a_bg.wasm'), Buffer.alloc(1024 * 1024))
  packApp(dir, packFiles(dir), { isolated: false, siteDir: site })
  assert.ok(existsSync(join(dir, 'a_bg.wasm.gz')) && !existsSync(join(dir, 'a_bg.wasm')), 'only the packed copy is kept')
  const worker = readFileSync(join(dir, 'webcrafts-coi-sw.js'), 'utf8')
  assert.match(worker, /^self\.WEBCRAFTS = \{"isolate":false,"packed":\["a_bg\.wasm"\],"sizes":\{"a_bg\.wasm":1048576\}\}/)
  const html = readFileSync(join(dir, 'index.html'), 'utf8')
  assert.match(html, /<script src="webcrafts-coi\.js" data-webcrafts="pack"><\/script>/)
  assert.match(html, /type="text\/x-webcrafts-module" src="\.\/a\.js"/)
  assert.doesNotMatch(html, /preload/)

  // An isolated app already has the page script: its worker gets the list, and isolation stays on.
  const iso = tempDir()
  const page = patchPage('<html><meta charset="utf-8"><script type="module" src="./a.js"></script></html>', { isolated: true })
  writeFileSync(join(iso, 'index.html'), page)
  writeFileSync(join(iso, 'a_bg.wasm'), Buffer.alloc(1024 * 1024))
  packApp(iso, packFiles(iso), { isolated: true, siteDir: site })
  assert.match(readFileSync(join(iso, 'webcrafts-coi-sw.js'), 'utf8'), /^self\.WEBCRAFTS = \{"isolate":true,"packed":\["a_bg\.wasm"\]/)
  assert.equal(readFileSync(join(iso, 'index.html'), 'utf8'), page)
})
