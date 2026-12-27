#!/usr/bin/env node
// Checks for app updates (.github/workflows/update.yml). It moves each app in versions.lock.json to its newest stable
// release with a web zip, or to its newest release of any kind if it has `prerelease: true` in apps.json. An app
// with no such release stays on its current version, and an app with `pin` stays on its pinned tag. A release is held
// back, and its app stays on its current version, when its license can't go in THIRD-PARTY-NOTICES.md
// (lib/notices.mjs).
//
//   node scripts/update.mjs [--catalog apps.json] [--lock versions.lock.json] [--cache .cache]
//                           [--verify] [--message-file path]
//
// With --verify, the new releases are first built and opened in headless Chrome, with the same check that
// scripts/smoke.mjs runs for the deploy. A release that fails is held back too.
//
// On GitHub Actions (when GITHUB_OUTPUT is set) it writes `changed`, which is true when an app moved to a new release
// and the site has to be deployed. When versions.lock.json changed, the commit message is written to --message-file.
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
    'message-file': { type: 'string' },
  },
})

const catalog = loadCatalog(opts.catalog)
const lock = readLock(opts.lock)
const before = structuredClone(lock.apps)
const order = catalog.apps.map((a) => a.id)
const warn = (text) => {
  console.warn(text)
  if (process.env.GITHUB_ACTIONS) console.log(`::warning::${text}`)
}

let updates = [] // releases to move to: { app, from, to, line }
const pins = [] // pinned apps whose lock entry moves: { app, from, to }
const heldBack = [] // new releases that failed the license check or --verify: { app, from, to, reason }
const lookupFailures = []

for (const app of catalog.apps) {
  const current = lockedTag(lock, app.id)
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
      heldBack.push({ app, from: current ?? 'nothing', to: tag, reason: e.message })
      warn(`${app.id}: ${tag} ${e.message}; staying on ${current ?? 'nothing'}`)
      continue
    }
    promote(lock, app.id, tag)
    updates.push({ app, from: current, to: tag, line: `${app.name} ${current ? `${current} → ` : ''}${tag}` })
    console.log(`${app.id}: ${current ?? 'nothing'} → ${tag}`)
  } catch (e) {
    const text = `${app.id}: ${e.message}; stays on ${current ?? 'nothing'}`
    lookupFailures.push(text)
    warn(text)
  }
}

// Runs the --verify check described above. Returns the ids that shouldn't be promoted, with the reason.
function verifyUpdates() {
  const tmp = mkdtempSync(join(tmpdir(), 'webcrafts-verify-'))
  try {
    const tempLock = join(tmp, 'versions.lock.json')
    writeLock(tempLock, lock, order)
    const ids = updates.map((u) => u.app.id)
    const dist = join(tmp, 'dist')
    const node = process.execPath
    const script = (name) => join(import.meta.dirname, name)
    // The output of the child processes goes to the log of this run, but not to its summary or outputs, which this
    // script writes itself.
    const { GITHUB_STEP_SUMMARY, GITHUB_OUTPUT, ...env } = process.env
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
      // The build failed. If versions.json was written, it says which app failed and why.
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
        // Some page failed. The report says which one.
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
      // There is no earlier version to go back to, so the app is installed anyway when the site is built.
      warn(`${u.app.id}: ${u.to} ${reason} and there is no earlier version to stay on; add pin or skipTags in apps.json`)
      return true
    }
    lock.apps[u.app.id] = before[u.app.id]
    heldBack.push({ app: u.app, from: u.from, to: u.to, reason })
    warn(`${u.app.id}: ${u.to} ${reason}; staying on ${u.from}`)
    return false
  })
}

// Apps that are no longer in the catalog are removed from the file too. This doesn't need a deploy by itself, because
// the commit that removed them from the catalog was already deployed.
const dropped = Object.keys(lock.apps).filter((id) => !order.includes(id))

const changed = updates.length > 0
const commit = changed || pins.length > 0 || dropped.length > 0
if (commit) writeLock(opts.lock, lock, order)
const message = [
  changed ? `Update ${updates.map((u) => u.line).join(', ')}` : null,
  pins.length ? `Pin ${pins.map((p) => `${p.app.name} ${p.to}`).join(', ')}` : null,
  !changed && !pins.length ? `Drop ${dropped.join(', ')} from versions.lock.json` : null,
].filter(Boolean).join('; ')
const nothing = heldBack.length ? 'Nothing to deploy.' : 'No app has a new release: nothing to deploy.'
console.log(`\n${commit ? message : nothing}`)

if (opts['message-file'] && commit) writeFileSync(opts['message-file'], `${message}\n`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`)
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
// If every lookup fails, GitHub's API is down or rejecting our requests, so the run is marked as failed.
const lookups = catalog.apps.filter((a) => !a.pin).length
if (lookups > 0 && lookupFailures.length === lookups) process.exitCode = 1
