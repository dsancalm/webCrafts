// Drafts (site/drafts.js) in headless Chrome, on a site built from a fake release of an app with `drafts`: a
// stand-in for WordCraft's web host mode. Unsaved work has to survive the page going away without saving, and
// must not come back once the user saved it, threw it away, or another open tab is still working on it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from '../helpers.mjs'
import { withBrowser } from './helpers.mjs'

// WordCraft's side of the contract (apps/wordcraft-web/src/host.rs): host mode only if the canvas says so when it
// starts, events on the canvas, and the commands drafts.js runs, over a document that is plain text. Keys type into
// it, as they do into the real editor.
const appJs = `
const canvas = document.getElementById('wordcraft_canvas')
const hosted = canvas.dataset.host === 'page'
const doc = { text: '', dirty: false, path: null, encrypted: false }
const post = (kind, detail) => canvas.dispatchEvent(new CustomEvent('wordcraft:' + kind, { detail }))
const setDirty = (dirty) => dirty !== doc.dirty && post('dirty', { dirty: (doc.dirty = dirty) })
const bytes = () => new TextEncoder().encode(doc.text).buffer
window.fake = {
  doc,
  hosted,
  calls: [],
  others: [], // other open documents, as view.switchWindows lists them
  saveBeforeCopy: false, // the user saves while a copy is on its way
  // The user's Save: the bytes go to the page, and the document is clean.
  save() {
    post('save', { name: doc.path ?? 'Document1.docx', bytes: bytes(), saveAs: !doc.path })
    doc.path ??= 'Document1.docx'
    setDirty(false)
  },
}
addEventListener('keydown', (e) => {
  if (e.key.length !== 1) return
  doc.text += e.key
  setDirty(true)
})
window.wordcraft = {
  async execute(command, params) {
    fake.calls.push(command)
    if (command === 'file.info') return { dirty: doc.dirty, path: doc.path, encrypted: doc.encrypted }
    if (command === 'file.save' && params.copy) {
      if (fake.saveBeforeCopy) {
        // The user's Save lands first, and the copy's bytes only once the page has dealt with it.
        fake.save()
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      post('save', { name: params.path, bytes: bytes(), saveAs: false })
      return {}
    }
    if (command === 'view.switchWindows') return { documents: [{ active: true, dirty: doc.dirty }, ...fake.others] }
    if (command === 'file.newFromTemplate') {
      // WordCraft picks the reader by the name's extension.
      doc.text = params.path.endsWith('.docx') ? atob(params.data) : 'garbled'
      doc.path = null
      setDirty(true)
      return {}
    }
    if (command === 'ui.backstage' || command === 'tools.detachTemplate') return {}
    throw new Error('unknown command ' + command)
  },
}
if (hosted) {
  post('ready', { version: '1', appVersion: '0', file: false })
  post('dirty', { dirty: false })
}
document.title = 'started'
`

const dir = tempDir()
await buildSite(dir, {
  releases: { 'o/word': [release('v1', { 'index.html': page('app', '<canvas id="wordcraft_canvas"></canvas><script type="module" src="./main.js"></script>'), 'main.js': appJs })] },
  apps: [app('wordcraft', 'o/word', { drafts: true })],
})
const dist = join(dir, 'dist')

async function open(context, site) {
  const tab = await context.newPage()
  await tab.goto(`${site}wordcraft/`)
  await tab.waitForFunction(() => document.title === 'started')
  return tab
}

// The copies kept in the browser, with their text.
const drafts = (tab) =>
  tab.evaluate(
    () =>
      new Promise((resolve) => {
        indexedDB.open('webcrafts-drafts').onsuccess = (e) => {
          e.target.result.transaction('drafts').objectStore('drafts').getAll().onsuccess = (r) =>
            resolve(r.target.result.map((d) => ({ id: d.id, name: d.name, savedAt: d.savedAt, text: new TextDecoder().decode(d.bytes) })))
        }
      }),
  )
const offered = (tab) => tab.$$eval('dialog.webcrafts-drafts[open] li b', (bs) => bs.map((b) => b.textContent))

test('a copy is kept 2 s after the last key, and every 10 s at most while the typing goes on', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext(), site)
    await tab.keyboard.type('hi')
    await tab.waitForTimeout(1000)
    assert.deepEqual(await drafts(tab), [], 'no copy while the user may still be typing')
    await tab.waitForTimeout(1600)
    assert.deepEqual((await drafts(tab)).map((d) => d.text), ['hi'])

    // Typing without a 2 s pause: the copy still comes, within 10 s of the first key it misses.
    const start = Date.now()
    while (Date.now() - start < 11_000) {
      await tab.keyboard.type('x')
      await tab.waitForTimeout(400)
    }
    const [copy] = await drafts(tab)
    assert.ok(copy.savedAt > start + 8000 && copy.text.length > 20, `copied ${copy.savedAt - start} ms in, ${copy.text.length} chars`)
  })
})

