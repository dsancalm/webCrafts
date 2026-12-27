#!/usr/bin/env node
// The app update check (.github/workflows/update.yml): moves each app in versions.lock.json to its newest
// stable release with a web zip (an app with `prerelease: true` in apps.json: its newest release of any
// kind). An app without one stays on the version it has, and an app with `pin` stays on its pinned tag. A release
// whose license can't go in THIRD-PARTY-NOTICES.md (lib/notices.mjs) is held back: the app stays on the version it has.
//
//   node scripts/update.mjs [--catalog apps.json] [--lock versions.lock.json] [--cache .cache]
//                           [--verify] [--pending lock.json] [--message-file path]
//
// With --verify, the releases about to be promoted are first built and opened in headless Chrome (the same
// check scripts/smoke.mjs runs for the deploy): one that fails is held back too.
//
// --pending is the lock file of the update that waits to be merged. An app whose newest release can't be looked up, or is
// held back, stays on the version it has there, so a bad day takes nothing out of that update.
//
// --message-file gets the commit message, when the file changed.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadCatalog } from './lib/catalog.mjs'
import { listReleases } from './lib/github.mjs'
import { lockedTag, promote, readLock, writeLock } from './lib/lock.mjs'
import { noticeOf } from './lib/notices.mjs'
import { pickRelease } from './lib/releases.mjs'
import { rejectedUpdates } from './lib/verify.mjs'

const { values: opts } = parseArgs({
  options: {
    catalog: { type: 'string', default: 'apps.json' },
    lock: { type: 'string', default: 'versions.lock.json' },
    cache: { type: 'string', default: '.cache' },
    verify: { type: 'boolean', default: false },
    pending: { type: 'string' },
    'message-file': { type: 'string' },
  },
})

const catalog = loadCatalog(opts.catalog)
const lock = readLock(opts.lock)
const before = structuredClone(lock.apps)
const pending = opts.pending ? readLock(opts.pending).apps : {}
const order = catalog.apps.map((a) => a.id)
const warn = (text) => {
  console.warn(text)
  if (process.env.GITHUB_ACTIONS) console.log(`::warning::${text}`)
}

let updates = [] // releases to move to: { app, from, to, line }
const pins = [] // pinned apps whose lock entry moves: { app, from, to }
const heldBack = [] // new releases that failed the license check or --verify: { app, from, to, reason }
const lookupFailures = []

// The version an app stays on when it can't move to its newest release: the pending one, if it comes from the one it has.
function stayOn(app) {
  const [tag, ...older] = pending[app.id] ?? []
  const current = before[app.id]?.[0]
  return older.includes(current) ? tag : current
}

const lineOf = (app, from, to) => `${app.name} ${from ? `${from} → ` : ''}${to}`
function moveTo(app, from, to) {
  promote(lock, app.id, to)
  updates.push({ app, from, to, line: lineOf(app, from, to) })
}

for (const app of catalog.apps) {
  const current = lockedTag(lock, app.id)
  const stay = stayOn(app)
  if (app.pin) {
    if (current !== app.pin) {
      promote(lock, app.id, app.pin)
      pins.push({ app, from: current, to: app.pin })
    }
    console.log(`${app.id}: pinned at ${app.pin}${current && current !== app.pin ? ` (was ${current})` : ''}`)
    continue
  }
  try {
    const pick = pickRelease(await listReleases(app.repo), app)
    if (!pick) {
      console.log(`${app.id}: no ${app.prerelease ? '' : 'stable '}release with a web zip; stays on ${current ?? 'nothing'}`)
      continue
    }
    const tag = pick.release.tag_name
    if (tag === current) {
      console.log(`${app.id}: ${tag}, up to date`)
      continue
    }
    try {
      await noticeOf(app, tag)
    } catch (e) {
      heldBack.push({ app, from: stay ?? 'nothing', to: tag, reason: e.message })
      warn(`${app.id}: ${tag} ${e.message}; staying on ${stay ?? 'nothing'}`)
      if (stay !== current) moveTo(app, current, stay)
      continue
    }
    moveTo(app, current, tag)
    console.log(`${app.id}: ${current ?? 'nothing'} → ${tag}`)
  } catch (e) {
    const text = `${app.id}: ${e.message}; stays on ${stay ?? 'nothing'}`
    lookupFailures.push(text)
    warn(text)
    if (stay !== current) moveTo(app, current, stay)
  }
}

