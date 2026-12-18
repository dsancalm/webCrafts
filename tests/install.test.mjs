import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clean, hasIcon, holdModules, injectEarly, installZip, patchPage, relativize } from '../scripts/lib/install.mjs'
import { makeZip, tempDir } from './helpers.mjs'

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

test('hasIcon finds icon links', () => {
  assert.ok(hasIcon('<link rel="icon" href="a.png">'))
  assert.ok(hasIcon("<link href=a.png rel='shortcut icon'>"))
  assert.ok(!hasIcon('<link rel="stylesheet" href="a.css"><link rel="apple-touch-icon" href="a.png">'))
})

test('holdModules defers module scripts only', () => {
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

  writeFileSync(join(root, '.cargo-lock'), '')
  mkdirSync(join(root, 'deps'))
  assert.deepEqual(clean(root).sort(), ['.cargo-lock', 'build', 'deps'])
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
  const site = join(import.meta.dirname, '..', 'site')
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
  const site = join(import.meta.dirname, '..', 'site')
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
  const site = join(import.meta.dirname, '..', 'site')
  const out = tempDir()
  const zip = makeZip({ 'index.html': '<html><meta charset="utf-8"><script type="module" src="./b.mjs"></script></html>', 'b.mjs': '' })
  installZip(zip, join(out, 'iso'), { app: { id: 'iso', isolated: true }, siteDir: site })
  assert.ok(existsSync(join(out, 'iso', 'webcrafts-coi.js')))
  assert.ok(existsSync(join(out, 'iso', 'webcrafts-coi-sw.js')))
  assert.throws(() => installZip(makeZip({ 'readme.txt': 'x' }), join(out, 'bad'), { app: { id: 'bad' }, siteDir: site }), /no index\.html/)
  assert.ok(!existsSync(join(out, 'bad')))
})
