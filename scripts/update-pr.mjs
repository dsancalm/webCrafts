#!/usr/bin/env node
// Opens or renews the pull request with the app updates. .github/workflows/update.yml runs it after update.mjs and
// notices.mjs, on a checkout of main with its whole history.
//
//   node scripts/update-pr.mjs message.txt
//
// message.txt is what update.mjs writes with --message-file. It is missing when only the notices have changed.
//
// The apps-update branch is generated: every day it gets what main lacks today, and nothing else that it had is kept.
// An app whose check fails one day leaves the pull request, and comes back when the check passes. When main lacks
// nothing, the branch is deleted, which closes its pull request.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const BRANCH = 'apps-update'
const REMOTE = `origin/${BRANCH}`
const messageFile = process.argv[2]
const repo = process.env.GITHUB_REPOSITORY

const bot = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com']
const git = (...args) => execFileSync('git', [...bot, ...args], { encoding: 'utf8' }).trim()
const succeeds = (...args) => spawnSync('git', args, { stdio: 'inherit' }).status === 0
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim()

git('fetch', '-q', '--prune', 'origin')
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) {
  // For example, the pull request was merged during this run, so what this run found is already out of date.
  console.log('::warning::This run did not start from the latest commit of main. The next one renews the pull request.')
  process.exit(0)
}

const exists = git('branch', '-r', '--list', REMOTE) !== ''
git('add', 'versions.lock.json', 'THIRD-PARTY-NOTICES.md')
if (succeeds('diff', '--cached', '--quiet')) {
  if (exists) git('push', '-q', 'origin', '--delete', BRANCH)
  console.log('main is up to date: there is no pull request to open.')
  process.exit(0)
}
const message = existsSync(messageFile) ? readFileSync(messageFile, 'utf8').trim() : 'Update THIRD-PARTY-NOTICES.md'
git('commit', '-q', '-m', message)
const update = git('rev-parse', 'HEAD')
let number = gh('api', `repos/${repo}/pulls?head=${repo.split('/')[0]}:${BRANCH}&state=open`, '--jq', '.[0].number // empty')

// Without changes since the last run there is no push, because it would discard the checks that have already passed.
if (!exists || !succeeds('diff', '--quiet', REMOTE, update) || !succeeds('merge-base', '--is-ancestor', 'origin/main', REMOTE)) {
  // `ours` keeps nothing from the previous branch. Its commits are merged only so that the push doesn't have to be forced.
  if (exists) git('merge', '-q', '-s', 'ours', '-m', `Merge the previous ${BRANCH}`, REMOTE)
  if (!succeeds('push', '-q', 'origin', `HEAD:refs/heads/${BRANCH}`)) {
    if (!exists) process.exit(1)
    // GitHub may reject the merge when main has changed its workflows, because GITHUB_TOKEN can't push those changes.
    // In that case the branch starts again, with a new pull request.
    git('push', '-q', 'origin', '--delete', BRANCH)
    git('push', '-q', 'origin', `${update}:refs/heads/${BRANCH}`)
    number = ''
  }
}

const body = `${message}

Este PR se genera a partir de \`main\` y se renueva cada día hasta que se fusiona, por lo que no se debe editar a mano. Para
fusionarlo se debe pulsar «Approve workflows to run», esperar a que la CI termine en verde y usar merge o squash. No se
debe usar rebase, porque recuperaría versiones de días anteriores.`
if (number) gh('api', '-X', 'PATCH', `repos/${repo}/pulls/${number}`, '-f', `body=${body}`, '--silent')
else console.log(gh('pr', 'create', '--base', 'main', '--head', BRANCH, '--title', 'chore: actualizar las apps', '--body', body))
