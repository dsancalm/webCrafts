#!/usr/bin/env node
// Builds the static site in dist/: the dashboard, plus each app of apps.json unpacked into dist/<id>/. Each app
// comes from the web zip of the release that lib/releases.mjs resolves: its pin, or else its tag in
// versions.lock.json, which scripts/update.mjs keeps up to date.
//
//   node scripts/build.mjs [--out dist] [--cache .cache] [--only id,id] [--list] [--strict] [--catalog apps.json]
//                          [--lock versions.lock.json] [--budget-mb 950] [--pack-all] [--version v1.2.3]
//
//   --only       build just these apps (the others show as unavailable)
//   --list       only print the release each app would be installed from
//   --strict     exit with an error when an app has no web release, or it can't be looked up or installed
//   --budget-mb  maximum size of the site. Over it, apps are packed (their big files are stored gzipped and
//                served by a service worker). If that isn't enough, the biggest app with a hosted copy
//                (`external` in apps.json) is replaced by a link to it, or else the biggest app is left out
//   --pack-all   pack every app that can be packed, whatever the budget. update.mjs --verify uses it to check a
//                new release the way the deployed site may serve it
//   --version    version of webCrafts to record in versions.json, as worked out by scripts/release.mjs. A site that
//                lacks an app because of an error isn't released, so it gets none
//
// Set GITHUB_TOKEN to go over GitHub's limit for anonymous API requests (60 an hour).
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadCatalog } from './lib/catalog.mjs'
import * as github from './lib/github.mjs'
import { discardPack, installZip, packApp, packFiles, walk } from './lib/install.mjs'
import { readLock } from './lib/lock.mjs'
import { resolveRelease } from './lib/releases.mjs'
import { renderDashboard, renderNotFound } from './lib/render.mjs'

// GitHub limits: a published Pages site can be 1 GB at most, and a file stored in git 100 MB at most.
const SITE_LIMIT = 1e9
const FILE_WARN = 100 * 1024 ** 2

const { values: opts } = parseArgs({
  options: {
    out: { type: 'string', default: 'dist' },
    cache: { type: 'string', default: '.cache' },
    only: { type: 'string' },
    list: { type: 'boolean', default: false },
    strict: { type: 'boolean', default: false },
    catalog: { type: 'string', default: 'apps.json' },
    lock: { type: 'string', default: 'versions.lock.json' },
    'budget-mb': { type: 'string', default: '950' },
    'pack-all': { type: 'boolean', default: false },
    version: { type: 'string' },
  },
})

const catalog = loadCatalog(opts.catalog)
const lock = readLock(opts.lock)
const only = opts.only ? new Set(opts.only.split(',').map((s) => s.trim())) : null
for (const id of only ?? []) if (!catalog.apps.some((a) => a.id === id)) throw new Error(`--only: no app "${id}" in apps.json`)
const mb = (n) => `${(n / 1024 ** 2).toFixed(1)} MB`
const warn = (message) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `Warning: ${message}`)

// Runs `fn` over `items`, `limit` at a time.
async function pool(items, limit, fn) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++])
  }))
}

// Returns the release to install, chosen by lib/releases.mjs. Warns when the pinned or locked tag can't be used.
async function resolve(app) {
  const picked = await resolveRelease(app, lock, github, { lockFile: opts.lock })
  if (picked.warning) warn(`${app.id}: ${picked.warning}`)
  return picked.release ? picked : null
}

if (opts.list) {
  await pool(catalog.apps, 4, async (app) => {
    try {
      const r = await resolve(app)
      console.log(r ? `${app.id}: ${r.release.tag_name}${r.release.prerelease ? ' (pre-release)' : ''} ${r.asset.name} ${mb(r.asset.size)}` : `${app.id}: no web release${app.external ? `, links to ${app.external}` : ''}`)
    } catch (e) {
      console.log(`${app.id}: ERROR ${e.message}`)
    }
  })
  process.exit(0)
}

const out = opts.out
rmSync(out, { recursive: true, force: true })
mkdirSync(opts.cache, { recursive: true })
for (const f of ['style.css', 'main.js', 'favicon.svg']) cpSync(join('site', f), join(out, 'assets', f))
cpSync(join('site', 'fonts'), join(out, 'assets', 'fonts'), { recursive: true })
for (const app of catalog.apps) {
  const icon = join('icons', '256', `${app.id}.webp`)
  if (existsSync(icon)) cpSync(icon, join(out, 'icons', `${app.id}.webp`))
  else console.warn(`${app.id}: no ${icon}`)
}

const results = {}
const usedZips = new Set()
let failures = 0

await pool(catalog.apps, 3, async (app) => {
  if (only && !only.has(app.id)) return (results[app.id] = { status: 'skipped' })
  try {
    const picked = await resolve(app)
    if (!picked) {
      if (!app.external) failures++
      results[app.id] = { status: app.external ? 'external' : 'missing' }
      return console.log(`${app.id}: no web release${app.external ? `; linking to ${app.external}` : ''}`)
    }
    const { release, asset } = picked
    const zip = join(opts.cache, `${app.id}-${asset.id}.zip`)
    usedZips.add(zip)
    if (existsSync(zip) && statSync(zip).size === asset.size) {
      console.log(`${app.id}: ${asset.name} (cached)`)
    } else {
      console.log(`${app.id}: downloading ${asset.name} (${mb(asset.size)}) from ${release.tag_name}`)
      await github.downloadAsset(asset, `${zip}.part`)
      renameSync(`${zip}.part`, zip)
    }
    const facts = installZip(zip, join(out, app.id), { app, iconPath: join('icons', `${app.id}.png`), siteDir: 'site' })
    results[app.id] = {
      status: 'ok',
      tag: release.tag_name,
      date: release.published_at,
      url: release.html_url,
      asset: asset.name,
      ...facts,
    }
    console.log(`${app.id}: installed ${release.tag_name}, ${facts.files} files, ${mb(facts.bytes)}${facts.removed.length ? ` (dropped ${facts.removed.join(', ')})` : ''}`)
  } catch (e) {
    failures++
    results[app.id] = { status: app.external ? 'external' : 'failed', error: e.message }
    console.error(`${app.id}: FAILED ${e.message}`)
  }
})

