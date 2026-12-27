import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir } from './helpers.mjs'

const script = join(import.meta.dirname, '..', 'scripts', 'update-pr.mjs')

// Creates a GitHub repository that rejects forced pushes, and `person`, a clone of it. `daily` does what update.yml
// does in a new clone: it writes `lock` and `notices` and runs the script. `during` runs between both. A script that replaces gh
// keeps the open pull request in the `pr` file and its calls in `log`.
function setup() {
  const dir = tempDir()
  const [origin, person, pr, log] = ['origin.git', 'person', 'pr', 'log'].map((f) => join(dir, f))
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin)
  git(origin, 'config', 'receive.denyNonFastForwards', 'true')
  git(dir, 'clone', '-q', origin, person)
  const toMain = (files) => {
    git(person, 'checkout', '-q', '-B', 'main')
    for (const [name, text] of Object.entries(files)) writeFileSync(join(person, name), text)
    git(person, 'add', '.')
    git(person, 'commit', '-q', '-m', 'Change')
    git(person, 'push', '-q', 'origin', 'main')
  }
  toMain({ 'versions.lock.json': 'v1\n', 'THIRD-PARTY-NOTICES.md': 'v1\n' })
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
printf '%s\\n' "$*" >> '${log}'
case "$1 $2" in 'pr create') echo 7 > '${pr}' ;; 'api repos'*) cat '${pr}' 2> /dev/null || true ;; esac
`, { mode: 0o755 })
  let runs = 0
  const daily = (lock, { notices = 'v1', during = () => {} } = {}) => {
    const clone = join(dir, `run${runs++}`)
    writeFileSync(log, '')
    git(dir, 'clone', '-q', origin, clone)
    writeFileSync(join(clone, 'versions.lock.json'), `${lock}\n`)
    writeFileSync(join(clone, 'THIRD-PARTY-NOTICES.md'), `${notices}\n`)
    const message = join(clone, '.git', 'message.txt')
    if (lock !== git(clone, 'show', 'HEAD:versions.lock.json')) writeFileSync(message, `Update App → ${lock}\n`)
    during()
    execFileSync(process.execPath, [script, message], { cwd: clone, env: { ...process.env, GITHUB_REPOSITORY: 'o/r', PATH: `${dir}:${process.env.PATH}` }, stdio: 'pipe' })
    return readFileSync(log, 'utf8')
  }
  const branch = (name) => git(origin, 'for-each-ref', '--format=%(objectname)', `refs/heads/${name}`)
  // Merges the pull request in GitHub, which doesn't delete the branch. Fails if there is a conflict.
  const merge = (...how) => {
    git(person, 'fetch', '-q')
    git(person, 'checkout', '-q', '-B', 'main', 'origin/main')
    git(person, 'merge', '-q', ...how, 'origin/apps-update')
    if (how.includes('--squash')) git(person, 'commit', '-q', '-m', 'chore: actualizar las apps (#7)')
    git(person, 'push', '-q', 'origin', 'main')
    rmSync(pr)
  }
  const lockOf = (name) => git(origin, 'show', `${name}:versions.lock.json`)
  return { origin, git, toMain, daily, branch, merge, lockOf }
}

test('one pull request, renewed without touching main and only when there is something new', () => {
  const { daily, branch, lockOf, toMain } = setup()
  const main = branch('main')
  assert.match(daily('v2'), /^pr create --base main --head apps-update --title chore: actualizar las apps --body Update App → v2$/m)
  assert.equal(lockOf('apps-update'), 'v2')

  const second = daily('v3')
  assert.match(second, /^api -X PATCH repos\/o\/r\/pulls\/7 -f body=Update App → v3$/m)
  assert.doesNotMatch(second, /pr create/)
  assert.equal(lockOf('apps-update'), 'v3')

  // A push would discard the checks that the pull request has already passed.
  const pushed = branch('apps-update')
  daily('v3')
  assert.equal(branch('apps-update'), pushed)
  assert.equal(branch('main'), main)

  // A change in main reaches the branch, so that its checks run on what will be merged.
  toMain({ 'apps.json': 'pin' })
  daily('v3')
  assert.notEqual(branch('apps-update'), pushed)
})

// GitHub keeps the branch after merging. A rebase isn't supported (see docs/actualizacion-de-apps.md).
for (const how of ['--no-ff', '--squash']) {
  test(`after merging with ${how}, the next pull request has no conflicts`, () => {
    const { daily, merge, lockOf } = setup()
    daily('v2')
    daily('v3')
    merge(how)
    assert.match(daily('v4'), /^pr create /m)
    merge(how)
    assert.equal(lockOf('main'), 'v4')
  })
}

test('a merge during the run leaves the pull request for the next run', () => {
  const { daily, merge, branch, lockOf } = setup()
  daily('v2')
  const before = branch('apps-update')
  assert.equal(daily('v3', { during: () => merge('--squash') }), '')
  assert.equal(branch('apps-update'), before)
  daily('v3')
  merge('--squash')
  assert.equal(lockOf('main'), 'v3')
})

test('when main lacks nothing, the branch is deleted, which closes its pull request', () => {
  const { daily, branch } = setup()
  daily('v2')
  daily('v1')
  assert.equal(branch('apps-update'), '')
  assert.equal(daily('v1'), '')
})

test('notices that are out of date are enough to open it', () => {
  const { daily } = setup()
  assert.match(daily('v1', { notices: 'v2' }), /^pr create .* --body Update THIRD-PARTY-NOTICES\.md$/m)
})

test('when GitHub rejects the renewed branch, a new pull request replaces it', () => {
  const { origin, daily, git, branch, lockOf } = setup()
  daily('v2')
  // Rejects merge commits, as GitHub may do with those that carry changes in the workflows of main.
  writeFileSync(join(origin, 'hooks', 'update'), '#!/bin/sh\n[ "$3" = 0000000000000000000000000000000000000000 ] || ! git rev-parse -q --verify "$3^2"\n', { mode: 0o755 })
  assert.match(daily('v3'), /^pr create /m)
  assert.equal(lockOf('apps-update'), 'v3')
  assert.equal(git(origin, 'rev-parse', 'apps-update~'), branch('main'))
})
