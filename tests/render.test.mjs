import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCatalog } from '../scripts/lib/catalog.mjs'
import { renderDashboard } from '../scripts/lib/render.mjs'

const catalog = parseCatalog({
  groups: [
    {
      id: 'g',
      name: { en: 'Group', es: 'Grupo' },
      alternativeTo: 'Suite',
      apps: [
        { id: 'ready', name: 'Ready<b>', repo: 'o/ready', alternativeTo: 'Big App', description: { en: 'Ready "app"', es: 'App lista' } },
        { id: 'hosted', name: 'Hosted', repo: 'o/hosted', external: 'https://o.github.io/hosted/', description: { en: 'Hosted' } },
        { id: 'none', name: 'None', repo: 'o/none', experimental: true, description: { en: 'None' } },
        { id: 'broken', name: 'Broken', repo: 'o/broken', description: { en: 'Broken' } },
      ],
    },
  ],
})
const results = {
  ready: { status: 'ok', tag: 'v1.2.3', date: '2026-10-01T10:00:00Z', url: 'https://github.com/o/ready/releases/tag/v1.2.3', asset: 'ready-web-1.2.3.zip' },
  hosted: { status: 'external' },
  none: { status: 'missing' },
  broken: { status: 'failed', error: 'boom' },
}
const html = renderDashboard({ catalog, results, builtAt: '2026-10-18T00:00:00Z', siteRepo: 'me/site' })

test('links installed apps relatively, so the site works under any base path', () => {
  assert.match(html, /<a class="stretch" href="ready\/">/)
  assert.ok(!/href="\/ready/.test(html))
  assert.match(html, /<a class="version" href="https:\/\/github.com\/o\/ready\/releases\/tag\/v1.2.3"/)
  assert.match(html, /<time datetime="2026-10-01T10:00:00Z">2026-10-01<\/time>/)
})

test('external, missing and failed apps', () => {
  assert.match(html, /href="https:\/\/o.github.io\/hosted\/" rel="noopener"/)
  assert.match(html, /Hosted by the project/)
  assert.match(html, /No web release yet/)
  assert.match(html, /Unavailable in this build/)
  assert.match(html, /Experimental/)
  assert.equal((html.match(/class="card disabled"/g) ?? []).length, 2)
})

test('escapes catalog text and renders both languages and namings', () => {
  assert.match(html, /Ready&lt;b&gt;/)
  assert.ok(!html.includes('Ready<b>'))
  assert.match(html, /Ready &quot;app&quot;/)
  assert.match(html, /<span class="l-en">Group<\/span><span class="l-es">Grupo<\/span>/)
  assert.match(html, /<span class="alt">Suite<\/span>/)
  assert.match(html, /<span class="alt">Big App<\/span>/)
  assert.match(html, /href="https:\/\/github.com\/me\/site"/)
  // two of four apps are usable
  assert.match(html, /<span class="l-en">2 open-source alternatives/)
})

test('the clear-data dialog knows every app, and says what it keeps', () => {
  assert.match(html, /<button type="button" class="reset-open"/)
  assert.match(html, /<dialog class="reset"[^>]* data-apps="ready hosted none broken"/)
  assert.match(html, /<span class="l-es">Borrar<\/span>/)
  // it only deletes what is under the site's folder, and says what it keeps
  assert.match(html, /<span class="l-es">No se borran las bases de datos/)
  assert.ok(!/class="shared"/.test(html))
})

test('the wall shows only apps that open, and keyboards and screen readers skip it', () => {
  const tiles = html.match(/<div class="tiles" aria-hidden="true">([\s\S]*?)<\/div>/)[1]
  assert.deepEqual([...tiles.matchAll(/<a [^>]*href="([^"]+)" tabindex="-1"/g)].map((m) => m[1]), ['ready/', 'https://o.github.io/hosted/'])
  // the caption takes up the four columns that two tiles leave free, or its own row when there are too few columns
  assert.match(tiles, /class="caption" style="--span:4"/)
  const five = parseCatalog({ groups: [{ id: 'g', name: { en: 'G' }, apps: Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, repo: 'o/a', description: { en: 'A' } })) }] })
  const all = (result) => renderDashboard({ catalog: five, results: Object.fromEntries(five.apps.map((a) => [a.id, result])), builtAt: '2026-10-18T00:00:00Z' })
  assert.match(all({ status: 'ok', tag: 'v1' }), /--span:6"/)
  assert.ok(!all({ status: 'missing' }).includes('class="wall"'))
})

test('each section has a link that jumps to it', () => {
  assert.match(html, /<a href="#s-g">/)
  assert.match(html, /<section class="group" id="s-g"/)
})
