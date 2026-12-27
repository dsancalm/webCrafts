#!/usr/bin/env node
// The next release of webCrafts (the "release" job of .github/workflows/pages.yml): its version and its notes.
//
//   node scripts/release.mjs --built versions.json --notes notes.md [--catalog apps.json]
//
// The version is semantic and comes from the titles of what was merged since the last v* tag, written as
// "type: summary": `feat` moves the minor, `fix` the patch and a `!` before the colon the major. Anything else
// makes no release by itself: the app updates (update.yml's pull request) and the other types wait for the next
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

// What each merge brought: the pull request's title is the subject of a squash, and the body of a merge commit. The app
// updates are left out, however they were merged: the notes list the apps by their versions.
function changesSince(tag) {
  const log = git('log', '--first-parent', '--format=%an%x1f%s%x1f%b%x1e', `${tag}..HEAD`)
  return log.split('\x1e').map((entry) => entry.trim()).filter(Boolean)
    .map((entry) => entry.split('\x1f'))
    .filter(([author, subject]) => author !== 'github-actions[bot]' && !/^Merge pull request #\d+ from [^\s/]+\/apps-update$/.test(subject))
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

// The apps the site of release `tag` had: its versions.json, attached to it. The lock file can't tell, because it
// also has the apps that didn't fit. If that release was deleted, but not its tag, the notes list every app. Any other
// error stops the release: its notes couldn't be put right afterwards.
function releasedApps(tag) {
  try {
    return JSON.parse(execFileSync('gh', ['release', 'download', tag, '--pattern', 'versions.json', '--output', '-'], { encoding: 'utf8' })).apps
  } catch (e) {
    if (!/release not found|no assets/.test(e.message)) throw e
    console.log(`::warning::${tag} has no versions.json to compare with: the notes list every app`)
    return {}
  }
}

const changes = last ? changesSince(last) : []
const next = last ? nextVersion(last, changes) : 'v1.0.0'
const built = JSON.parse(readFileSync(opts.built, 'utf8')).apps
const broken = Object.keys(built).filter((id) => built[id].status === 'missing' || (built[id].error && built[id].reason !== 'size'))
const tag = broken.length ? '' : next

if (tag) {
  const before = last ? releasedApps(last) : {}
  const names = Object.fromEntries(loadCatalog(opts.catalog).apps.map((a) => [a.id, a.name]))
  const installed = (apps, id) => (apps[id]?.status === 'ok' ? apps[id].tag : undefined)
  const apps = Object.keys({ ...built, ...before })
    .map((id) => ({ name: names[id] ?? id, from: installed(before, id), to: installed(built, id) }))
    .filter(({ from, to }) => from !== to)
    .map(({ name, from, to }) => {
      if (!to) return `${name} (se quita)`
      if (from) return `${name} ${from} → ${to}`
      return `${name} ${to}${Object.keys(before).length ? ' (se añade)' : ''}`
    })
  const isOther = (c) => !c.breaking && !['feat', 'fix'].includes(c.type)
  const section = (title, lines) => (lines.length ? [`## ${title}`, '', ...lines.map((l) => `- ${l}`), ''] : [])
  writeFileSync(opts.notes, [
    ...(last ? [] : ['Primera versión de webCrafts.', '']),
    ...section('Cambios que rompen algo', changes.filter((c) => c.breaking).map((c) => c.summary)),
    ...section('Novedades', changes.filter((c) => !c.breaking && c.type === 'feat').map((c) => c.summary)),
    ...section('Arreglos', changes.filter((c) => !c.breaking && c.type === 'fix').map((c) => c.summary)),
    ...section(Object.keys(before).length ? 'Cambios en las apps' : 'Apps incluidas', apps),
    ...section('Otros cambios', changes.filter(isOther).map((c) => c.title)),
    '`webcrafts.tar` es la web ya construida, para servirla desde otro sitio: `docs/copia-propia.md` explica cómo. `versions.json` dice qué apps lleva.',
    '',
  ].join('\n'))
}

if (next && broken.length) console.log(`::warning::${next} not released: the build has no ${broken.join(', ')}`)
else console.log(tag ? `Next release: ${tag} (last: ${last ?? 'none'})` : `No feat or fix since ${last}: nothing to release.`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`)
