import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, tempDir, writeCatalog } from './helpers.mjs'

const script = join(import.meta.dirname, '..', 'scripts', 'release.mjs')

// A repository whose apps are WordCraft and SolidCraft, with one commit. `update` commits as update.yml does, and a
// squash of its pull request too. `release` runs release.mjs on a site with those `apps`, and `published` are the ones of
// the site the last release holds: gh, replaced by a script, gives them.
function repo() {
  const dir = tempDir()
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' })
  const commit = (subject, body) => git('commit', '-q', '--allow-empty', '-m', subject, ...(body ? ['-m', body] : []))
  const update = (message) => git('-c', 'user.name=github-actions[bot]', 'commit', '-q', '--allow-empty', '-m', message)
  git('init', '-q')
  writeCatalog(join(dir, 'apps.json'), [app('wordcraft', 'o/word', { name: 'WordCraft' }), app('solidcraft', 'o/solid', { name: 'SolidCraft' })])
  git('add', '.')
  commit('Panel')
  const release = ({ apps = site, published, ghError = 'release not found' } = {}) => {
    const tmp = tempDir()
    const [built, notes, output, last] = ['built.json', 'notes.md', 'output', 'last.json'].map((f) => join(tmp, f))
    writeFileSync(built, JSON.stringify({ apps }))
    writeFileSync(output, '')
    if (published) writeFileSync(last, JSON.stringify({ apps: published }))
    writeFileSync(join(tmp, 'gh'), `#!/bin/sh\n[ "$1 $2 $5" = "release download versions.json" ] && cat '${last}' 2> /dev/null || { echo '${ghError}' >&2; exit 1; }\n`, { mode: 0o755 })
    const env = { ...process.env, GITHUB_OUTPUT: output, PATH: `${tmp}:${process.env.PATH}` }
    execFileSync(process.execPath, [script, '--built', built, '--notes', notes], { cwd: dir, env, stdio: 'pipe' })
    return { tag: readFileSync(output, 'utf8').match(/^tag=(.*)$/m)[1], notes: existsSync(notes) ? readFileSync(notes, 'utf8') : null }
  }
  return { git, commit, update, release }
}

const ok = (tag) => ({ status: 'ok', tag })
const tooBig = (tag) => ({ status: 'too-big', reason: 'size', error: 'over budget', tag })
const site = { wordcraft: ok('v0.1.0'), solidcraft: tooBig('v0.1.0') }

test('the first release is v1.0.0 and lists the apps the site has, not the ones left out', () => {
  const { release } = repo()
  const { tag, notes } = release()
  assert.equal(tag, 'v1.0.0')
  assert.match(notes, /## Apps incluidas\n\n- WordCraft v0\.1\.0\n/)
  assert.doesNotMatch(notes, /SolidCraft/)
})

test('app updates and housekeeping make no release by themselves: they wait for a feat or a fix', () => {
  const { git, commit, update, release } = repo()
  git('tag', 'v1.0.0')
  assert.equal(release().tag, '')
  update('Update WordCraft v0.1.0 → v0.2.0')
  commit('Merge pull request #19 from dsancalm/apps-update', 'chore: actualiza las apps')
  commit('docs: explica las releases (#20)')
  assert.deepEqual(release(), { tag: '', notes: null })
  commit('fix: el buscador pierde el foco (#21)')
  const { tag, notes } = release({ apps: { ...site, wordcraft: ok('v0.3.0') }, published: site })
  assert.equal(tag, 'v1.0.1')
  assert.match(notes, /## Arreglos\n\n- el buscador pierde el foco \(#21\)\n/)
  // One line per app from the last release to this one, however many daily updates there were.
  assert.match(notes, /## Cambios en las apps\n\n- WordCraft v0\.1\.0 → v0\.3\.0\n\n/)
  assert.match(notes, /## Otros cambios\n\n- docs: explica las releases \(#20\)\n/)
  assert.doesNotMatch(notes, /Update WordCraft|actualiza las apps/)
})

test('the biggest change decides the version, with merge commits read by their pull request title', () => {
  const { git, commit, release } = repo()
  git('tag', 'v1.9.3')
  git('tag', 'v1.10.0') // newer than v1.9.3, though not alphabetically
  commit('fix: uno')
  commit('Merge pull request #30 from dsancalm/feat/apps-update', 'feat(panel): favoritos')
  const minor = release()
  assert.equal(minor.tag, 'v1.11.0')
  assert.match(minor.notes, /## Novedades\n\n- favoritos \(#30\)\n/)
  commit('feat!: fuera Paint.RS (#31)')
  const major = release()
  assert.equal(major.tag, 'v2.0.0')
  assert.match(major.notes, /## Cambios que rompen algo\n\n- fuera Paint\.RS \(#31\)\n/)
})

test('a site missing an app it should have is not released', () => {
  const { release } = repo()
  assert.deepEqual(release({ apps: { wordcraft: { status: 'failed', error: 'HTTP 502' } } }), { tag: '', notes: null })
  assert.deepEqual(release({ apps: { wordcraft: { status: 'missing' } } }), { tag: '', notes: null })
  // An app with a hosted copy becomes a link to it when it fails: still not the site the release should hold.
  assert.deepEqual(release({ apps: { wordcraft: { status: 'external', error: 'HTTP 502' } } }), { tag: '', notes: null })
})

test('only vX.Y.Z tags count, so one renamed by hand gives no broken version', () => {
  const { git, commit, release } = repo()
  git('tag', 'v1.0.0')
  git('tag', 'v1.1')
  git('tag', 'v1.1.0-rc.1')
  commit('feat: favoritos')
  assert.equal(release().tag, 'v1.1.0')
})

test('the notes say which apps come and go, by what the last release held and not by the lock file', () => {
  const { git, commit, release } = repo()
  git('tag', 'v1.0.0')
  commit('fix: uno')
  const { notes } = release({
    apps: { wordcraft: tooBig('v0.1.0'), solidcraft: ok('v0.2.0') },
    published: { ...site, 'paint-rs': ok('v0.8.0') },
  })
  assert.match(notes, /## Cambios en las apps\n\n- WordCraft \(se quita\)\n- SolidCraft v0\.2\.0 \(se añade\)\n- paint-rs \(se quita\)\n\n/)
})

test('a last release that was deleted leaves no apps to compare with: the notes list them all', () => {
  const { git, commit, release } = repo()
  git('tag', 'v1.0.0')
  commit('fix: uno')
  const { tag, notes } = release()
  assert.equal(tag, 'v1.0.1')
  assert.match(notes, /## Apps incluidas\n\n- WordCraft v0\.1\.0\n\n/)
})

test('an error reading the last release stops this one, instead of publishing notes that miss what changed', () => {
  const { git, commit, release } = repo()
  git('tag', 'v1.0.0')
  commit('fix: uno')
  assert.throws(() => release({ ghError: 'HTTP 502: Bad Gateway' }), /HTTP 502/)
})
