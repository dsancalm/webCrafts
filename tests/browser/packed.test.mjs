// Packed apps in headless Chrome, on a site built from fake releases with a budget small enough that the build
// packs them: the files the build stored gzipped must reach the app as their original bytes, on the very first
// visit, for the page's module, a fetch() and a worker alike, without one failed request; a HEAD request gets
// the original size. An isolated app that is packed must stay cross-origin isolated, and so must one whose
// worker is from before the site was rebuilt with the app packed (a returning visitor).
//
//   npm run test:browser      (needs Chrome: see scripts/lib/browser.mjs)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, buildSite, release, tempDir } from '../helpers.mjs'
import { withBrowser } from './helpers.mjs'

const pad = (n) => `\n/*${'compressible padding '.repeat(Math.ceil(n / 22))}*/\n`
const DATA = 'the original bytes '.repeat(110_000) // about 2 MB
const page = '<!doctype html><html><head><meta charset="utf-8"><title>app</title><link rel="preload" href="./data.bin" as="fetch" crossorigin></head><body><script type="module" src="./main.js"></script><script type="module">(globalThis.ran ??= []).push("inline")</script></body></html>'
const mainJs = `
(globalThis.ran ??= []).push('main')
const data = await (await fetch('data.bin')).text()
const head = await fetch('data.bin', { method: 'HEAD' })
const worker = await new Promise((resolve) => {
  const w = new Worker('worker.js')
  w.onmessage = (e) => resolve(e.data)
})
document.title = 'started ' + (data === 'the original bytes '.repeat(110_000)) + ' ' + worker + ' ' + head.headers.get('content-length')
${pad(600 * 1024)}`
const workerJs = `postMessage('worker-ok')${pad(600 * 1024)}`

const files = { 'index.html': page, 'main.js': mainJs, 'worker.js': workerJs, 'data.bin': DATA }
// Into `dir`/dist, with a budget that packs both apps unless said otherwise.
const build = (dir, budget = '1', isolated = true) =>
  buildSite(dir, {
    releases: { 'o/plain': [release('v1', files)], 'o/iso': [release('v1', files)] },
    apps: [app('photocraft', 'o/plain'), app('lemon-studio', 'o/iso', { isolated })],
    args: ['--budget-mb', budget],
  })

test('packed apps get their original files back on the first visit, isolated or not', { timeout: 120_000 }, async () => {
  const dir = tempDir()
  const { versions } = await build(dir)
  const dist = join(dir, 'dist')
  for (const id of ['photocraft', 'lemon-studio']) {
    for (const f of ['main.js', 'worker.js', 'data.bin']) {
      assert.ok(existsSync(join(dist, id, `${f}.gz`)) && !existsSync(join(dist, id, f)), `${id}/${f} is stored packed`)
    }
  }
  assert.equal(versions.photocraft.packed, 3)

  await withBrowser(dist, async (browser, site) => {
    for (const id of ['photocraft', 'lemon-studio']) {
      const context = await browser.newContext()
      const tab = await context.newPage()
      const problems = []
      tab.on('pageerror', (e) => problems.push(e.message))
      tab.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
      tab.on('requestfailed', (r) => !/ERR_ABORTED/.test(r.failure()?.errorText ?? '') && problems.push(`${r.failure()?.errorText} ${r.url()}`))
      await tab.goto(`${site}${id}/`)
      await tab.waitForFunction(() => document.title.startsWith('started'), null, { timeout: 20_000 })
      assert.equal(await tab.title(), `started true worker-ok ${DATA.length}`, `${id}: the module, fetch(), HEAD and the worker got the original files`)
      assert.deepEqual(await tab.evaluate(() => ran), ['main', 'inline'], `${id}: the held modules run in the page's order`)
      if (id === 'lemon-studio') assert.equal(await tab.evaluate(() => crossOriginIsolated), true, 'the packed isolated app is still isolated')
      assert.deepEqual(problems, [], `${id}: no failed requests or errors`)
      await context.close()
    }
  })
})

