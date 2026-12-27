import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from './helpers.mjs'

// Runs the whole build against a fake GitHub with five apps: one that installs, an isolated one, one without a web
// release, one hosted by its project and one whose repo no longer exists.
test('build.mjs installs releases and renders the dashboard', async () => {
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
  const { stdout, versions } = await buildSite(dir, { ...site, args: ['--version=v1.2.3'] })
  assert.match(stdout, /photocraft: installed v2\.0\.0/)

  // Two apps failed, so this site is deployed but not released: it can't say that it is v1.2.3.
  assert.equal(JSON.parse(readFileSync(join(out, 'versions.json'), 'utf8')).version, undefined)
  assert.equal(versions.photocraft.status, 'ok')
  assert.equal(versions.photocraft.tag, 'v2.0.0')
  assert.equal(versions['lemon-studio'].tag, 'v0.0.1-web.8')
  assert.equal(versions.gridcraft.status, 'missing')
  assert.equal(versions.soundcraft.status, 'external')
  assert.equal(versions.figcraft.status, 'failed')
  assert.match(versions.figcraft.error, /404/)

  assert.ok(existsSync(join(out, 'photocraft', 'main_bg.wasm')))
  assert.ok(!existsSync(join(out, 'photocraft', 'main_bg.wasm.gz')))
  assert.ok(existsSync(join(out, 'icons', 'photocraft.webp')))
  assert.ok(existsSync(join(out, 'assets', 'style.css')))
  // the font that the page preloads, with its license next to it
  for (const f of ['bricolage-grotesque.woff2', 'OFL.txt']) assert.ok(existsSync(join(out, 'assets', 'fonts', f)), f)
  assert.ok(existsSync(join(out, '404.html')))
  // the licenses require their texts to be distributed with the apps, so the site includes them and the page links to
  // them
  assert.match(readFileSync(join(out, 'THIRD-PARTY-NOTICES.txt'), 'utf8'), /Permission is hereby granted/)
  assert.match(readFileSync(join(out, 'lemon-studio', 'index.html'), 'utf8'), /webcrafts-coi\.js/)
  const index = readFileSync(join(out, 'index.html'), 'utf8')
  assert.match(index, /href="photocraft\/"/)
  assert.match(index, /href="THIRD-PARTY-NOTICES\.txt"/)
  assert.match(index, /href="https:\/\/github.com\/me\/webCrafts"/)

  // A second build reuses the downloaded zips and deletes the remains of an old download.
  writeFileSync(join(dir, 'cache', 'photocraft-99.zip.part'), 'half a zip')
  const again = await buildSite(dir, site)
  assert.match(again.stdout, /photocraft: app-web-v2\.0\.0\.zip \(cached\)/)
  assert.ok(!existsSync(join(dir, 'cache', 'photocraft-99.zip.part')))

  // With --strict, a failed app or one without a web release makes the build fail.
  for (const id of ['figcraft', 'gridcraft']) await assert.rejects(buildSite(dir, { ...site, args: ['--strict', '--only', id] }))
})

