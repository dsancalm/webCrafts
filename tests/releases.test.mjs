import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ASSET, pickRelease, resolveRelease } from '../scripts/lib/releases.mjs'

const release = (tag, date, names, extra = {}) => ({
  tag_name: tag,
  published_at: date,
  draft: false,
  prerelease: false,
  assets: names.map((name) => ({ name, state: 'uploaded' })),
  ...extra,
})

test('the default asset pattern matches the web zips of the catalog apps', () => {
  const re = new RegExp(DEFAULT_ASSET, 'i')
  for (const name of ['photocraft-web-0.10.0.zip', 'mailcraft-0.1.1-web.zip', 'lemon-studio-web.zip', 'honeydew-web-0.1.9.zip', 'solidcraft-web-0.16.1.zip', 'solvecraft-v0.1.1-web.zip']) {
    assert.ok(re.test(name), name)
  }
  for (const name of ['photocraft-0.10.0-linux-x86_64.tar.gz', 'honeydew-sounds.zip', 'photocraft-0.10.0-windows-portable.zip', 'webview-1.0.zip', 'photocraft-web-0.10.0.zip.sha256']) {
    assert.ok(!re.test(name), name)
  }
})

test('picks the newest full release that has a web zip', () => {
  const releases = [
    release('v3', '2026-03-01T00:00:00Z', ['app-linux.tar.gz']),
    release('v2', '2026-02-01T00:00:00Z', ['app-web-2.zip']),
    release('v1', '2026-01-01T00:00:00Z', ['app-web-1.zip']),
  ]
  const pick = pickRelease(releases, {})
  assert.equal(pick.release.tag_name, 'v2')
  assert.equal(pick.asset.name, 'app-web-2.zip')
})

test('full releases win over newer pre-releases; drafts never count', () => {
  const releases = [
    release('nightly', '2026-05-01T00:00:00Z', ['app-web-n.zip'], { prerelease: true }),
    release('draft', '2026-06-01T00:00:00Z', ['app-web-d.zip'], { draft: true }),
    release('v1', '2026-01-01T00:00:00Z', ['app-web-1.zip']),
  ]
  assert.equal(pickRelease(releases, {}).release.tag_name, 'v1')
})

test('only stable releases count, unless the app follows pre-releases', () => {
  const onlyPre = [
    release('web.7', '2026-04-01T00:00:00Z', ['lemon-studio-web.zip'], { prerelease: true }),
    release('web.8', '2026-05-01T00:00:00Z', ['lemon-studio-web.zip'], { prerelease: true }),
  ]
  assert.equal(pickRelease(onlyPre, {}), null)
  assert.equal(pickRelease(onlyPre, { prerelease: true }).release.tag_name, 'web.8')
  const mixed = [
    release('nightly', '2026-05-01T00:00:00Z', ['app-web-n.zip'], { prerelease: true }),
    release('v1', '2026-01-01T00:00:00Z', ['app-web-1.zip']),
  ]
  assert.equal(pickRelease(mixed, {}).release.tag_name, 'v1')
  assert.equal(pickRelease(mixed, { prerelease: true }).release.tag_name, 'nightly')
})

test('honors a custom asset pattern and skips half-uploaded assets', () => {
  const releases = [
    release('v2', '2026-02-01T00:00:00Z', ['site.zip'], { assets: [{ name: 'site.zip', state: 'open' }] }),
    release('v1', '2026-01-01T00:00:00Z', ['site.zip', 'app-web-1.zip']),
  ]
  const pick = pickRelease(releases, { asset: '^site\\.zip$' })
  assert.equal(pick.release.tag_name, 'v1')
  assert.equal(pick.asset.name, 'site.zip')
})

test('skipTags passes over broken releases', () => {
  const releases = [
    release('v0.8.0', '2026-10-15T00:00:00Z', ['deck-web-0.8.0.zip']),
    release('v0.7.0', '2026-09-15T00:00:00Z', ['deck-web-0.7.0.zip']),
  ]
  assert.equal(pickRelease(releases, { skipTags: ['v0.8.0'] }).release.tag_name, 'v0.7.0')
  assert.equal(pickRelease(releases, { skipTags: ['v0.9.0'] }).release.tag_name, 'v0.8.0')
})

