import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, buildSite, release, tempDir } from './helpers.mjs'

// The whole build against a fake GitHub: one app installed, one isolated, one without a web release, one
// hosted upstream, one whose repo is gone.
test('build.mjs installs releases and renders the dashboard', async () => {
  const page = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><script type="module" src="./main.js"></script></body></html>`
  const site = {
    releases: {
      'o/photo': [
        release('v2.0.0', { 'photo-web-2.0.0/index.html': page('Photo'), 'photo-web-2.0.0/main.js': '', 'photo-web-2.0.0/main_bg.wasm': 'w', 'photo-web-2.0.0/main_bg.wasm.gz': 'g' }, { published_at: '2026-10-02T00:00:00Z' }),
        release('v1.0.0', { 'index.html': page('Old') }, { published_at: '2026-09-01T00:00:00Z' }),
      ],
      'o/lemon': [release('v0.0.1-web.8', { 'index.html': page('Lemon'), 'main.js': '' }, { prerelease: true })],
      'o/notes': [{ tag_name: 'v1', published_at: '2026-10-03T00:00:00Z', prerelease: false, assets: [{ name: 'notes-linux.tar.gz', state: 'uploaded' }] }],
      'o/sub': [],
    },
    apps: [
      app('photocraft', 'o/photo'),
      app('lemon-studio', 'o/lemon', { isolated: true, prerelease: true }),
      app('gridcraft', 'o/notes'),
      app('soundcraft', 'o/sub', { external: 'https://o.github.io/sub/' }),
      app('figcraft', 'o/gone'),
    ],
    env: { GITHUB_REPOSITORY: 'me/webCrafts' },
  }
  const dir = tempDir()
  const out = join(dir, 'dist')
  const { stdout } = await buildSite(dir, site)
  assert.match(stdout, /photocraft: installed v2\.0\.0/)

  const versions = JSON.parse(readFileSync(join(out, 'versions.json'), 'utf8')).apps
  assert.equal(versions.photocraft.status, 'ok')
  assert.equal(versions.photocraft.tag, 'v2.0.0')
  assert.equal(versions['lemon-studio'].tag, 'v0.0.1-web.8')
  assert.equal(versions.gridcraft.status, 'missing')
  assert.equal(versions.soundcraft.status, 'external')
  assert.equal(versions.figcraft.status, 'failed')
  assert.match(versions.figcraft.error, /404/)

  assert.ok(existsSync(join(out, 'photocraft', 'main_bg.wasm')))
  assert.ok(!existsSync(join(out, 'photocraft', 'main_bg.wasm.gz')))
  assert.ok(existsSync(join(out, 'icons', 'photocraft.png')))
  assert.ok(existsSync(join(out, 'assets', 'style.css')))
  assert.ok(existsSync(join(out, '404.html')))
  assert.match(readFileSync(join(out, 'lemon-studio', 'index.html'), 'utf8'), /webcrafts-coi\.js/)
  const index = readFileSync(join(out, 'index.html'), 'utf8')
  assert.match(index, /href="photocraft\/"/)
  assert.match(index, /href="https:\/\/github.com\/me\/webCrafts"/)

  // A second build reuses the downloaded zips, and drops what's left of an old download.
  writeFileSync(join(dir, 'cache', 'photocraft-99.zip.part'), 'half a zip')
  const again = await buildSite(dir, site)
  assert.match(again.stdout, /photocraft: app-web-v2\.0\.0\.zip \(cached\)/)
  assert.ok(!existsSync(join(dir, 'cache', 'photocraft-99.zip.part')))

  // --strict turns the failed app into an error.
  await assert.rejects(buildSite(dir, { ...site, args: ['--strict'] }))
})

// Over the size budget, with files packing can't shrink, the biggest app with a hosted copy is linked to it;
// without one, it's left out.
test('build.mjs keeps the site within its size budget', async () => {
  const page = '<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body></body></html>'
  const big = (n) => randomBytes(n * 1024 * 1024)
  const dir = tempDir()
  const out = join(dir, 'dist')
  // The dashboard and icons are about 0.5 MB: 1.5 MB leaves room for the small app only.
  const { stdout } = await buildSite(dir, {
    releases: {
      'o/huge': [release('v1', { 'index.html': page, 'data.bin': big(3) })],
      'o/large': [release('v1', { 'index.html': page, 'data.bin': big(2) })],
      'o/small': [release('v1', { 'index.html': page })],
    },
    apps: [app('photocraft', 'o/huge', { external: 'https://example.com/huge/' }), app('wordcraft', 'o/large'), app('gridcraft', 'o/small')],
    args: ['--budget-mb', '1.5'],
  })
  assert.match(stdout, /Warning: photocraft v1 \(3\.0 MB\) doesn't fit .*linking to https:\/\/example\.com\/huge\//)
  const versions = JSON.parse(readFileSync(join(out, 'versions.json'), 'utf8')).apps
  assert.equal(versions.photocraft.status, 'external')
  assert.equal(versions.photocraft.reason, 'size')
  assert.equal(versions.wordcraft.status, 'too-big')
  assert.equal(versions.gridcraft.status, 'ok')
  assert.ok(!existsSync(join(out, 'photocraft')))
  assert.ok(!existsSync(join(out, 'wordcraft')))
  const index = readFileSync(join(out, 'index.html'), 'utf8')
  assert.match(index, /href="https:\/\/example\.com\/huge\/"/)
  assert.match(index, /Too big for GitHub Pages: opens a hosted copy/)
  assert.match(index, /<span class="l-en">Too big for GitHub Pages<\/span>/)
})

// Over the size budget, apps are counted packed before any is left out: here, with the big apps packed, only
// the app with a service worker of its own (which can't be packed) has to go. Then an app whose packing the
// site can do without stays as it is: as few apps as possible depend on our worker.
test('build.mjs packs apps to stay within the budget before leaving any out, and only as many as it must', async () => {
  const page = '<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body><script type="module" src="./main.js"></script></body></html>'
  const code = (n) => Buffer.alloc(n * 1024 * 1024, 'compressible wasm ')
  const dir = tempDir()
  const out = join(dir, 'dist')
  await buildSite(dir, {
    releases: {
      'o/huge': [release('v1', { 'index.html': page, 'main.js': '', 'main_bg.wasm': code(3) })],
      'o/large': [release('v1', { 'index.html': page, 'main.js': '', 'main_bg.wasm': code(2) })],
      'o/own': [release('v1', { 'index.html': page, 'main.js': "navigator.serviceWorker.register('sw.js')", 'main_bg.wasm': code(2) })],
      'o/small': [release('v1', { 'index.html': page, 'main.js': '', 'main_bg.wasm': code(0.6) })],
    },
    apps: [app('photocraft', 'o/huge'), app('wordcraft', 'o/large'), app('gridcraft', 'o/own'), app('deckcraft', 'o/small')],
    args: ['--budget-mb', '1.5'],
  })
  const versions = JSON.parse(readFileSync(join(out, 'versions.json'), 'utf8')).apps
  assert.equal(versions.photocraft.status, 'ok')
  assert.equal(versions.photocraft.packed, 1)
  assert.equal(versions.wordcraft.status, 'ok')
  assert.equal(versions.wordcraft.packed, 1)
  assert.ok(existsSync(join(out, 'photocraft', 'main_bg.wasm.gz')))
  assert.match(readFileSync(join(out, 'photocraft', 'index.html'), 'utf8'), /webcrafts-coi\.js" data-webcrafts="pack"/)
  assert.equal(versions.gridcraft.status, 'too-big')
  assert.equal(versions.deckcraft.status, 'ok')
  assert.equal(versions.deckcraft.packed, undefined, 'the small app fits unpacked')
  assert.ok(existsSync(join(out, 'deckcraft', 'main_bg.wasm')) && !existsSync(join(out, 'deckcraft', 'main_bg.wasm.gz')))
  assert.doesNotMatch(readFileSync(join(out, 'deckcraft', 'index.html'), 'utf8'), /webcrafts-coi/)
})

// update.mjs --verify checks a new release the way the deployed site may serve it: packed.
test('build.mjs --pack-all packs every app it can, whatever the budget', async () => {
  const page = '<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body><script type="module" src="./main.js"></script></body></html>'
  const dir = tempDir()
  await buildSite(dir, {
    releases: { 'o/app': [release('v1', { 'index.html': page, 'main.js': '', 'main_bg.wasm': Buffer.alloc(1024 * 1024, 'compressible wasm ') })] },
    apps: [app('photocraft', 'o/app')],
    args: ['--budget-mb', '100000', '--pack-all'],
  })
  assert.equal(JSON.parse(readFileSync(join(dir, 'dist', 'versions.json'), 'utf8')).apps.photocraft.packed, 1)
  assert.ok(existsSync(join(dir, 'dist', 'photocraft', 'main_bg.wasm.gz')))
})

const titled = (tag, date) => release(tag, { 'index.html': `<!doctype html><html><head><meta charset="utf-8"><title>${tag}</title></head><body></body></html>` }, { published_at: date })

// versions.lock.json decides the version: the pinned one, even with a newer release out; an app missing from it,
// or whose pinned release is gone, gets its newest stable release.
test('build.mjs installs the versions in versions.lock.json', async () => {
  const dir = tempDir()
  writeFileSync(join(dir, 'versions.lock.json'), JSON.stringify({ apps: { photocraft: ['v1'], gridcraft: ['v8', 'v7'] } }))
  const { stdout } = await buildSite(dir, {
    releases: {
      'o/pinned': [titled('v2', '2026-10-02T00:00:00Z'), titled('v1', '2026-09-01T00:00:00Z')],
      'o/new': [titled('v5', '2026-10-02T00:00:00Z')],
      'o/gone': [titled('v9', '2026-10-02T00:00:00Z')],
    },
    apps: [app('photocraft', 'o/pinned'), app('wordcraft', 'o/new'), app('gridcraft', 'o/gone')],
  })
  assert.match(stdout, /gridcraft: v8 from .* no longer exists; using its newest release instead/)
  const versions = JSON.parse(readFileSync(join(dir, 'dist', 'versions.json'), 'utf8')).apps
  assert.equal(versions.photocraft.tag, 'v1')
  assert.equal(versions.wordcraft.tag, 'v5')
  assert.equal(versions.gridcraft.tag, 'v9')
  assert.match(readFileSync(join(dir, 'dist', 'photocraft', 'index.html'), 'utf8'), /<title>v1<\/title>/)
})

// `pin` in apps.json wins over versions.lock.json: it is the version the update check keeps the lock on too.
test('build.mjs installs the release an app is pinned to', async () => {
  const dir = tempDir()
  writeFileSync(join(dir, 'versions.lock.json'), JSON.stringify({ apps: { photocraft: ['v3', 'v2'] } }))
  await buildSite(dir, {
    releases: { 'o/pinned': [titled('v3', '2026-10-03T00:00:00Z'), titled('v2', '2026-10-02T00:00:00Z')] },
    apps: [app('photocraft', 'o/pinned', { pin: 'v2' })],
  })
  const versions = JSON.parse(readFileSync(join(dir, 'dist', 'versions.json'), 'utf8')).apps
  assert.equal(versions.photocraft.tag, 'v2')
  assert.match(readFileSync(join(dir, 'dist', 'photocraft', 'index.html'), 'utf8'), /<title>v2<\/title>/)
})
