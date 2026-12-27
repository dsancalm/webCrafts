import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { promote, readLock, stayOn, writeLock } from '../scripts/lib/lock.mjs'
import { app, fakeGitHub, tempDir, writeCatalog } from './helpers.mjs'

const root = join(import.meta.dirname, '..')
const run = promisify(execFile)
const webRelease = (tag, date, name) => ({ tag_name: tag, published_at: date, prerelease: false, assets: [{ name, state: 'uploaded' }] })

// Runs `script` on <dir>/apps.json and <dir>/versions.lock.json against the fake GitHub `gh`, with the commit
// message going to <dir>/message.txt. Resolves to its { stdout, stderr }.
function runUpdate(dir, gh, { script = 'scripts/update.mjs', args = [], env = {} } = {}) {
  return run(
    process.execPath,
    [script, '--catalog', join(dir, 'apps.json'), '--lock', join(dir, 'versions.lock.json'), '--message-file', join(dir, 'message.txt'), ...args],
    { cwd: root, env: { ...process.env, GITHUB_API_URL: gh.url, GITHUB_RAW_URL: `${gh.url}/raw`, GITHUB_TOKEN: '', GITHUB_STEP_SUMMARY: '', ...env } },
  )
}

test('promote puts the new tag first, keeps 3 and never repeats one', () => {
  const lock = { apps: { a: ['v3', 'v2', 'v1'] } }
  promote(lock, 'a', 'v4')
  assert.deepEqual(lock.apps.a, ['v4', 'v3', 'v2'])
  promote(lock, 'a', 'v2')
  assert.deepEqual(lock.apps.a, ['v2', 'v4', 'v3'])
  promote(lock, 'b', 'v1')
  assert.deepEqual(lock.apps.b, ['v1'])
})

test('an app that cannot move stays on the pending version only while that is still a step forward', () => {
  assert.equal(stayOn({}, ['v1', 'v0'], ['v2', 'v1', 'v0']), 'v2')
  assert.equal(stayOn({}, undefined, ['v1']), 'v1') // new in the catalog
  assert.equal(stayOn({}, ['v1'], undefined), 'v1')
  assert.equal(stayOn({}, undefined, undefined), undefined)
  assert.equal(stayOn({}, ['v3', 'v1'], ['v2', 'v1']), 'v3') // the default branch moved on without it
  assert.equal(stayOn({ skipTags: ['v2'] }, ['v1'], ['v2', 'v1']), 'v1') // no longer wanted
  assert.equal(stayOn({}, ['v2', 'v1'], ['v1', 'v2']), 'v2') // from a pin that was taken out
  assert.equal(stayOn({ skipTags: ['v2'] }, ['v2', 'v1'], ['v1', 'v2']), 'v1') // back from a release that turned out bad
})

test('writeLock writes one app per line in catalog order, and readLock reads it back', () => {
  const file = join(tempDir(), 'versions.lock.json')
  assert.deepEqual(readLock(file), { apps: {} })
  writeLock(file, { apps: { b: ['v2', 'v1'], a: ['v1'] } }, ['a', 'b'])
  const text = readFileSync(file, 'utf8')
  assert.match(text, /\n {4}"a": \["v1"\],\n {4}"b": \["v2","v1"\]\n/)
  assert.deepEqual(readLock(file).apps, { a: ['v1'], b: ['v2', 'v1'] })
})

test('update.mjs moves apps to their newest stable release, and leaves everything as it is when there is none', async () => {
  const release = (tag, date, prerelease = false) => ({ tag_name: tag, published_at: date, prerelease, assets: [{ name: `x-web-${tag}.zip`, state: 'uploaded' }] })
  const gh = await fakeGitHub({
    'o/photo': [release('v4', '2026-10-03T00:00:00Z', true), release('v3', '2026-10-02T00:00:00Z'), release('v2', '2026-09-01T00:00:00Z')],
    'o/word': [release('v1', '2026-09-01T00:00:00Z')],
    'o/lemon': [release('web.9', '2026-10-03T00:00:00Z', true), release('web.8', '2026-09-03T00:00:00Z', true)],
    'o/grid': [release('nightly', '2026-10-03T00:00:00Z', true)],
  })
  const dir = tempDir()
  const lock = join(dir, 'versions.lock.json')
  writeCatalog(join(dir, 'apps.json'), [
    app('photocraft', 'o/photo', { name: 'PhotoCraft' }),
    app('wordcraft', 'o/word', { name: 'WordCraft' }),
    app('lemon-studio', 'o/lemon', { name: 'Lemon Studio', prerelease: true }),
    app('gridcraft', 'o/grid', { name: 'GridCraft' }),
  ])
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v2', 'v1', 'v0'], wordcraft: ['v1'], 'lemon-studio': ['web.8'], gridcraft: ['v1'], removed: ['v1'] } }))
  try {
    await runUpdate(dir, gh)
    assert.deepEqual(readLock(lock).apps, {
      photocraft: ['v3', 'v2', 'v1'], // the stable one, not the newer pre-release; 3 kept
      wordcraft: ['v1'], // up to date
      'lemon-studio': ['web.9', 'web.8'], // follows pre-releases
      gridcraft: ['v1'], // no stable release: untouched
    })
    assert.equal(readFileSync(join(dir, 'message.txt'), 'utf8'), 'Update PhotoCraft v2 → v3, Lemon Studio web.8 → web.9\n')

    // Nothing new: no commit message, the file untouched.
    const before = readFileSync(lock, 'utf8')
    rmSync(join(dir, 'message.txt'))
    const { stdout } = await runUpdate(dir, gh)
    assert.match(stdout, /No app has a new release: nothing to update\./)
    assert.ok(!existsSync(join(dir, 'message.txt')))
    assert.equal(readFileSync(lock, 'utf8'), before)
  } finally {
    gh.close()
  }
})