test('no web zip anywhere gives null', () => {
  assert.equal(pickRelease([release('v1', '2026-01-01T00:00:00Z', ['app.msi'])], {}), null)
  assert.equal(pickRelease([], {}), null)
})

// A stand-in for lib/github.mjs over a list of releases per repo.
const fakeGitHub = (repos) => ({
  getRelease: async (repo, tag) => {
    const r = repos[repo]?.find((x) => x.tag_name === tag)
    if (!r) throw new Error(`GitHub API 404 for repos/${repo}/releases/tags/${tag}: Not Found`)
    return r
  },
  listReleases: async (repo) => repos[repo] ?? [],
})

test('resolveRelease installs the locked tag, or the pinned one over it', async () => {
  const gh = fakeGitHub({
    'o/a': [release('v3', '2026-03-01T00:00:00Z', ['a-web-3.zip']), release('v2', '2026-02-01T00:00:00Z', ['a-web-2.zip']), release('v1', '2026-01-01T00:00:00Z', ['a-web-1.zip'])],
  })
  const lock = { apps: { a: ['v2', 'v1'] } }
  const locked = await resolveRelease({ id: 'a', repo: 'o/a' }, lock, gh)
  assert.equal(locked.release.tag_name, 'v2')
  assert.equal(locked.asset.name, 'a-web-2.zip')
  assert.equal(locked.warning, undefined)
  const pinned = await resolveRelease({ id: 'a', repo: 'o/a', pin: 'v1' }, lock, gh)
  assert.equal(pinned.release.tag_name, 'v1')
})

test('resolveRelease falls back to the newest release, and says why', async () => {
  const gh = fakeGitHub({
    'o/a': [release('v3', '2026-03-01T00:00:00Z', ['a-web-3.zip']), release('v2', '2026-02-01T00:00:00Z', ['a-linux.tar.gz'])],
  })
  const app = { id: 'a', repo: 'o/a' }
  const fresh = await resolveRelease(app, { apps: {} }, gh)
  assert.equal(fresh.release.tag_name, 'v3')
  assert.equal(fresh.warning, undefined)
  const noZip = await resolveRelease(app, { apps: { a: ['v2'] } }, gh, { lockFile: 'lock.json' })
  assert.equal(noZip.release.tag_name, 'v3')
  assert.equal(noZip.warning, 'v2 from lock.json has no web zip; using its newest release instead')
  const gone = await resolveRelease(app, { apps: { a: ['v0'] } }, gh)
  assert.equal(gone.release.tag_name, 'v3')
  assert.match(gone.warning, /^v0 from versions\.lock\.json no longer exists/)
  assert.deepEqual(await resolveRelease({ id: 'b', repo: 'o/b' }, { apps: {} }, gh), { release: null, asset: null, warning: undefined })
  // A locked tag that is gone, with nothing to fall back to: still says so.
  const nothing = await resolveRelease({ id: 'b', repo: 'o/b' }, { apps: { b: ['v1'] } }, gh)
  assert.equal(nothing.release, null)
  assert.equal(nothing.warning, 'v1 from versions.lock.json no longer exists, and there is no other release to use')
  // A pin that names no release: the warning points at apps.json, where the pin is.
  const badPin = await resolveRelease({ ...app, pin: 'v9' }, { apps: { a: ['v3'] } }, gh)
  assert.equal(badPin.warning, 'v9 from pin in apps.json no longer exists; using its newest release instead')
})

test('resolveRelease lets errors other than a missing tag through', async () => {
  const gh = { getRelease: async () => { throw new Error("GitHub API 502 for x: Bad Gateway") }, listReleases: async () => [] }
  await assert.rejects(resolveRelease({ id: 'a', repo: 'o/a' }, { apps: { a: ['v1'] } }, gh), /502/)
})
