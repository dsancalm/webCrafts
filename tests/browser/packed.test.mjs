// Packed apps in headless Chrome, on a site built from fake releases with a budget small enough that the build
// packs them: the files the build stored gzipped must reach the app as their original bytes, on the very first
// visit, for the page's module, a fetch() and a worker alike, without one failed request. An isolated app that
// is packed must stay cross-origin isolated.
//
//   npm run test:browser      (needs Chrome: see scripts/lib/browser.mjs)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { findBrowser } from '../../scripts/lib/browser.mjs'
import { serve } from '../../scripts/serve.mjs'
import { fakeGitHub, makeZip, tempDir } from '../helpers.mjs'

const root = join(import.meta.dirname, '..', '..')
const run = promisify(execFile)

const pad = (n) => `\n/*${'compressible padding '.repeat(Math.ceil(n / 22))}*/\n`
const DATA = 'the original bytes '.repeat(110_000) // about 2 MB
const page = '<!doctype html><html><head><meta charset="utf-8"><title>app</title><link rel="preload" href="./data.bin" as="fetch" crossorigin></head><body><script type="module" src="./main.js"></script></body></html>'
const mainJs = `
const data = await (await fetch('data.bin')).text()
const worker = await new Promise((resolve) => {
  const w = new Worker('worker.js')
  w.onmessage = (e) => resolve(e.data)
})
document.title = 'started ' + (data === 'the original bytes '.repeat(110_000)) + ' ' + worker
${pad(600 * 1024)}`
const workerJs = `postMessage('worker-ok')${pad(600 * 1024)}`

async function buildSite() {
  const zip = makeZip({ 'index.html': page, 'main.js': mainJs, 'worker.js': workerJs, 'data.bin': DATA })
  const release = (name) => [{ tag_name: 'v1', published_at: '2026-10-01T00:00:00Z', prerelease: false, assets: [{ name, state: 'uploaded', zip }] }]
  const gh = await fakeGitHub({ 'o/plain': release('plain-web.zip'), 'o/iso': release('iso-web.zip') })
  const dir = tempDir()
  const catalog = join(dir, 'apps.json')
  const app = (id, repo, extra = {}) => ({ id, name: id, repo, description: { en: id, es: id }, ...extra })
  writeFileSync(catalog, JSON.stringify({ groups: [{ id: 'g', name: { en: 'G', es: 'G' }, apps: [app('photocraft', 'o/plain'), app('lemon-studio', 'o/iso', { isolated: true })] }] }))
  const out = join(dir, 'dist')
  try {
    const env = { ...process.env, GITHUB_API_URL: gh.url, GITHUB_TOKEN: '', GITHUB_STEP_SUMMARY: '', GITHUB_ACTIONS: '' }
    await run(process.execPath, ['scripts/build.mjs', '--catalog', catalog, '--out', out, '--cache', join(dir, 'cache'), '--lock', join(dir, 'none.json'), '--budget-mb', '1'], { cwd: root, env })
  } finally {
    gh.close()
  }
  return out
}

test('packed apps get their original files back on the first visit, isolated or not', { timeout: 120_000 }, async () => {
  const executablePath = findBrowser()
  assert.ok(executablePath, 'No Chrome/Chromium found: set CHROME_PATH')
  const dist = await buildSite()
  for (const id of ['photocraft', 'lemon-studio']) {
    for (const f of ['main.js', 'worker.js', 'data.bin']) {
      assert.ok(existsSync(join(dist, id, `${f}.gz`)) && !existsSync(join(dist, id, f)), `${id}/${f} is stored packed`)
    }
  }
  assert.equal(JSON.parse(readFileSync(join(dist, 'versions.json'), 'utf8')).apps.photocraft.packed, 3)

  const { server, url: site } = await serve({ dir: dist, base: '/webCrafts/', port: 0 })
  const browser = await chromium.launch({ executablePath })
  try {
    for (const id of ['photocraft', 'lemon-studio']) {
      const context = await browser.newContext()
      const tab = await context.newPage()
      const problems = []
      tab.on('pageerror', (e) => problems.push(e.message))
      tab.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
      tab.on('requestfailed', (r) => !/ERR_ABORTED/.test(r.failure()?.errorText ?? '') && problems.push(`${r.failure()?.errorText} ${r.url()}`))
      await tab.goto(`${site}${id}/`)
      await tab.waitForFunction(() => document.title.startsWith('started'), null, { timeout: 20_000 })
      assert.equal(await tab.title(), 'started true worker-ok', `${id}: the module, fetch() and the worker got the original files`)
      if (id === 'lemon-studio') assert.equal(await tab.evaluate(() => crossOriginIsolated), true, 'the packed isolated app is still isolated')
      assert.deepEqual(problems, [], `${id}: no failed requests or errors`)
      await context.close()
    }
  } finally {
    await browser.close()
    server.close()
  }
})
