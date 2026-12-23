import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, tempDir, writeCatalog } from './helpers.mjs'

const script = join(import.meta.dirname, '..', 'scripts', 'release.mjs')

// A repository whose apps are WordCraft and SolidCraft, with one commit. `lock` commits new versions as update.yml
// does; `release` runs release.mjs on the site built from them, which SolidCraft doesn't fit in.
function repo() {
  const dir = tempDir()
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' })
  const commit = (subject, body) => git('commit', '-q', '--allow-empty', '-m', subject, ...(body ? ['-m', body] : []))
  let tags
  const lock = (word, solid) => {
    tags = { word, solid }
    writeFileSync(join(dir, 'versions.lock.json'), JSON.stringify({ apps: { wordcraft: [word], solidcraft: [solid] } }))
    git('add', 'versions.lock.json')
    git('-c', 'user.name=github-actions[bot]', 'commit', '-q', '-m', `Update WordCraft → ${word}`)
  }
  git('init', '-q')
  writeCatalog(join(dir, 'apps.json'), [app('wordcraft', 'o/word', { name: 'WordCraft' }), app('solidcraft', 'o/solid', { name: 'SolidCraft' })])
  git('add', '.')
  commit('Panel')
  lock('v0.1.0', 'v0.1.0')
  const release = (apps = {}) => {
    const [built, notes, output] = ['built.json', 'notes.md', 'output'].map((f) => join(tempDir(), f))
    writeFileSync(built, JSON.stringify({ apps: { wordcraft: { status: 'ok', tag: tags.word }, solidcraft: { status: 'too-big', reason: 'size', error: 'over budget', tag: tags.solid }, ...apps } }))
    writeFileSync(output, '')
    execFileSync(process.execPath, [script, '--built', built, '--notes', notes], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: output } })
    return { tag: readFileSync(output, 'utf8').match(/^tag=(.*)$/m)[1], notes: existsSync(notes) ? readFileSync(notes, 'utf8') : null }
  }
  return { git, commit, lock, release }
}

test('the first release is v1.0.0 and lists the apps the site has, not the ones left out', () => {
  const { release } = repo()
  const { tag, notes } = release()
  assert.equal(tag, 'v1.0.0')
  assert.match(notes, /## Apps incluidas\n\n- WordCraft v0\.1\.0\n/)
  assert.doesNotMatch(notes, /SolidCraft/)
})

test('app updates and housekeeping make no release by themselves: they wait for a feat or a fix', () => {
  const { git, commit, lock, release } = repo()
  git('tag', 'v1.0.0')
  assert.equal(release().tag, '')
  lock('v0.2.0', 'v0.2.0')
  lock('v0.3.0', 'v0.3.0')
  commit('docs: explica las releases (#20)')
  assert.deepEqual(release(), { tag: '', notes: null })
  commit('fix: el buscador pierde el foco (#21)')
  const { tag, notes } = release()
  assert.equal(tag, 'v1.0.1')
  assert.match(notes, /## Arreglos\n\n- el buscador pierde el foco \(#21\)\n/)
  // One line per app from the last release to this one, however many daily updates there were.
  assert.match(notes, /## Apps actualizadas\n\n- WordCraft v0\.1\.0 → v0\.3\.0\n\n/)
  assert.match(notes, /## Otros cambios\n\n- docs: explica las releases \(#20\)\n/)
  assert.doesNotMatch(notes, /Update WordCraft/)
})

test('the biggest change decides the version, with merge commits read by their pull request title', () => {
  const { git, commit, release } = repo()
  git('tag', 'v1.9.3')
  git('tag', 'v1.10.0') // newer than v1.9.3, though not alphabetically
  commit('fix: uno')
  commit('Merge pull request #30 from dsancalm/rama', 'feat(panel): favoritos')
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
  assert.deepEqual(release({ wordcraft: { status: 'failed', error: 'HTTP 502' } }), { tag: '', notes: null })
  assert.deepEqual(release({ wordcraft: { status: 'missing' } }), { tag: '', notes: null })
  // An app with a hosted copy becomes a link to it when it fails: still not the site the release should hold.
  assert.deepEqual(release({ wordcraft: { status: 'external', error: 'HTTP 502' } }), { tag: '', notes: null })
})

test('only vX.Y.Z tags count, so one renamed by hand gives no broken version', () => {
  const { git, commit, release } = repo()
  git('tag', 'v1.0.0')
  git('tag', 'v1.1')
  git('tag', 'v1.1.0-rc.1')
  commit('feat: favoritos')
  assert.equal(release().tag, 'v1.1.0')
})
