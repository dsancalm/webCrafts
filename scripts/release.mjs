#!/usr/bin/env node
// Works out the version and the notes of the next webCrafts release. .github/workflows/pages.yml runs it twice: before
// the build, without options, to build the site with its version, and in the "release" job to write the notes.
//
//   node scripts/release.mjs [--built versions.json --notes notes.md] [--catalog apps.json]
//
// The version is semantic. It comes from the titles of the changes merged since the last v* tag, which are written as
// "type: summary": `feat` increases the minor number, `fix` the patch number, and a `!` before the colon the major
// number. The other types and the app updates (the pull request of update.yml) don't make a release by themselves.
// They wait for the next feat or fix and are listed in its notes. If there is no tag yet, the release is v1.0.0.
//
// Writes `tag` to GITHUB_OUTPUT, empty when there is nothing to release. --built is the versions.json of the built
// site, so the notes only name the apps it contains. build.mjs carries on when an app can't be downloaded or
// installed, or when its release no longer exists. A site that lacks an app for one of those reasons isn't released.
// A site built with another version is an error.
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

// Returns the change of each merge. The title of the pull request is the subject of a squash commit and the body of a
// merge commit. The app updates are left out, because the notes already list the apps with their versions.
function changesSince(tag) {
  const log = git('log', '--first-parent', '--format=%an%x1f%s%x1f%b%x1e', `${tag}..HEAD`)
  return log.split('\x1e').map((entry) => entry.trim()).filter(Boolean)
    .map((entry) => entry.split('\x1f'))
    .filter(([author, subject]) => author !== 'github-actions[bot]' && !/^Merge pull request #\d+ from [^/]+\/apps-update$/.test(subject))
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

// Returns the apps in the site of release `tag`, read from the versions.json attached to it. The lock file can't be
// used for this, because it also has the apps that didn't fit. If the release was deleted but its tag wasn't, the notes
// list every app. Any other error stops the release, because its notes couldn't be corrected afterwards.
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
const { version, apps: built } = opts.built ? JSON.parse(readFileSync(opts.built, 'utf8')) : { version: next, apps: {} }
const broken = Object.keys(built).filter((id) => built[id].status === 'missing' || (built[id].error && built[id].reason !== 'size'))
const tag = broken.length ? '' : next
if (tag && version !== tag) throw new Error(`The site was built as ${version ?? 'no version'}, but the next release is ${tag}`)

if (tag && opts.notes) {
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
    '`webcrafts.tar` contiene la web ya construida. El README indica cómo servirla desde otro servidor. `versions.json` contiene la versión y la lista de apps incluidas.',
    '',
  ].join('\n'))
}

if (next && broken.length) console.log(`::warning::${next} not released: the build has no ${broken.join(', ')}`)
else console.log(tag ? `Next release: ${tag} (last: ${last ?? 'none'})` : `No feat or fix since ${last}: nothing to release.`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`)