// The --verify check (see the header). Returns the ids that shouldn't be promoted, with the reason.
function verifyUpdates() {
  const tmp = mkdtempSync(join(tmpdir(), 'webcrafts-verify-'))
  try {
    const tempLock = join(tmp, 'versions.lock.json')
    writeLock(tempLock, lock, order)
    const ids = updates.map((u) => u.app.id)
    const dist = join(tmp, 'dist')
    const node = process.execPath
    const script = (name) => join(import.meta.dirname, name)
    // The children's output goes to this run's log, but not to its summary: this run reports on its own.
    const env = { ...process.env, GITHUB_STEP_SUMMARY: undefined }
    console.log(`\nVerifying ${ids.join(', ')} in Chrome...`)
    try {
      execFileSync(
        node,
        [
          script('build.mjs'),
          '--catalog', opts.catalog,
          '--lock', tempLock,
          '--cache', opts.cache,
          '--out', dist,
          '--only', ids.join(','),
          '--budget-mb', '100000',
          '--pack-all',
        ],
        { stdio: ['ignore', 'inherit', 'inherit'], env },
      )
    } catch {
      // Its exit code says the build failed; versions.json (when written) says which app failed and why.
    }
    const versionsFile = join(dist, 'versions.json')
    if (!existsSync(versionsFile)) {
      warn('verification: there is no trial build to judge; promoting without it')
      return new Map()
    }
    const built = JSON.parse(readFileSync(versionsFile, 'utf8')).apps
    const builtIds = ids.filter((id) => built[id]?.status === 'ok')
    let smoke = null
    if (builtIds.length) {
      const report = join(tmp, 'smoke.json')
      try {
        execFileSync(
          node,
          [script('smoke.mjs'), '--dir', dist, '--catalog', opts.catalog, '--only', builtIds.join(','), '--report', report],
          { stdio: ['ignore', 'inherit', 'inherit'], env },
        )
      } catch {
        // Its exit code says some page failed; the report says which.
      }
      if (existsSync(report)) smoke = JSON.parse(readFileSync(report, 'utf8')).apps
      else warn('verification: the smoke test could not run; promoting what built without checking it in Chrome')
    }
    return rejectedUpdates(ids, built, smoke)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (opts.verify && updates.length) {
  const rejected = verifyUpdates()
  updates = updates.filter((u) => {
    const reason = rejected.get(u.app.id)
    if (!reason) return true
    if (!before[u.app.id]) {
      // No earlier version to fall back to: it gets installed anyway when the site is built.
      warn(`${u.app.id}: ${u.to} ${reason} and there is no earlier version to stay on; add pin or skipTags in apps.json`)
      return true
    }
    const stay = stayOn(u.app)
    lock.apps[u.app.id] = before[u.app.id]
    heldBack.push({ app: u.app, from: stay, to: u.to, reason })
    warn(`${u.app.id}: ${u.to} ${reason}; staying on ${stay}`)
    if (stay === u.from) return false
    // The pending version passed this check the day it came in, and its pull request checks it again.
    promote(lock, u.app.id, stay)
    u.line = lineOf(u.app, u.from, stay)
    return true
  })
}

// Apps no longer in the catalog leave the file too.
const dropped = Object.keys(lock.apps).filter((id) => !order.includes(id))

const changed = updates.length > 0
const commit = changed || pins.length > 0 || dropped.length > 0
if (commit) writeLock(opts.lock, lock, order)
const message = [
  changed ? `Update ${updates.map((u) => u.line).join(', ')}` : null,
  pins.length ? `Pin ${pins.map((p) => `${p.app.name} ${p.to}`).join(', ')}` : null,
  !changed && !pins.length ? `Drop ${dropped.join(', ')} from versions.lock.json` : null,
].filter(Boolean).join('; ')
const nothing = heldBack.length ? 'Nothing to update.' : 'No app has a new release: nothing to update.'
console.log(`\n${commit ? message : nothing}`)

if (opts['message-file'] && commit) writeFileSync(opts['message-file'], `${message}\n`)
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = []
  if (changed) lines.push('### New releases', '', ...updates.map((u) => `- ${u.line}`))
  if (heldBack.length) {
    lines.push('', '### Held back: the new release failed its check', '', ...heldBack.map((h) => `- ${h.app.name} ${h.to}: ${h.reason}; stays on ${h.from}`))
  }
  if (pins.length) lines.push('', '### Pinned', '', ...pins.map((p) => `- ${p.app.name} at ${p.to}${p.from ? ` (was ${p.from})` : ''}`))
  if (lookupFailures.length) lines.push('', '### Lookups failed', '', ...lookupFailures.map((f) => `- ${f}`))
  if (!commit) lines.push('', nothing)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n')
}
// Every lookup failing means GitHub's API is down or refusing us: worth a red run.
const lookups = catalog.apps.filter((a) => !a.pin).length
if (lookups > 0 && lookupFailures.length === lookups) process.exitCode = 1
