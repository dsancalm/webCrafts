#!/usr/bin/env node
// The next release of webCrafts (the "release" job of .github/workflows/pages.yml): its version and its notes.
//
//   node scripts/release.mjs --built versions.json --notes notes.md [--catalog apps.json]
//
// The version is semantic and comes from the titles of what was merged since the last v* tag, written as
// "type: summary": `feat` moves the minor, `fix` the patch and a `!` before the colon the major. Anything else
// makes no release by itself: the daily app updates (update.yml's commits) and the other types wait for the next
// feat or fix, and are listed in its notes. With no tag yet, the release is v1.0.0.
//
// Writes `tag` to GITHUB_OUTPUT, empty when there is nothing to release. --built is the versions.json of the site
// that was built, so the notes only name the apps it has. A site missing an app because its download or install
// failed, or its release is gone, isn't released: build.mjs carries on without it.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { loadCatalog } from './lib/catalog.mjs'

const { values: opts } = parseArgs({
  options: {
    built: { type: 'string' },
    notes: { type: 'string' },
    catalog: { type: 'string', default: 'apps.json' },
  },
})

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

const last = git('tag', '--list', 'v*', '--sort=-v:refname').split('\n').find((t) => /^v\d+\.\d+\.\d+$/.test(t))

// What each merge brought: the pull request's title is the subject of a squash, and the body of a merge commit.
function changesSince(tag) {
  const log = git('log', '--first-parent', '--format=%an%x1f%s%x1f%b%x1e', `${tag}..HEAD`)
  return log.split('\x1e').map((entry) => entry.trim()).filter(Boolean)
    .map((entry) => entry.split('\x1f'))
    .filter(([author]) => author !== 'github-actions[bot]')
    .map(([, subject, body]) => {
      const merge = subject.match(/^Merge pull request (#\d+) /)
      const title = merge && body ? `${body.split('\n')[0]} (${merge[1]})` : subject
      const [, type, breaking, summary] = title.match(/^(\w+)(?:\([^)]*\))?(!)?: +(.+)$/) ?? []
      return { title, type, breaking: Boolean(breaking), summary }
    })
}

function nextVersion(tag, changes) {
  const [major, minor, patch] = tag.slice(1).split('.').map(Number)
  if (changes.some((c) => c.breaking)) return `v${major + 1}.0.0`
  if (changes.some((c) => c.type === 'feat')) return `v${major}.${minor + 1}.0`
  if (changes.some((c) => c.type === 'fix')) return `v${major}.${minor}.${patch + 1}`
  return ''
}

const changes = last ? changesSince(last) : []
const next = last ? nextVersion(last, changes) : 'v1.0.0'
const built = JSON.parse(readFileSync(opts.built, 'utf8')).apps
const broken = Object.keys(built).filter((id) => built[id].status === 'missing' || (built[id].error && built[id].reason !== 'size'))
const tag = broken.length ? '' : next

if (tag) {
  const before = last ? JSON.parse(git('show', `${last}:versions.lock.json`)).apps : {}
  const apps = loadCatalog(opts.catalog).apps
    .filter((a) => built[a.id]?.status === 'ok' && built[a.id].tag !== before[a.id]?.[0])
    .map((a) => `${a.name} ${before[a.id] ? `${before[a.id][0]} → ` : ''}${built[a.id].tag}`)
  const isOther = (c) => !c.breaking && !['feat', 'fix'].includes(c.type)
  const section = (title, lines) => (lines.length ? [`## ${title}`, '', ...lines.map((l) => `- ${l}`), ''] : [])
  writeFileSync(opts.notes, [
    ...(last ? [] : ['Primera versión de webCrafts.', '']),
    ...section('Cambios que rompen algo', changes.filter((c) => c.breaking).map((c) => c.summary)),
    ...section('Novedades', changes.filter((c) => !c.breaking && c.type === 'feat').map((c) => c.summary)),
    ...section('Arreglos', changes.filter((c) => !c.breaking && c.type === 'fix').map((c) => c.summary)),
    ...section(last ? 'Apps actualizadas' : 'Apps incluidas', apps),
    ...section('Otros cambios', changes.filter(isOther).map((c) => c.title)),
    '`webcrafts.tar` es la web ya construida, para servirla desde otro sitio. El README explica cómo.',
    '',
  ].join('\n'))
}

if (next && broken.length) console.log(`::warning::${next} not released: the build has no ${broken.join(', ')}`)
else console.log(tag ? `Next release: ${tag} (last: ${last ?? 'none'})` : `No feat or fix since ${last}: nothing to release.`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`)
