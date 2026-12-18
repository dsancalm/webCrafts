import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { findBrowser } from '../../scripts/lib/browser.mjs'
import { serve } from '../../scripts/serve.mjs'

// Serves `dist` as the site /webCrafts/ and runs fn(browser, siteUrl) in headless Chrome.
export async function withBrowser(dist, fn) {
  const executablePath = findBrowser()
  assert.ok(executablePath, 'No Chrome/Chromium found: set CHROME_PATH')
  const { server, url } = await serve({ dir: dist, base: '/webCrafts/', port: 0 })
  const browser = await chromium.launch({ executablePath })
  try {
    return await fn(browser, url)
  } finally {
    await browser.close()
    server.close()
  }
}