// When the site is over budget, every app that can be packed counts at its packed size. An app with its own service
// worker can't be packed, because ours would take its place. If the site is still too big, apps are removed as
// described in --budget-mb. Then the apps that save the least space are left unpacked while the site fits, so that as
// few apps as possible depend on our worker.
const budget = Number(opts['budget-mb']) * 1024 ** 2
let total = walk(out).reduce((n, f) => n + statSync(f).size, 0)
const plans = {}
if (total > budget || opts['pack-all']) {
  for (const app of catalog.apps.filter((a) => results[a.id].status === 'ok' && !results[a.id].ownWorker)) {
    const plan = packFiles(join(out, app.id))
    if (!plan.packed.length) continue
    plans[app.id] = plan
    total -= plan.saved // counted as packed, although both copies are on disk until packApp
    results[app.id].bytes -= plan.saved
  }
}

while (total > budget) {
  const installed = catalog.apps.filter((a) => results[a.id].status === 'ok').sort((a, b) => results[b.id].bytes - results[a.id].bytes)
  const app = installed.find((a) => a.external) ?? installed[0]
  if (!app) break
  const { bytes, tag } = results[app.id]
  rmSync(join(out, app.id), { recursive: true, force: true })
  delete plans[app.id]
  total -= bytes
  results[app.id] = { status: app.external ? 'external' : 'too-big', reason: 'size', tag, bytes, error: `${tag} is ${mb(bytes)}: over the site's size budget` }
  warn(`${app.id} ${tag} (${mb(bytes)}) doesn't fit the ${opts['budget-mb']} MB budget: ${app.external ? `linking to ${app.external}` : 'left out'}`)
}

for (const id of Object.keys(plans).sort((a, b) => plans[a].saved - plans[b].saved)) {
  if (opts['pack-all'] || total + plans[id].saved > budget) break
  discardPack(join(out, id), plans[id].packed)
  total += plans[id].saved
  results[id].bytes += plans[id].saved
  delete plans[id]
}
for (const [id, plan] of Object.entries(plans)) {
  const { packed, saved } = plan
  packApp(join(out, id), plan, { isolated: catalog.apps.find((a) => a.id === id).isolated, siteDir: 'site' })
  results[id].packed = packed.length
  console.log(`${id}: packed ${packed.length} files, ${mb(saved)} saved, ${mb(results[id].bytes)} stored`)
}

const builtAt = new Date().toISOString()
writeFileSync(join(out, 'index.html'), renderDashboard({ catalog, results, builtAt, siteRepo: process.env.GITHUB_REPOSITORY }))
writeFileSync(join(out, '404.html'), renderNotFound())
writeFileSync(join(out, '.nojekyll'), '')
cpSync('THIRD-PARTY-NOTICES.md', join(out, 'THIRD-PARTY-NOTICES.txt')) // browsers show a .txt instead of downloading it
const versions = Object.fromEntries(
  catalog.apps.map((a) => {
    const { status, reason, tag, date, asset, bytes, packed, error } = results[a.id]
    return [a.id, { status, reason, repo: a.repo, tag, date, asset, bytes, packed, error }]
  }),
)
writeFileSync(join(out, 'versions.json'), JSON.stringify({ version: (!failures && opts.version) || undefined, builtAt, apps: versions }, null, 2) + '\n')

// Zips of old releases and failed downloads only take up cache space. The .tar.gz files come from MailCraft, which is
// no longer in the catalog.
for (const f of readdirSync(opts.cache)) {
  const p = join(opts.cache, f)
  if (/\.(zip|tar\.gz)(\.part)?$/.test(f) && !usedZips.has(p) && !only) rmSync(p, { force: true })
}

// Report.
const files = walk(out)
total = files.reduce((n, f) => n + statSync(f).size, 0)
const big = files.filter((f) => statSync(f).size > FILE_WARN)
const rows = catalog.apps.map((a) => {
  const r = results[a.id]
  const note = [r.packed && `packed (${r.packed} files gzipped)`, r.ownWorker && 'own service worker', r.error].filter(Boolean).join('; ')
  return `| ${a.name} | ${r.status}${r.reason ? ` (${r.reason})` : ''} | ${r.tag ?? ''} | ${r.bytes ? mb(r.bytes) : ''} | ${note.replace(/\|/g, '\\|')} |`
})
const summary = [
  `### webCrafts build`,
  '',
  `| App | Status | Release | Size | Note |`,
  `|---|---|---|---|---|`,
  ...rows,
  '',
  `Site total: **${mb(total)}** (budget ${opts['budget-mb']} MB; GitHub Pages allows 1 GB).`,
  ...big.map((f) => `- Warning: ${f} is ${mb(statSync(f).size)}`),
].join('\n')
console.log(`\n${summary}\n`)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n')

if (total > SITE_LIMIT) {
  console.error(`The site is ${mb(total)}, over GitHub Pages' 1 GB limit.`)
  process.exitCode = 1
}
if (!only && !Object.values(results).some((r) => r.status === 'ok')) {
  console.error('No app could be installed.')
  process.exitCode = 1
}
if (opts.strict && failures) process.exitCode = 1
