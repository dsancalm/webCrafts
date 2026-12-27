// Tests scripts/smoke.mjs on a site built from fake releases. --only accepts the same list as build.mjs --only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from '../helpers.mjs'

test('smoke --only checks the apps named, spaces after the commas and all', { timeout: 120_000 }, async () => {
  const dir = tempDir()
  await buildSite(dir, {
    releases: {
      'o/a': [release('v1', { 'index.html': page('app', '') })],
      // The error of this app only appears when it is opened.
      'o/b': [release('v1', { 'index.html': page('app', '<script src="./missing.js"></script>') })],
    },
    apps: [app('photocraft', 'o/a'), app('wordcraft', 'o/b')],
  })
  const report = join(dir, 'report.json')
  const smoke = ['--dir', join(dir, 'dist'), '--catalog', join(dir, 'apps.json'), '--wait', '0', '--only', 'photocraft, wordcraft', '--report', report]
  const { status } = spawnSync(process.execPath, ['scripts/smoke.mjs', ...smoke], { cwd: join(import.meta.dirname, '../..'), env: { ...process.env, GITHUB_STEP_SUMMARY: '' }, stdio: 'ignore' })
  assert.equal(status, 1)
  const { apps } = JSON.parse(readFileSync(report, 'utf8'))
  assert.deepEqual(Object.keys(apps), ['photocraft', 'wordcraft'])
  assert.deepEqual(apps.photocraft, { ok: true, problems: [] })
  assert.equal(apps.wordcraft.ok, false)
  assert.match(apps.wordcraft.problems[0], /^wordcraft: 1 failed requests: 404 \/.*\/wordcraft\/missing\.js$/)
})
