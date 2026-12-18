#!/usr/bin/env node
// The app update check (.github/workflows/update.yml): moves each app in versions.lock.json to its newest
// stable release with a web zip (an app with `prerelease: true` in apps.json: its newest release of any
// kind). An app without one stays on the version it has, and an app with `pin` stays on its pinned tag.
// Each app keeps its last 3 tags.
//
//   node scripts/update.mjs [--catalog apps.json] [--lock versions.lock.json] [--cache .cache]
//                           [--verify] [--message-file path]
//
// With --verify, the releases about to be promoted are first built and opened in headless Chrome (the same
// check scripts/smoke.mjs runs for the deploy): one that fails stays on its previous version and is
// reported as held back.
//
// On GitHub Actions (GITHUB_OUTPUT set) it reports `changed` (an app moved to a new release: deploy) and
// `commit` (the file changed: commit it); --message-file gets the commit message.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadCatalog } from './lib/catalog.mjs'
import { listReleases } from './lib/github.mjs'
import { lockedTag, promote, readLock, writeLock } from './lib/lock.mjs'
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
const heldBack = [] // new releases that failed --verify: { app, from, to, reason }
const lookupFailures = []
let lookups = 0
let failures = 0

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
  lookups++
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
    promote(lock, app.id, tag)
    updates.push({ app, from: current, to: tag, line: `${app.name} ${current ? `${current} → ` : ''}${tag}` })
    console.log(`${app.id}: ${current ?? 'nothing'} → ${tag}`)
  } catch (e) {
    failures++
    const text = `${app.id}: ${e.message}; stays on ${current ?? 'nothing'}`
    lookupFailures.push(text)
    warn(text)
  }
}

// Builds the releases about to be promoted into a temporary site and opens them in headless Chrome, the same
// check the deploy runs. Returns the ids that shouldn't be promoted, with the reason.
function verifyUpdates() {
  const rejected = new Map()
  const tmp = mkdtempSync(join(tmpdir(), 'webcrafts-verify-'))
  try {
    const tempLock = join(tmp, 'versions.lock.json')
    writeLock(tempLock, structuredClone(lock), order)
    const ids = updates.map((u) => u.app.id)
    const dist = join(tmp, 'dist')
    const node = process.execPath
    const script = (name) => join(import.meta.dirname, name)
    // The children's output goes to this run's log, but not to its summary or outputs: this run reports on
    // its own.
    const env = { ...process.env }
    delete env.GITHUB_STEP_SUMMARY
    delete env.GITHUB_OUTPUT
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
      return rejected
    }
    const built = JSON.parse(readFileSync(versionsFile, 'utf8')).apps
    // Only the ones that installed are worth opening in the browser.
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
  const kept = []
  for (const u of updates) {
    const reason = rejected.get(u.app.id)
    if (!reason) {
      kept.push(u)
      continue
    }
    if (!before[u.app.id]) {
      // No earlier version to fall back to: it gets installed anyway when the site is built.
      kept.push(u)
      warn(`${u.app.id}: ${u.to} ${reason} and there is no earlier version to stay on; add pin or skipTags in apps.json`)
      continue
    }
    lock.apps[u.app.id] = before[u.app.id]
    heldBack.push({ app: u.app, from: u.from, to: u.to, reason })
    warn(`${u.app.id}: ${u.to} ${reason}; staying on ${u.from}`)
  }
  updates = kept
}

// Apps no longer in the catalog leave the file too. That alone needs no deploy: their removal shipped with it.
const ids = new Set(order)
const dropped = Object.keys(lock.apps).filter((id) => !ids.has(id))
for (const id of dropped) delete lock.apps[id]

const changed = updates.length > 0
const commit = changed || pins.length > 0 || dropped.length > 0
if (commit) writeLock(opts.lock, lock, order)
const message = [
  changed ? `Update ${updates.map((u) => u.line).join(', ')}` : null,
  pins.length ? `Pin ${pins.map((p) => `${p.app.name} ${p.to}`).join(', ')}` : null,
  !changed && !pins.length ? `Drop ${dropped.join(', ')} from versions.lock.json` : null,
].filter(Boolean).join('; ')
if (commit) console.log(`\n${message}`)
else console.log('\nNo app has a new release: nothing to deploy.')

if (opts['message-file'] && commit) writeFileSync(opts['message-file'], `${message}\n`)
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\ncommit=${commit}\n`)
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = []
  if (changed) lines.push('### New releases', '', ...updates.map((u) => `- ${u.line}`))
  if (heldBack.length) {
    lines.push('', '### Held back: the new release failed its check', '', ...heldBack.map((h) => `- ${h.app.name} ${h.to}: ${h.reason}; stays on ${h.from}`))
  }
  if (pins.length) lines.push('', '### Pinned', '', ...pins.map((p) => `- ${p.app.name} at ${p.to}${p.from ? ` (was ${p.from})` : ''}`))
  if (lookupFailures.length) lines.push('', '### Lookups failed', '', ...lookupFailures.map((f) => `- ${f}`))
  if (!commit) lines.push('No app has a new release: nothing to deploy.')
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n')
}
// Every lookup failing means GitHub's API is down or refusing us: worth a red run.
if (lookups > 0 && failures === lookups) process.exitCode = 1
