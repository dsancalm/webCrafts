import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { KEEP, promote, readLock, writeLock } from '../scripts/lib/lock.mjs'
import { fakeGitHub, tempDir } from './helpers.mjs'

const root = join(import.meta.dirname, '..')
const run = promisify(execFile)

// The catalog update.mjs tests share: photocraft and wordcraft follow their releases, ghost is pinned.
const writeCatalog = (file, apps) => writeFileSync(file, JSON.stringify({ groups: [{ id: 'g', name: { en: 'G' }, apps }] }))
const app = (id, name, repo, extra = {}) => ({ id, name, repo, description: { en: id }, ...extra })
const webRelease = (tag, date, name) => ({ tag_name: tag, published_at: date, prerelease: false, assets: [{ name, state: 'uploaded' }] })

test('promote puts the new tag first, keeps 3 and never repeats one', () => {
  const lock = { apps: { a: ['v3', 'v2', 'v1'] } }
  promote(lock, 'a', 'v4')
  assert.deepEqual(lock.apps.a, ['v4', 'v3', 'v2'])
  assert.equal(lock.apps.a.length, KEEP)
  promote(lock, 'a', 'v2')
  assert.deepEqual(lock.apps.a, ['v2', 'v4', 'v3'])
  promote(lock, 'b', 'v1')
  assert.deepEqual(lock.apps.b, ['v1'])
})

test('writeLock writes one app per line in catalog order, and readLock reads it back', () => {
  const file = join(tempDir(), 'versions.lock.json')
  assert.deepEqual(readLock(file), { apps: {} })
  writeLock(file, { apps: { b: ['v2', 'v1'], a: ['v1'] } }, ['a', 'b'])
  const text = readFileSync(file, 'utf8')
  assert.match(text, /\n {4}"a": \["v1"\],\n {4}"b": \["v2","v1"\]\n/)
  assert.deepEqual(readLock(file).apps, { a: ['v1'], b: ['v2', 'v1'] })
})

test('update.mjs moves apps to their newest stable release, and only reports a change when there is one', async () => {
  const release = (tag, date, prerelease = false) => ({ tag_name: tag, published_at: date, prerelease, assets: [{ name: `x-web-${tag}.zip`, state: 'uploaded' }] })
  const gh = await fakeGitHub({
    'o/photo': [release('v4', '2026-10-03T00:00:00Z', true), release('v3', '2026-10-02T00:00:00Z'), release('v2', '2026-09-01T00:00:00Z')],
    'o/word': [release('v1', '2026-09-01T00:00:00Z')],
    'o/lemon': [release('web.9', '2026-10-03T00:00:00Z', true), release('web.8', '2026-09-03T00:00:00Z', true)],
    'o/grid': [release('nightly', '2026-10-03T00:00:00Z', true)],
  })
  const dir = tempDir()
  const catalog = join(dir, 'apps.json')
  const app = (id, name, repo, extra = {}) => ({ id, name, repo, description: { en: id }, ...extra })
  writeFileSync(
    catalog,
    JSON.stringify({
      groups: [
        {
          id: 'g',
          name: { en: 'G' },
          apps: [
            app('photocraft', 'PhotoCraft', 'o/photo'),
            app('wordcraft', 'WordCraft', 'o/word'),
            app('lemon-studio', 'Lemon Studio', 'o/lemon', { prerelease: true }),
            app('gridcraft', 'GridCraft', 'o/grid'),
          ],
        },
      ],
    }),
  )
  const lock = join(dir, 'versions.lock.json')
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v2', 'v1', 'v0'], wordcraft: ['v1'], 'lemon-studio': ['web.8'], gridcraft: ['v1'], removed: ['v1'] } }))
  const output = join(dir, 'output')
  const message = join(dir, 'message.txt')
  const env = { ...process.env, GITHUB_API_URL: gh.url, GITHUB_TOKEN: '', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '' }
  const args = ['scripts/update.mjs', '--catalog', catalog, '--lock', lock, '--message-file', message]
  try {
    writeFileSync(output, '')
    await run(process.execPath, args, { cwd: root, env })
    assert.deepEqual(readLock(lock).apps, {
      photocraft: ['v3', 'v2', 'v1'], // the stable one, not the newer pre-release; 3 kept
      wordcraft: ['v1'], // up to date
      'lemon-studio': ['web.9', 'web.8'], // follows pre-releases
      gridcraft: ['v1'], // no stable release: untouched
    })
    assert.equal(readFileSync(output, 'utf8'), 'changed=true\ncommit=true\n')
    assert.equal(readFileSync(message, 'utf8'), 'Update PhotoCraft v2 → v3, Lemon Studio web.8 → web.9\n')

    // Nothing new: no change, no commit, the file untouched.
    const before = readFileSync(lock, 'utf8')
    writeFileSync(output, '')
    const { stdout } = await run(process.execPath, args, { cwd: root, env })
    assert.match(stdout, /No app has a new release: nothing to deploy\./)
    assert.equal(readFileSync(output, 'utf8'), 'changed=false\ncommit=false\n')
    assert.equal(readFileSync(lock, 'utf8'), before)
  } finally {
    gh.close()
  }
})

