// The dashboard's "Clear data" button in headless Chrome, on a site built from fake releases: it deletes what
// the apps keep under the site's folder (service workers, Cache Storage, cookies), leaves what belongs to the
// whole origin, and an isolated app gets cross-origin isolated again on its next visit.
//
//   npm run test:browser      (needs Chrome: see scripts/lib/browser.mjs)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { findBrowser } from '../../scripts/lib/browser.mjs'
import { serve } from '../../scripts/serve.mjs'
import { fakeGitHub, makeZip, tempDir } from '../helpers.mjs'

const root = join(import.meta.dirname, '..', '..')
const run = promisify(execFile)

// Each app sets a cookie for its folder and one with no path, and caches 3 MB under its folder.
const page = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><script type="module" src="./main.js"></script></body></html>`
const appJs = `
const folder = location.pathname.replace(/[^/]*$/, '')
document.cookie = 'mine=1; path=' + folder
document.cookie = 'nopath=1'
const cache = await caches.open('cache-' + folder.split('/')[2])
await cache.put(new Request(folder + 'app.wasm'), new Response(new Uint8Array(3 * 1024 * 1024)))
document.title = 'started'
`

async function buildSite() {
  const zip = makeZip({ 'index.html': page('app'), 'main.js': appJs })
  const gh = await fakeGitHub({
    'o/plain': [{ tag_name: 'v1', published_at: '2026-10-01T00:00:00Z', prerelease: false, assets: [{ name: 'plain-web.zip', state: 'uploaded', zip }] }],
    'o/iso': [{ tag_name: 'v1', published_at: '2026-10-01T00:00:00Z', prerelease: false, assets: [{ name: 'iso-web.zip', state: 'uploaded', zip }] }],
  })
  const dir = tempDir()
  const catalog = join(dir, 'apps.json')
  const app = (id, repo, extra = {}) => ({ id, name: id, repo, description: { en: id, es: id }, ...extra })
  writeFileSync(catalog, JSON.stringify({ groups: [{ id: 'g', name: { en: 'G', es: 'G' }, apps: [app('photocraft', 'o/plain'), app('lemon-studio', 'o/iso', { isolated: true })] }] }))
  const out = join(dir, 'dist')
  try {
    const env = { ...process.env, GITHUB_API_URL: gh.url, GITHUB_TOKEN: '', GITHUB_STEP_SUMMARY: '' }
    await run(process.execPath, ['scripts/build.mjs', '--catalog', catalog, '--out', out, '--cache', join(dir, 'cache'), '--lock', join(dir, 'none.json')], { cwd: root, env })
  } finally {
    gh.close()
  }
  return out
}

test('"Clear data" deletes only what is under the site, and isolated apps work again afterwards', { timeout: 120_000 }, async () => {
  const executablePath = findBrowser()
  assert.ok(executablePath, 'No Chrome/Chromium found: set CHROME_PATH')
  const { server, url: site } = await serve({ dir: await buildSite(), base: '/webCrafts/', port: 0 })
  const browser = await chromium.launch({ executablePath })
  try {
    const context = await browser.newContext()
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', (e) => errors.push(e.message))
    const started = () => tab.waitForFunction(() => document.title === 'started', null, { timeout: 20_000 })

    await tab.goto(`${site}photocraft/`)
    await started()
    await tab.goto(`${site}lemon-studio/`)
    await started()
    assert.equal(await tab.evaluate(() => crossOriginIsolated), true, 'the isolated app is isolated on its first visit')

    // What belongs to the whole origin, or to another site on it, must stay.
    await tab.goto(`${site}?lang=en`)
    await tab.evaluate(async () => {
      document.cookie = 'origin=1; path=/'
      localStorage.setItem('kept', '1')
      await (await caches.open('other-site')).put(new Request('/other/app.wasm'), new Response('x'))
      await (await caches.open('cache-photocraft')).put(new Request('/other/shared'), new Response('y'))
    })

    await tab.click('.reset-open')
    await tab.waitForFunction(() => /\d/.test(document.querySelector('dialog.reset .usage').textContent))
    assert.equal(await tab.textContent('dialog.reset .usage'), 'To be deleted: 6.0 MB')
    await tab.click('dialog.reset .go')
    await tab.waitForSelector('dialog.reset .result:not([hidden])', { timeout: 20_000 })
    assert.deepEqual(await tab.$$eval('dialog.reset .result li', (li) => li.map((l) => l.textContent)), [
      'Deleted:',
      '1 service worker',
      '2 caches (6.0 MB)',
      '4 cookies',
    ])

    const left = await tab.evaluate(async () => ({
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      caches: Object.fromEntries(
        await Promise.all((await caches.keys()).map(async (n) => [n, (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)])),
      ),
      kept: localStorage.getItem('kept'),
    }))
    assert.deepEqual(left, { workers: 0, caches: { 'cache-photocraft': ['/other/shared'], 'other-site': ['/other/app.wasm'] }, kept: '1' })
    assert.deepEqual((await context.cookies()).map((c) => `${c.name}@${c.path}`), ['origin@/'])
    await tab.click('dialog.reset .close')
    assert.equal(await tab.evaluate(() => document.querySelector('dialog.reset').open), false)

    // Back in the isolated app, in the same tab: the service worker comes back and the page is isolated again.
    // Over and over (a mark kept in sessionStorage used to make it give up on one of these visits), and after a
    // hard reload, which bypasses the worker.
    const isolatedNow = async () => {
      await started()
      return tab.evaluate(() => ({ isolated: crossOriginIsolated, url: location.href }))
    }
    const lemon = `${site}lemon-studio/`
    for (let round = 1; round <= 3; round++) {
      await tab.goto(site)
      await tab.evaluate(async () => {
        for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister()
      })
      await tab.goto(lemon)
      assert.deepEqual(await isolatedNow(), { isolated: true, url: lemon }, `isolated again after clearing, round ${round}`)
    }
    const cdp = await context.newCDPSession(tab)
    for (let round = 1; round <= 3; round++) {
      await cdp.send('Page.reload', { ignoreCache: true })
      assert.deepEqual(await isolatedNow(), { isolated: true, url: lemon }, `isolated after hard reload ${round}`)
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    server.close()
  }
})
