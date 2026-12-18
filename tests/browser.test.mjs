import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { findBrowser } from '../scripts/lib/browser.mjs'
import { tempDir } from './helpers.mjs'

test("findBrowser takes the newest of Playwright's Chromium revisions, by number", () => {
  const pw = tempDir()
  for (const rev of ['999', '1200']) {
    mkdirSync(join(pw, `chromium-${rev}`, 'chrome-linux'), { recursive: true })
    writeFileSync(join(pw, `chromium-${rev}`, 'chrome-linux', 'chrome'), '')
  }
  delete process.env.CHROME_PATH
  process.env.PLAYWRIGHT_BROWSERS_PATH = pw
  assert.equal(findBrowser(), join(pw, 'chromium-1200', 'chrome-linux', 'chrome'))
})
