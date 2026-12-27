// Tests the dashboard in headless Chrome: the search, the sections and the wall of icons in the hero.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from '../helpers.mjs'
import { withBrowser } from './helpers.mjs'

async function buildDist() {
  const dir = tempDir()
  const releases = { 'o/a': [release('v1', { 'index.html': page('app'), 'main.js': '' })] }
  const names = { photocraft: 'Photo', vectorcraft: 'Vector', wordcraft: 'Word' }
  await buildSite(dir, { releases, apps: Object.entries(names).map(([id, name]) => app(id, 'o/a', { name, alternativeTo: `Big ${name}`, description: { en: `${name} things`, es: `Cosas de ${name}` } })) })
  return join(dir, 'dist')
}

test('the dashboard: search, wall of icons and reduced motion', { timeout: 60_000 }, async () => {
  await withBrowser(await buildDist(), async (browser, site) => {
    const tab = await browser.newPage({ locale: 'en-US' })
    const errors = []
    tab.on('pageerror', (e) => errors.push(e.message))
    await tab.goto(site)
    const visible = () => tab.$$eval('.card', (cards) => cards.filter((c) => c.checkVisibility()).map((c) => c.dataset.id))

    // Enter opens the first match, so with nothing typed it must not open anything.
    await tab.keyboard.press('/')
    await tab.keyboard.press('Enter')
    assert.equal(tab.url(), site)

    // The list has to be correct as soon as a key is typed, even if the animation hasn't finished, because Enter may
    // come right after.
    await tab.fill('#filter', 'vector')
    assert.deepEqual(await visible(), ['vectorcraft'])
    assert.equal(await tab.textContent('#found'), '1 app found')
    await tab.fill('#filter', 'nothing like this')
    assert.deepEqual(await visible(), [])
    assert.equal(await tab.isVisible('.jump a'), false, 'no link to a section the search hides')
    await tab.click('.clear-search')
    assert.deepEqual(await visible(), ['photocraft', 'vectorcraft', 'wordcraft'])
    assert.equal(await tab.evaluate(() => document.activeElement.id), 'filter')

    // The caption names the tile under the pointer, with the naming option chosen.
    const caption = () => tab.innerText('.caption')
    await tab.hover('.tile[data-id="wordcraft"]')
    assert.equal(await caption(), 'Word\nAlternative to Big Word')
    await tab.click('.switch')
    assert.equal(await caption(), 'Big Word\nWord · open source')

    // Without the pointer it moves by itself until it is paused (WCAG 2.2.2).
    await tab.mouse.move(0, 0)
    await tab.waitForFunction(() => !document.querySelector('.caption').innerText.startsWith('Big Word'), null, { timeout: 10_000 })
    await tab.click('.pause')
    const paused = await caption()
    await tab.waitForTimeout(3500)
    assert.equal(await caption(), paused)

    // When the list is scrolled, a section link goes to the start of the section and using the bar doesn't scroll the
    // page.
    await tab.setViewportSize({ width: 1100, height: 300 })
    await tab.emulateMedia({ reducedMotion: 'reduce' }) // avoids waiting for the smooth scrolling
    await tab.evaluate(() => scrollTo(0, document.body.scrollHeight))
    await tab.click('.jump a')
    assert.equal(await tab.evaluate(() => Math.round(document.querySelector('.group').getBoundingClientRect().top)), 88)
    const y = await tab.evaluate(() => (scrollBy({ top: 120, behavior: 'instant' }), scrollY))
    await tab.keyboard.press('/')
    await tab.click('.switch')
    assert.equal(await tab.evaluate(() => scrollY), y)

    // A search from that position brings the results into view below the bar.
    for (const [query, first] of [['photo', '.card'], ['nothing like this', '.empty p']]) {
      await tab.evaluate(() => scrollBy({ top: 120, behavior: 'instant' }))
      await tab.fill('#filter', query)
      const [top, bar] = await tab.evaluate((s) => [s, '.bar'].map((x) => document.querySelector(x).getBoundingClientRect()).map((r, i) => (i ? r.bottom : r.top)), first)
      assert.ok(top >= bar, `${first} at ${top}, under the bar, which ends at ${bar}`)
    }
    await tab.click('.clear-search')

    // The arrow is part of the card's link.
    await tab.evaluate(() => scrollTo(0, 0))
    await tab.locator('.card').first().scrollIntoViewIfNeeded()
    const arrow = await tab.locator('.card .arrow').first().boundingBox()
    await tab.mouse.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2)
    await tab.waitForURL(`${site}photocraft/`)
    await tab.goto(site)

    await tab.fill('#filter', 'word')
    await tab.keyboard.press('Enter')
    await tab.waitForURL(`${site}wordcraft/`)

    // With reduced motion the wall stays still, and the pointer still changes the caption.
    const still = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' })
    await still.goto(site)
    await still.hover('.tile[data-id="wordcraft"]')
    assert.equal(await still.innerText('.caption-name'), 'Word')
    assert.equal(await still.isVisible('.pause'), false)
    assert.deepEqual(await still.$$eval('.tile', (tiles) => tiles.map((t) => t.style.transform)), ['', '', ''])
    assert.deepEqual(errors, [])
  })
})
