// scripts/smoke.mjs on a site built from fake releases: --only takes the same list as build.mjs --only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from '../helpers.mjs'

test('smoke --only checks the apps named, spaces after the commas and all', { timeout: 120_000 }, async () => {
  const dir = tempDir()
  const files = { 'index.html': page('app', '') }
  await buildSite(dir, {
    releases: { 'o/a': [release('v1', files)], 'o/b': [release('v1', files)] },
    apps: [app('photocraft', 'o/a'), app('wordcraft', 'o/b')],
  })
  const report = join(dir, 'report.json')
  const smoke = ['--dir', join(dir, 'dist'), '--catalog', join(dir, 'apps.json'), '--wait', '0', '--only', 'photocraft, wordcraft', '--report', report]
  execFileSync(process.execPath, ['scripts/smoke.mjs', ...smoke], { cwd: join(import.meta.dirname, '../..'), env: { ...process.env, GITHUB_STEP_SUMMARY: '' }, stdio: 'ignore' })
  const ok = { ok: true, problems: [] }
  assert.deepEqual(JSON.parse(readFileSync(report, 'utf8')).apps, { photocraft: ok, wordcraft: ok })
})