// The site can't hand out a version without its license, and one app's problem is no reason to stop the others.
test('a release whose license the project does not accept is held back, and the other apps still move', async () => {
  const gh = await fakeGitHub({
    'o/photo': [{ ...webRelease('v2', '2026-10-03T00:00:00Z', 'photo-web-2.zip'), files: { 'Cargo.toml': 'license = "BUSL-1.1"\n', LICENSE: 'Business Source License' } }],
    'o/word': [webRelease('v2', '2026-10-03T00:00:00Z', 'word-web-2.zip')],
    'o/new': [{ ...webRelease('v1', '2026-10-03T00:00:00Z', 'new-web-1.zip'), files: { 'Cargo.toml': 'license = "MIT"\n' } }],
  })
  const dir = tempDir()
  const lock = join(dir, 'versions.lock.json')
  const summary = join(dir, 'summary.md')
  writeCatalog(join(dir, 'apps.json'), [app('photocraft', 'o/photo', { name: 'PhotoCraft' }), app('wordcraft', 'o/word', { name: 'WordCraft' }), app('newapp', 'o/new')])
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1'], wordcraft: ['v1'] } }))
  try {
    const { stderr } = await runUpdate(dir, gh, { env: { GITHUB_STEP_SUMMARY: summary } })
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v1'], wordcraft: ['v2', 'v1'] })
    assert.match(stderr, /photocraft: v2 its license is BUSL-1\.1, not one the project accepts; staying on v1/)
    assert.match(readFileSync(summary, 'utf8'), /- newapp v1: its repository has no text of its license, MIT; stays on nothing/)
  } finally {
    gh.close()
  }
})