test('an isolated app keeps working for a returning visitor after the site is rebuilt with it packed', { timeout: 120_000 }, async () => {
  const dir = tempDir()
  await build(dir, '100000')
  const dist = join(dir, 'dist')
  assert.ok(existsSync(join(dist, 'lemon-studio', 'data.bin')), 'first build: nothing packed')
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const tab = await context.newPage()
    const started = () => tab.waitForFunction(() => document.title.startsWith('started'), null, { timeout: 20_000 })
    await tab.goto(`${site}lemon-studio/`)
    await started()

    await build(dir) // the same site, now with the app packed
    assert.ok(existsSync(join(dist, 'lemon-studio', 'data.bin.gz')))
    const problems = []
    tab.on('pageerror', (e) => problems.push(e.message))
    tab.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
    await tab.goto(`${site}lemon-studio/`)
    await started()
    // (the old worker doesn't know the original sizes: no Content-Length for the HEAD request)
    assert.match(await tab.title(), /^started true worker-ok /, 'the old worker finds the packed files')
    assert.equal(await tab.evaluate(() => crossOriginIsolated), true)
    assert.deepEqual(problems, [])
  })
})

// The worker of a build without isolation controls the page: register() alone keeps it (same script URL), so
// the reload made to get isolation would come back through it and the app would start without isolation.
test('a packed app rebuilt with isolation is isolated on the next visit of a returning visitor', { timeout: 120_000 }, async () => {
  const dir = tempDir()
  await build(dir, '1', false)
  const dist = join(dir, 'dist')
  await withBrowser(dist, async (browser, site) => {
    const tab = await (await browser.newContext()).newPage()
    const started = () => tab.waitForFunction(() => document.title.startsWith('started'), null, { timeout: 20_000 })
    await tab.goto(`${site}lemon-studio/`)
    await started()
    assert.equal(await tab.evaluate(() => crossOriginIsolated), false, 'first build: packed, not isolated')

    await build(dir)
    await tab.goto(`${site}lemon-studio/`)
    await started()
    assert.equal(await tab.evaluate(() => crossOriginIsolated), true)
  })
})

// On <user>.github.io every Pages site of the user shares the origin: a worker another site registered over
// this one's folder (here, over /webCrafts/) mustn't be taken for the app's own, even one that isolates the
// page as coi-serviceworker does.
test('packed apps start under a foreign service worker whose scope covers their folder', { timeout: 120_000 }, async () => {
  const dir = tempDir()
  await build(dir)
  const dist = join(dir, 'dist')
  writeFileSync(join(dist, 'foreign-sw.js'), `
addEventListener('activate', (e) => e.waitUntil(clients.claim()))
addEventListener('fetch', (e) => {
  if (e.request.cache === 'only-if-cached' && e.request.mode !== 'same-origin') return
  e.respondWith(fetch(e.request).then((r) => {
    if (!r.status) return r
    const headers = new Headers(r.headers)
    headers.set('Cross-Origin-Opener-Policy', 'same-origin')
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
    headers.set('Cross-Origin-Resource-Policy', 'same-site')
    return new Response(r.body, { status: r.status, headers })
  }))
})`)
  await withBrowser(dist, async (browser, site) => {
    for (const id of ['photocraft', 'lemon-studio']) {
      const context = await browser.newContext()
      const tab = await context.newPage()
      await tab.goto(site)
      await tab.evaluate(async () => {
        await navigator.serviceWorker.register('foreign-sw.js')
        await navigator.serviceWorker.ready
      })
      const problems = []
      tab.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
      await tab.goto(`${site}${id}/`)
      await tab.waitForFunction(() => document.title.startsWith('started'), null, { timeout: 20_000 })
      assert.equal(await tab.title(), `started true worker-ok ${DATA.length}`, `${id}: the app's own worker serves its packed files`)
      if (id === 'lemon-studio') assert.equal(await tab.evaluate(() => crossOriginIsolated), true)
      assert.deepEqual(problems, [], `${id}: no failed requests`)
      await context.close()
    }
  })
})