test('pin keeps an app on its tag, whatever its newest release is', async () => {
  const gh = await fakeGitHub({
    'o/photo': [webRelease('v2', '2026-10-03T00:00:00Z', 'photo-web-2.zip'), webRelease('v1', '2026-10-01T00:00:00Z', 'photo-web-1.zip')],
  })
  const dir = tempDir()
  const catalog = join(dir, 'apps.json')
  const lock = join(dir, 'versions.lock.json')
  writeCatalog(catalog, [app('photocraft', 'PhotoCraft', 'o/photo', { pin: 'v1' })])
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1', 'v0'] } }))
  const output = join(dir, 'output')
  const message = join(dir, 'message.txt')
  const env = { ...process.env, GITHUB_API_URL: gh.url, GITHUB_TOKEN: '', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '' }
  const args = ['scripts/update.mjs', '--catalog', catalog, '--lock', lock, '--message-file', message]
  try {
    writeFileSync(output, '')
    const { stdout } = await run(process.execPath, args, { cwd: root, env })
    assert.match(stdout, /photocraft: pinned at v1/)
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v1', 'v0'] })
    assert.equal(readFileSync(output, 'utf8'), 'changed=false\ncommit=false\n')

    // Moving the pin moves the lock: it commits (no deploy: the pin shipped with the commit).
    writeCatalog(catalog, [app('photocraft', 'PhotoCraft', 'o/photo', { pin: 'v2' })])
    writeFileSync(output, '')
    await run(process.execPath, args, { cwd: root, env })
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v2', 'v1', 'v0'] })
    assert.equal(readFileSync(output, 'utf8'), 'changed=false\ncommit=true\n')
    assert.equal(readFileSync(message, 'utf8'), 'Pin PhotoCraft v2\n')
  } finally {
    gh.close()
  }
})

// A copy of scripts/ with stub build.mjs and smoke.mjs: the wiring of --verify (trial build, Chrome check,
// rollback of what fails, reporting) without downloads or a browser.
function stubScripts() {
  const dir = join(tempDir(), 'scripts')
  cpSync(join(root, 'scripts'), dir, { recursive: true })
  writeFileSync(
    join(dir, 'build.mjs'),
    `import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const args = process.argv.slice(2)
const arg = (n) => args[args.indexOf(n) + 1]
const ids = arg('--only').split(',')
// The deployed site may serve a release packed: the trial has to check it that way.
if (!args.includes('--pack-all')) throw new Error('the trial build must pack every app it can (--pack-all)')
const fail = new Set((process.env.STUB_BUILD_FAIL ?? '').split(',').filter(Boolean))
mkdirSync(arg('--out'), { recursive: true })
const apps = Object.fromEntries(ids.map((id) => [id, fail.has(id) ? { status: 'failed', error: 'the zip has no index.html' } : { status: 'ok' }]))
writeFileSync(join(arg('--out'), 'versions.json'), JSON.stringify({ apps }))
process.exitCode = fail.size ? 1 : 0
`,
  )
  writeFileSync(
    join(dir, 'smoke.mjs'),
    `import { writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const arg = (n) => args[args.indexOf(n) + 1]
if (!args.includes('--catalog')) throw new Error('smoke.mjs needs --catalog to know which apps are isolated')
const ids = arg('--only').split(',')
const fail = new Set((process.env.STUB_SMOKE_FAIL ?? '').split(',').filter(Boolean))
const apps = Object.fromEntries(ids.map((id) => [id, fail.has(id) ? { ok: false, problems: [id + ': panicked at src/lib.rs:1'] } : { ok: true, problems: [] }]))
writeFileSync(arg('--report'), JSON.stringify({ apps }))
process.exitCode = fail.size ? 1 : 0
`,
  )
  return join(dir, 'update.mjs')
}

