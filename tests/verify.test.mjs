import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCatalog } from '../scripts/lib/catalog.mjs'
import { rejectedUpdates } from '../scripts/lib/verify.mjs'

test('rejectedUpdates holds back apps that did not install or failed in Chrome, with the reason', () => {
  const built = {
    good: { status: 'ok' },
    crash: { status: 'ok' },
    blank: { status: 'ok' },
    broken: { status: 'failed', error: 'the zip has no index.html' },
    big: { status: 'too-big', error: 'v2 is 500 MB: over the site\'s size budget' },
    missing: undefined,
  }
  const smoke = {
    good: { ok: true, problems: [] },
    crash: { ok: false, problems: ['crash: panicked at src/lib.rs:1'] },
    blank: { ok: false, problems: [] },
  }
  const rejected = rejectedUpdates(['good', 'broken', 'big', 'missing', 'crash', 'blank', 'unopened'], built, smoke)
  assert.deepEqual([...rejected.keys()].sort(), ['big', 'blank', 'broken', 'crash', 'missing', 'unopened'])
  assert.equal(rejected.get('broken'), "doesn't install: the zip has no index.html")
  assert.equal(rejected.get('crash'), 'fails in Chrome: panicked at src/lib.rs:1')
  assert.equal(rejected.get('blank'), 'fails in Chrome')
  assert.equal(rejected.get('missing'), "doesn't install")
  assert.match(rejected.get('big'), /^doesn't install: v2 is 500 MB/)
})

test('without a smoke report only the build counts', () => {
  const built = { good: { status: 'ok' }, broken: { status: 'failed' } }
  assert.deepEqual([...rejectedUpdates(['good', 'broken'], built, null).keys()], ['broken'])
})

test('pin must be a release tag', () => {
  const app = (extra) => ({ groups: [{ id: 'g', name: { en: 'G' }, apps: [{ id: 'a', name: 'A', repo: 'o/a', description: { en: 'A' }, ...extra }] }] })
  assert.equal(parseCatalog(app({ pin: 'v1.2.3' })).apps[0].pin, 'v1.2.3')
  assert.throws(() => parseCatalog(app({ pin: true })), /pin must be a release tag/)
  assert.throws(() => parseCatalog(app({ pin: '' })), /pin must be a release tag/)
})