test('a page closed without saving leaves its copy, and the next visit recovers it as an unsaved document', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ locale: 'es-ES' })
    const first = await open(context, site)
    await first.evaluate(() => (fake.doc.path = 'Notas.txt')) // a text file: the copy is a .docx all the same
    await first.keyboard.type('hola')
    await first.waitForTimeout(2600)
    const [left] = await drafts(first)
    await first.close({ runBeforeUnload: false }) // as when the browser is killed: nothing runs

    const next = await open(context, site)
    await next.waitForSelector('dialog.webcrafts-drafts[open]')
    assert.deepEqual(await offered(next), ['Notas.txt'])
    await next.click('dialog.webcrafts-drafts .recover')
    await next.waitForFunction(() => fake.calls.includes('ui.backstage'))
    assert.ok(await next.evaluate(() => fake.calls.includes('tools.detachTemplate')), 'the recovered document keeps no template reference')
    assert.deepEqual(await next.evaluate(() => [fake.doc.text, fake.doc.path, fake.doc.dirty]), ['hola', null, true])
    await next.waitForSelector('dialog.webcrafts-drafts', { state: 'detached' })

    // This page keeps its own copy of the recovered document, and the one it came from goes.
    await next.waitForTimeout(2600)
    const now = await drafts(next)
    assert.equal(now.length, 1)
    assert.notEqual(now[0].id, left.id)
    assert.equal(now[0].text, 'hola')
  })
})

test('saving downloads the file and deletes the copy', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext({ acceptDownloads: true }), site)
    await tab.keyboard.type('done')
    await tab.waitForTimeout(2600)
    assert.equal((await drafts(tab)).length, 1)
    const download = tab.waitForEvent('download')
    await tab.evaluate(() => fake.save())
    assert.equal((await download).suggestedFilename(), 'Document1.docx')
    await tab.waitForTimeout(300)
    assert.deepEqual(await drafts(tab), [])
  })
})

test('a copy is not offered while its tab is open; Discard deletes it; copies over 30 days old go', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const busy = await open(context, site)
    await busy.keyboard.type('still here')
    await busy.waitForTimeout(2600)
    // A copy left 31 days ago.
    await busy.evaluate(
      () =>
        new Promise((resolve) => {
          indexedDB.open('webcrafts-drafts').onsuccess = (e) => {
            const tx = e.target.result.transaction('drafts', 'readwrite')
            tx.objectStore('drafts').put({ id: 'old', app: 'wordcraft', name: 'Old.docx', savedAt: Date.now() - 31 * 864e5, bytes: new ArrayBuffer(1) })
            tx.oncomplete = () => resolve()
          }
        }),
    )

    const other = await open(context, site)
    await other.waitForTimeout(500)
    assert.deepEqual(await offered(other), [], "the open tab's copy isn't offered, nor the old one")
    assert.deepEqual((await drafts(other)).map((d) => d.text), ['still here'], 'the old copy is gone')

    await busy.close({ runBeforeUnload: false })
    const after = await open(context, site)
    await after.waitForSelector('dialog.webcrafts-drafts[open]')
    assert.deepEqual(await offered(after), ['Untitled document'])
    await after.click('dialog.webcrafts-drafts .discard')
    await after.waitForSelector('dialog.webcrafts-drafts', { state: 'detached' })
    assert.deepEqual(await drafts(after), [])
  })
})

test('a document with a password gets no copy', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext(), site)
    await tab.evaluate(() => (fake.doc.encrypted = true))
    await tab.keyboard.type('secret')
    await tab.waitForTimeout(2600)
    assert.deepEqual(await drafts(tab), [])
    assert.ok(await tab.evaluate(() => fake.calls.includes('file.info') && !fake.calls.includes('file.save')))
  })
})

test('leaving with unsaved changes asks first, as WordCraft does on its own', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext(), site)
    await tab.keyboard.type('x')
    const asked = new Promise((resolve) =>
      tab.once('dialog', (d) => {
        resolve(d.type())
        d.dismiss()
      }),
    )
    await tab.close({ runBeforeUnload: true })
    assert.equal(await asked, 'beforeunload')
  })
})

test('a copy that arrives after the user saved is not kept, and a recovered copy goes once its document is saved', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    const tab = await open(context, site)
    await tab.evaluate(() => (fake.saveBeforeCopy = true))
    await tab.keyboard.type('saved')
    await tab.waitForFunction(() => fake.calls.includes('file.save'), null, { timeout: 5000 })
    await tab.waitForTimeout(300)
    assert.deepEqual(await drafts(tab), [], 'a copy of work already saved would be offered back for nothing')

    await tab.evaluate(() => (fake.saveBeforeCopy = false))
    await tab.keyboard.type(' more')
    await tab.waitForTimeout(2600)
    await tab.close({ runBeforeUnload: false })
    const next = await open(context, site)
    await next.waitForSelector('dialog.webcrafts-drafts[open]')
    await next.click('dialog.webcrafts-drafts .recover')
    await next.waitForFunction(() => fake.calls.includes('ui.backstage'))
    // Saved before this page kept a copy of its own: nothing is left to offer.
    await next.evaluate(() => fake.save())
    await next.waitForTimeout(300)
    assert.deepEqual(await drafts(next), [])
  })
})

test('the copy stays while another open document has unsaved changes', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext({ acceptDownloads: true }), site)
    await tab.keyboard.type('first')
    await tab.waitForTimeout(2600)
    await tab.evaluate(() => {
      fake.others = [{ active: false, dirty: true }]
      fake.save()
    })
    await tab.waitForTimeout(300)
    assert.deepEqual((await drafts(tab)).map((d) => d.text), ['first'])
  })
})

test('without the drafts script WordCraft starts in its normal mode (its own downloads and leave guard)', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    await context.route('**/webcrafts-drafts.js', (route) => route.abort())
    const tab = await open(context, site)
    assert.equal(await tab.evaluate(() => fake.hosted), false)
  })
})