test('update.mjs --verify holds back releases that fail the trial build or Chrome, and promotes the rest', async () => {
  const gh = await fakeGitHub({
    'o/photo': [webRelease('v2', '2026-10-03T00:00:00Z', 'photo-web-2.zip'), webRelease('v1', '2026-10-01T00:00:00Z', 'photo-web-1.zip')],
    'o/word': [webRelease('v2', '2026-10-03T00:00:00Z', 'word-web-2.zip'), webRelease('v1', '2026-10-01T00:00:00Z', 'word-web-1.zip')],
    'o/new': [webRelease('v2', '2026-10-03T00:00:00Z', 'new-web-2.zip')],
  })
  const dir = tempDir()
  const catalog = join(dir, 'apps.json')
  const lock = join(dir, 'versions.lock.json')
  writeCatalog(catalog, [app('photocraft', 'PhotoCraft', 'o/photo'), app('wordcraft', 'WordCraft', 'o/word'), app('newapp', 'NewApp', 'o/new')])
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1'], wordcraft: ['v1'] } }))
  const output = join(dir, 'output')
  const summary = join(dir, 'summary.md')
  const message = join(dir, 'message.txt')
  const update = stubScripts()
  const env = {
    ...process.env,
    GITHUB_API_URL: gh.url,
    GITHUB_TOKEN: '',
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    STUB_BUILD_FAIL: 'wordcraft',
    STUB_SMOKE_FAIL: 'photocraft,newapp',
  }
  try {
    writeFileSync(output, '')
    const { stderr } = await run(process.execPath, [update, '--verify', '--catalog', catalog, '--lock', lock, '--message-file', message], { cwd: root, env })
    // WordCraft's new release doesn't install; PhotoCraft's panics in Chrome: both stay on v1.
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v1'], wordcraft: ['v1'], newapp: ['v2'] })
    assert.match(stderr, /wordcraft: v2 doesn't install: the zip has no index\.html; staying on v1/)
    assert.match(stderr, /photocraft: v2 fails in Chrome: panicked at src\/lib\.rs:1; staying on v1/)
    // NewApp has no earlier version to stay on, so it goes in with a warning.
    assert.match(stderr, /newapp: v2 fails in Chrome: panicked at src\/lib\.rs:1 and there is no earlier version/)
    assert.equal(readFileSync(output, 'utf8'), 'changed=true\ncommit=true\n')
    assert.equal(readFileSync(message, 'utf8'), 'Update NewApp v2\n')
    const lines = readFileSync(summary, 'utf8')
    assert.match(lines, /### New releases\n\n- NewApp v2/)
    assert.match(lines, /### Held back.*\n\n- PhotoCraft v2: fails in Chrome: panicked at src\/lib\.rs:1; stays on v1/)
    assert.match(lines, /- WordCraft v2: doesn't install: the zip has no index\.html; stays on v1/)
    assert.ok(!lines.includes('### webCrafts build'), 'the trial build does not write to this run\'s summary')

    // Everything passes: all promoted.
    writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1'], wordcraft: ['v1'] } }))
    writeFileSync(output, '')
    await run(process.execPath, [update, '--verify', '--catalog', catalog, '--lock', lock, '--message-file', message], {
      cwd: root,
      env: { ...env, STUB_BUILD_FAIL: '', STUB_SMOKE_FAIL: '' },
    })
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v2', 'v1'], wordcraft: ['v2', 'v1'], newapp: ['v2'] })
    assert.equal(readFileSync(message, 'utf8'), 'Update PhotoCraft v1 → v2, WordCraft v1 → v2, NewApp v2\n')
  } finally {
    gh.close()
  }
})