// When the site is over budget and packing can't shrink its files, the biggest app with a hosted copy is replaced by a
// link to it. If there is no hosted copy, the biggest app is left out.
test('build.mjs keeps the site within its size budget', async () => {
  const big = (n) => randomBytes(n * 1024 * 1024)
  const dir = tempDir()
  const out = join(dir, 'dist')
  // The dashboard and icons are about 0.5 MB: 1.5 MB leaves room for the small app only.
  const { stdout, versions } = await buildSite(dir, {
    releases: {
      'o/huge': [release('v1', { 'index.html': page('x', ''), 'data.bin': big(3) })],
      'o/large': [release('v1', { 'index.html': page('x', ''), 'data.bin': big(2) })],
      'o/small': [release('v1', { 'index.html': page('x', '') })],
    },
    apps: [app('photocraft', 'o/huge', { external: 'https://example.com/huge/' }), app('wordcraft', 'o/large'), app('gridcraft', 'o/small')],
    args: ['--budget-mb', '1.5'],
  })
  assert.match(stdout, /Warning: photocraft v1 \(3\.0 MB\) doesn't fit .*linking to https:\/\/example\.com\/huge\//)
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

// When the site is over budget, the apps count at their packed size before any is left out. In this test, with the big
// apps packed, only the app with its own service worker, which can't be packed, has to be removed. After that, an app
// that doesn't need to be packed is left as it is, so that as few apps as possible depend on our worker.
test('build.mjs packs apps to stay within the budget before leaving any out, and only as many as it must', async () => {
  const code = (n) => Buffer.alloc(n * 1024 * 1024, 'compressible wasm ')
  const dir = tempDir()
  const out = join(dir, 'dist')
  const { versions } = await buildSite(dir, {
    releases: {
      'o/huge': [release('v1', { 'index.html': page(), 'main.js': '', 'main_bg.wasm': code(3) })],
      'o/large': [release('v1', { 'index.html': page(), 'main.js': '', 'main_bg.wasm': code(2) })],
      'o/own': [release('v1', { 'index.html': page(), 'main.js': "navigator.serviceWorker.register('sw.js')", 'main_bg.wasm': code(2) })],
      'o/small': [release('v1', { 'index.html': page(), 'main.js': '', 'main_bg.wasm': code(0.6) })],
    },
    apps: [app('photocraft', 'o/huge'), app('wordcraft', 'o/large'), app('gridcraft', 'o/own'), app('deckcraft', 'o/small')],
    args: ['--budget-mb', '1.5'],
  })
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

// update.mjs --verify checks new releases packed, because the deployed site may serve them that way.
test('build.mjs --pack-all packs every app it can, whatever the budget', async () => {
  const dir = tempDir()
  const { versions } = await buildSite(dir, {
    releases: { 'o/app': [release('v1', { 'index.html': page(), 'main.js': '', 'main_bg.wasm': Buffer.alloc(1024 * 1024, 'compressible wasm ') })] },
    apps: [app('photocraft', 'o/app')],
    args: ['--budget-mb', '100000', '--pack-all'],
  })
  assert.equal(versions.photocraft.packed, 1)
  assert.ok(existsSync(join(dir, 'dist', 'photocraft', 'main_bg.wasm.gz')))
})

const titled = (tag, date) => release(tag, { 'index.html': page(tag, '') }, { published_at: date })

// versions.lock.json sets the version of each app, even when there is a newer release. An app that isn't in the file,
// or whose locked release no longer exists, gets its newest stable release.
test('build.mjs installs the versions in versions.lock.json', async () => {
  const dir = tempDir()
  writeFileSync(join(dir, 'versions.lock.json'), JSON.stringify({ apps: { photocraft: ['v1'], gridcraft: ['v8', 'v7'] } }))
  const { stdout, versions } = await buildSite(dir, {
    releases: {
      'o/locked': [titled('v2', '2026-10-02T00:00:00Z'), titled('v1', '2026-09-01T00:00:00Z')],
      'o/new': [titled('v5', '2026-10-02T00:00:00Z')],
      'o/gone': [titled('v9', '2026-10-02T00:00:00Z')],
    },
    apps: [app('photocraft', 'o/locked'), app('wordcraft', 'o/new'), app('gridcraft', 'o/gone')],
  })
  assert.match(stdout, /gridcraft: v8 from .* no longer exists; using its newest release instead/)
  assert.equal(versions.photocraft.tag, 'v1')
  assert.equal(versions.wordcraft.tag, 'v5')
  assert.equal(versions.gridcraft.tag, 'v9')
  assert.match(readFileSync(join(dir, 'dist', 'photocraft', 'index.html'), 'utf8'), /<title>v1<\/title>/)
})

// `pin` in apps.json takes priority over versions.lock.json. The update check also keeps the lock on that version.
test('build.mjs installs the release an app is pinned to', async () => {
  const dir = tempDir()
  writeFileSync(join(dir, 'versions.lock.json'), JSON.stringify({ apps: { photocraft: ['v3', 'v2'] } }))
  const { versions } = await buildSite(dir, {
    releases: { 'o/pinned': [titled('v3', '2026-10-03T00:00:00Z'), titled('v2', '2026-10-02T00:00:00Z')] },
    apps: [app('photocraft', 'o/pinned', { pin: 'v2' })],
    args: ['--version=v1.2.3'],
  })
  assert.equal(versions.photocraft.tag, 'v2')
  // Every app was installed, so the site has its version, which release.mjs compares with the tag.
  assert.equal(JSON.parse(readFileSync(join(dir, 'dist', 'versions.json'), 'utf8')).version, 'v1.2.3')
  assert.match(readFileSync(join(dir, 'dist', 'photocraft', 'index.html'), 'utf8'), /<title>v2<\/title>/)
})
