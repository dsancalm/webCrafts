import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './helpers.mjs'

// The last step of update.yml, as it is there.
const workflow = readFileSync(join(import.meta.dirname, '..', '.github', 'workflows', 'update.yml'), 'utf8')
const step = workflow.match(/name: Open or renew the pull request\n +run: \|\n([^]*?)\n {8}env:/)[1].replace(/^ {10}/gm, '')

// A GitHub repository, and a gh that keeps the number of its open pull request in a file and logs what it's asked.
// `day` is a run of the workflow that finds the lock file `lock`, with `meanwhile` happening before its last step: it
// returns what gh was asked to do. `merge` merges the pull request with a merge commit, as someone would from its page.
function repo() {
  const dir = tempDir()
  const [remote, dev, bin, open, log] = ['remote', 'dev', 'bin', 'open', 'log'].map((name) => join(dir, name))
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  git(dir, 'init', '-q', '--bare', '-b', 'main', remote)
  git(remote, 'config', 'receive.denyNonFastForwards', 'true')
  git(dir, 'clone', '-q', remote, dev)
  const commit = (files) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dev, name), text)
    git(dev, 'add', '.')
    git(dev, 'commit', '-q', '-m', 'Change')
    git(dev, 'push', '-q', 'origin', 'HEAD:main')
  }
  git(dev, 'checkout', '-q', '-b', 'main')
  commit({ 'versions.lock.json': 'v1', 'THIRD-PARTY-NOTICES.md': 'v1', 'apps.json': 'a' })
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$1 $2" in
  'pr list') cat '${open}' 2> /dev/null; exit 0 ;;
  'pr create') echo 7 > '${open}' ;;
  'pr close') rm '${open}' ;;
esac
echo "$1 $2" >> '${log}'
`, { mode: 0o755 })
  const day = (lock, meanwhile) => {
    const run = tempDir()
    git(run, 'clone', '-q', remote, 'site')
    writeFileSync(join(run, 'site', 'versions.lock.json'), lock)
    writeFileSync(join(run, 'message.txt'), `Update WordCraft v1 → ${lock}\n`)
    meanwhile?.()
    rmSync(log, { force: true })
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: run, GITHUB_REF_NAME: 'main', GITHUB_REPOSITORY: 'o/site' }
    execFileSync('bash', ['-e', '-c', step], { cwd: join(run, 'site'), env, stdio: 'pipe' })
    return existsSync(log) ? readFileSync(log, 'utf8').trim() : ''
  }
  const merge = () => {
    git(dev, 'pull', '-q', 'origin', 'main')
    git(dev, 'fetch', '-q', 'origin')
    git(dev, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #7', 'origin/apps-update')
    git(dev, 'push', '-q', 'origin', 'HEAD:main')
    rmSync(open)
  }
  return { commit, day, merge, at: (rev) => git(remote, 'rev-parse', rev), show: (file) => git(remote, 'show', file), changed: () => git(remote, 'diff', '--name-only', 'main...apps-update') }
}

// The default branch is protected: a push to it would turn every daily run red.
test('the daily update opens one pull request, renews it and never writes to the default branch', () => {
  const { commit, day, at, show, changed } = repo()
  const main = at('main')
  assert.equal(day('v2'), 'pr create')
  assert.equal(show('apps-update:versions.lock.json'), 'v2')
  assert.equal(day('v3'), 'api -X')
  assert.equal(show('apps-update:versions.lock.json'), 'v3')
  assert.equal(at('main'), main)

  // What gets merged meanwhile is in the branch the next day, even when it touches the same files.
  commit({ 'apps.json': 'b', 'versions.lock.json': 'v1b' })
  day('v4')
  assert.equal(show('apps-update:apps.json'), 'b')
  assert.equal(changed(), 'versions.lock.json')
})

// The checks have to pass on the last commit: a new one every day would ask for them to be approved again.
test('a day with nothing new leaves the pull request, and the checks it passed, as they were', () => {
  const { day, at } = repo()
  day('v2')
  const head = at('apps-update')
  assert.equal(day('v2'), '')
  assert.equal(at('apps-update'), head)
})

test('after a merge the next update gets a new pull request with only its changes', () => {
  const { day, merge, changed, show } = repo()
  day('v2')
  merge()
  assert.equal(day('v2'), '')
  assert.equal(day('v3'), 'pr create')
  assert.equal(changed(), 'versions.lock.json')
  assert.equal(show('main:versions.lock.json'), 'v2')
})

// The trial build and Chrome take a while: what the run found by then still has to be proposed, and only that.
test('a merge while the update runs does not leave its changes without a pull request', () => {
  const { day, merge, changed, show } = repo()
  day('v2')
  assert.equal(day('v2', merge), '')
  assert.equal(show('main:versions.lock.json'), 'v2')
  day('v3')
  assert.equal(day('v4', merge), 'pr create')
  assert.equal(show('apps-update:versions.lock.json'), 'v4')
  assert.equal(changed(), 'versions.lock.json')
})

// For example, when apps.json skips a release that turned out bad: merging the old pull request would bring it in.
test('a pull request with nothing left to update is closed', () => {
  const { day } = repo()
  day('v2')
  assert.equal(day('v1'), 'pr close')
  assert.equal(day('v1'), '')
  assert.equal(day('v2'), 'pr create')
})
