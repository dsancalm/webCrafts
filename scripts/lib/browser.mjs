import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Returns the path of the Chrome or Chromium used by the headless checks (scripts/smoke.mjs, tests/browser/). It looks
// for $CHROME_PATH, then for Playwright's Chromium in $PLAYWRIGHT_BROWSERS_PATH, and then for one installed in the
// system. Undefined when there is none.
export function findBrowser() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const pw = process.env.PLAYWRIGHT_BROWSERS_PATH
  if (pw && existsSync(pw)) {
    for (const d of readdirSync(pw).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
      for (const sub of ['chrome-linux/chrome', 'chrome-linux64/chrome']) if (existsSync(join(pw, d, sub))) return join(pw, d, sub)
    }
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync)
}