test('pin keeps an app on its tag, whatever its newest release is', async () => {
  const gh = await fakeGitHub({
    'o/photo': [webRelease('v2', '2026-10-03T00:00:00Z', 'photo-web-2.zip'), webRelease('v1', '2026-10-01T00:00:00Z', 'photo-web-1.zip')],
  })
  const dir = tempDir()
  const lock = join(dir, 'versions.lock.json')
  writeCatalog(join(dir, 'apps.json'), [app('photocraft', 'o/photo', { name: 'PhotoCraft', pin: 'v1' })])
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1', 'v0'] } }))
  try {
    const { stdout } = await runUpdate(dir, gh)
    assert.match(stdout, /photocraft: pinned at v1/)
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v1', 'v0'] })

    // Moving the pin moves the lock.
    writeCatalog(join(dir, 'apps.json'), [app('photocraft', 'o/photo', { name: 'PhotoCraft', pin: 'v2' })])
    await runUpdate(dir, gh)
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v2', 'v1', 'v0'] })
    assert.equal(readFileSync(join(dir, 'message.txt'), 'utf8'), 'Pin PhotoCraft v2\n')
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
    `import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// Like the real build: it reports to the run it's in.
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### webCrafts build\\n')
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
  const lock = join(dir, 'versions.lock.json')
  const summary = join(dir, 'summary.md')
  writeCatalog(join(dir, 'apps.json'), [
    app('photocraft', 'o/photo', { name: 'PhotoCraft' }),
    app('wordcraft', 'o/word', { name: 'WordCraft' }),
    app('newapp', 'o/new', { name: 'NewApp' }),
  ])
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1'], wordcraft: ['v1'] } }))
  const script = stubScripts()
  const verify = (fails) =>
    runUpdate(dir, gh, { script, args: ['--verify'], env: { GITHUB_STEP_SUMMARY: summary, STUB_BUILD_FAIL: '', STUB_SMOKE_FAIL: '', ...fails } })
  try {
    const { stderr } = await verify({ STUB_BUILD_FAIL: 'wordcraft', STUB_SMOKE_FAIL: 'photocraft,newapp' })
    // WordCraft's new release doesn't install; PhotoCraft's panics in Chrome: both stay on v1.
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v1'], wordcraft: ['v1'], newapp: ['v2'] })
    assert.match(stderr, /wordcraft: v2 doesn't install: the zip has no index\.html; staying on v1/)
    assert.match(stderr, /photocraft: v2 fails in Chrome: panicked at src\/lib\.rs:1; staying on v1/)
    // NewApp has no earlier version to stay on, so it goes in with a warning.
    assert.match(stderr, /newapp: v2 fails in Chrome: panicked at src\/lib\.rs:1 and there is no earlier version/)
    assert.equal(readFileSync(join(dir, 'message.txt'), 'utf8'), 'Update NewApp v2\n')
    const lines = readFileSync(summary, 'utf8')
    assert.match(lines, /### New releases\n\n- NewApp v2/)
    assert.match(lines, /### Held back.*\n\n- PhotoCraft v2: fails in Chrome: panicked at src\/lib\.rs:1; stays on v1/)
    assert.match(lines, /- WordCraft v2: doesn't install: the zip has no index\.html; stays on v1/)
    assert.ok(!lines.includes('### webCrafts build'), 'the trial build does not write to this run\'s summary')

    // Everything passes: all promoted.
    writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1'], wordcraft: ['v1'] } }))
    await verify({})
    assert.deepEqual(readLock(lock).apps, { photocraft: ['v2', 'v1'], wordcraft: ['v2', 'v1'], newapp: ['v2'] })
    assert.equal(readFileSync(join(dir, 'message.txt'), 'utf8'), 'Update PhotoCraft v1 → v2, WordCraft v1 → v2, NewApp v2\n')

    // Every new release held back: nothing to update, but there were new releases, and the summary says so.
    writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1'], wordcraft: ['v1'], newapp: ['v2'] } }))
    writeFileSync(summary, '')
    const held = await verify({ STUB_SMOKE_FAIL: 'photocraft,wordcraft' })
    assert.doesNotMatch(held.stdout, /No app has a new release/)
    assert.match(readFileSync(summary, 'utf8'), /### Held back[^]*- WordCraft v2: [^\n]*; stays on v1\n\nNothing to update\.\n$/)
  } finally {
    gh.close()
  }
})

// The daily pull request is made anew from the default branch: without this, a bad day would close it or take apps out.
test('an app whose lookup or check fails today stays on the version that waits to be merged', async () => {
  const newer = (repo) => [webRelease('v3', '2026-10-05T00:00:00Z', `${repo}-web-3.zip`), webRelease('v2', '2026-10-03T00:00:00Z', `${repo}-web-2.zip`)]
  const gh = await fakeGitHub({ 'o/photo': newer('photo'), 'o/word': newer('word').slice(1), 'o/grid': [newer('grid')[1], webRelease('v1', '2026-10-01T00:00:00Z', 'grid-web-1.zip')], 'o/other': newer('other') }) // o/gone isn't there: its lookup fails
  const dir = tempDir()
  const lock = join(dir, 'versions.lock.json')
  const pending = join(dir, 'pending.json')
  writeCatalog(join(dir, 'apps.json'), [
    app('photocraft', 'o/photo', { name: 'PhotoCraft' }),
    app('wordcraft', 'o/word', { name: 'WordCraft' }),
    app('gone', 'o/gone', { name: 'Gone' }),
    app('ahead', 'o/gone', { name: 'Ahead' }),
    app('gridcraft', 'o/grid', { name: 'GridCraft', skipTags: ['v2'] }),
    app('other', 'o/other', { name: 'Other' }),
  ])
  writeFileSync(lock, JSON.stringify({ apps: { photocraft: ['v1'], wordcraft: ['v1'], gone: ['v1'], ahead: ['v3', 'v1'], gridcraft: ['v1'], other: ['v1'] } }))
  writeFileSync(pending, JSON.stringify({ apps: { photocraft: ['v2', 'v1'], wordcraft: ['v2', 'v1'], gone: ['v2', 'v1'], ahead: ['v2', 'v1'], gridcraft: ['v2', 'v1'], other: ['v1'] } }))
  try {
    await runUpdate(dir, gh, { script: stubScripts(), args: ['--verify', '--pending', pending], env: { STUB_BUILD_FAIL: '', STUB_SMOKE_FAIL: 'photocraft,wordcraft,other' } })
    assert.deepEqual(readLock(lock).apps, {
      photocraft: ['v2', 'v1'], // v3 fails: the pending v2 stays
      wordcraft: ['v2', 'v1'], // the pending release itself fails today
      gone: ['v2', 'v1'],
      ahead: ['v3', 'v1'], // the default branch went past the pending version meanwhile
      gridcraft: ['v1'], // the pending release is no longer wanted
      other: ['v1'], // nothing pending
    })
    assert.equal(readFileSync(join(dir, 'message.txt'), 'utf8'), 'Update PhotoCraft v1 → v2, WordCraft v1 → v2, Gone v1 → v2\n')
  } finally {
    gh.close()
  }
})
