// Tests the drafts (site/drafts.js) in headless Chrome, on a site built from a fake release of an app with `drafts`
// that imitates WordCraft's web host mode. Unsaved work has to be kept when the page is closed without saving. It must
// not be offered again if the user saved it or discarded it, or while another tab has it open.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from '../helpers.mjs'
import { withBrowser } from './helpers.mjs'

// WordCraft's part of the contract (apps/wordcraft-web/src/host.rs), with a plain text document. Host mode is only used
// if the canvas has the attribute when the app starts. It sends the events on the canvas and has the commands that
// drafts.js runs. The keys pressed are written in the document, as in the real editor.
const appJs = `
const canvas = document.getElementById('wordcraft_canvas')
const hosted = canvas.dataset.host === 'page'
const doc = { id: 1, text: '', dirty: false, path: null, encrypted: false }
const post = (kind, detail) => canvas.dispatchEvent(new CustomEvent('wordcraft:' + kind, { detail }))
const setDirty = (dirty) => dirty !== doc.dirty && post('dirty', { dirty: (doc.dirty = dirty) })
const bytes = () => new TextEncoder().encode(doc.text).buffer
window.fake = {
  doc,
  hosted,
  calls: [],
  others: [], // other open documents, as view.switchWindows lists them
  saveBeforeCopy: false, // the user saves while a copy is on its way
  recent: JSON.parse(localStorage.getItem('fake-recent') ?? '[]'),
  opened(name, text) {
    Object.assign(doc, { text, path: name })
    setDirty(false)
    fake.listRecent()
  },
  listRecent() {
    fake.recent = [doc.path, ...fake.recent.filter((r) => r !== doc.path)]
    localStorage.setItem('fake-recent', JSON.stringify(fake.recent))
  },
  // Simulates a click on a document of the Recent list. The web version can't read files, so it only logs the reason
  // (frame.rs).
  clickRecent(name) {
    console.warn('[wordcraft_ui_egui::app::frame] ui-egui/src/app/frame.rs:21: ' + name + ': ' + name + ': files are opened through the browser on the web')
  },
  // Simulates a save by the user. The page receives the bytes and the document has no unsaved changes.
  save() {
    post('save', { name: doc.path ?? 'Document1.docx', bytes: bytes(), saveAs: !doc.path })
    doc.path ??= 'Document1.docx'
    setDirty(false)
  },
}
canvas.addEventListener('wordcraft:open', (e) => fake.opened(e.detail.name, new TextDecoder().decode(e.detail.bytes)))
addEventListener('keydown', (e) => {
  if (e.key.length !== 1) return
  doc.text += e.key
  setDirty(true)
})
window.wordcraft = {
  uiInspect: async () => ({ ui: { recent: fake.recent } }),
  async execute(command, params) {
    fake.calls.push(command)
    if (doc.path) fake.listRecent() // WordCraft lists the open document at each command, not when it's saved
    if (command === 'file.info') return { dirty: doc.dirty, path: doc.path, encrypted: doc.encrypted }
    if (command === 'file.save' && params.copy) {
      if (fake.saveBeforeCopy) {
        // The user's save arrives first, and the bytes of the copy arrive when the page has already processed it.
        fake.save()
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      post('save', { name: params.path, bytes: bytes(), saveAs: false })
      return {}
    }
    if (command === 'view.switchWindows') return { documents: [{ id: doc.id, active: true, dirty: doc.dirty }, ...fake.others] }
    if (command === 'file.newFromTemplate') {
      // WordCraft chooses the reader by the extension of the name.
      doc.text = params.path.endsWith('.docx') ? atob(params.data) : 'garbled'
      doc.path = null
      doc.id++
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

    // When typing without a 2 s pause, the copy is still made within 10 s of the first key that isn't in the last copy.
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
    await first.evaluate(() => (fake.doc.path = 'Notas.txt')) // a text file, although the copy is still a .docx
    await first.keyboard.type('hola')
    await first.waitForTimeout(2600)
    const [left] = await drafts(first)
    await first.close({ runBeforeUnload: false }) // nothing runs, as when the browser process ends

    const next = await open(context, site)
    await next.waitForSelector('dialog.webcrafts-drafts[open]')
    assert.deepEqual(await offered(next), ['Notas.txt'])
    await next.click('dialog.webcrafts-drafts .recover')
    await next.waitForFunction(() => fake.calls.includes('ui.backstage'))
    assert.ok(await next.evaluate(() => fake.calls.includes('tools.detachTemplate')), 'the recovered document keeps no template reference')
    assert.deepEqual(await next.evaluate(() => [fake.doc.text, fake.doc.path, fake.doc.dirty]), ['hola', null, true])
    await next.waitForSelector('dialog.webcrafts-drafts', { state: 'detached' })

    // This page keeps its own copy of the recovered document, and the original copy is deleted.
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
    // The document was saved before this page had its own copy, so there is nothing left to offer.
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

// The names of the documents kept for the Recent list.
const files = (tab) =>
  tab.evaluate(
    () =>
      new Promise((resolve) => {
        indexedDB.open('webcrafts-files').onsuccess = (e) => {
          e.target.result.transaction('files').objectStore('files').getAll().onsuccess = (r) => resolve(r.target.result.map((f) => f.name))
        }
      }),
  )

test('a saved document opens from Recent on a later visit, as it was last saved', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    const first = await open(context, site)
    await first.keyboard.type('one')
    await first.evaluate(() => fake.save())
    await first.keyboard.type(' two')
    await first.evaluate(() => fake.save())
    await first.waitForTimeout(300)
    await first.close()

    const next = await open(context, site)
    assert.deepEqual(await next.evaluate(() => fake.recent), ['Document1.docx'], 'saved and closed at once, it is listed all the same')
    await next.evaluate(() => fake.clickRecent('Document1.docx'))
    await next.waitForFunction(() => fake.doc.path)
    assert.deepEqual(await next.evaluate(() => [fake.doc.text, fake.doc.path, fake.doc.dirty]), ['one two', 'Document1.docx', false])
  })
})

test('a document opened from the computer, picked or dropped, opens from Recent on a later visit', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const first = await open(context, site)
    // WordCraft's file picker is an <input> it adds to the page.
    await first.evaluate(() => document.body.append(Object.assign(document.createElement('input'), { type: 'file' })))
    await first.setInputFiles('input[type=file]', { name: 'Picked.odt', mimeType: '', buffer: Buffer.from('picked') })
    await first.evaluate(() => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File(['dropped'], 'Dropped.docx'))
      document.getElementById('wordcraft_canvas').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }))
    })
    await first.waitForTimeout(300)
    assert.deepEqual((await files(first)).sort(), ['Dropped.docx', 'Picked.odt'])
    await first.close()

    const next = await open(context, site)
    for (const [name, text] of [['Picked.odt', 'picked'], ['Dropped.docx', 'dropped']]) {
      await next.evaluate((name) => fake.clickRecent(name), name)
      await next.waitForFunction((name) => fake.doc.path === name, name)
      assert.equal(await next.evaluate(() => fake.doc.text), text)
    }
  })
})

test('a recent document with unsaved work offers that copy first, and opens as saved without it', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    const first = await open(context, site)
    await first.keyboard.type('saved')
    await first.evaluate(() => fake.save())
    await first.keyboard.type(' and more')
    await first.waitForTimeout(2600)
    await first.close({ runBeforeUnload: false })

    const next = await open(context, site)
    await next.click('dialog.webcrafts-drafts .later')
    await next.waitForSelector('dialog.webcrafts-drafts', { state: 'detached' })
    await next.evaluate(() => fake.clickRecent('Document1.docx'))
    await next.waitForSelector('dialog.webcrafts-drafts[open]')
    assert.deepEqual(await offered(next), ['Document1.docx'], 'opening the older version unasked would hide the newer work')
    await next.click('dialog.webcrafts-drafts .later')
    await next.waitForFunction(() => fake.doc.path)
    assert.equal(await next.evaluate(() => fake.doc.text), 'saved')

    await next.evaluate(() => fake.clickRecent('Document1.docx'))
    await next.click('dialog.webcrafts-drafts .recover')
    await next.waitForFunction(() => fake.calls.includes('ui.backstage'))
    await next.waitForTimeout(300)
    assert.deepEqual(await next.evaluate(() => [fake.doc.text, fake.doc.dirty]), ['saved and more', true], 'the saved version does not open over the recovered one')
  })
})

// The message of the next alert, accepted.
const alerted = (tab) =>
  new Promise((resolve) =>
    tab.once('dialog', (d) => {
      resolve(d.message())
      d.accept()
    }),
  )

test('a second copy is not recovered from Recent over the unsaved work of the page', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ locale: 'es-ES' })
    for (const name of ['B.docx', 'C.docx']) {
      const tab = await open(context, site)
      if (name === 'C.docx') await tab.click('dialog.webcrafts-drafts .later')
      await tab.evaluate((name) => fake.opened(name, ''), name)
      await tab.keyboard.type(name[0])
      await tab.waitForTimeout(2600)
      await tab.close({ runBeforeUnload: false })
    }
    const tab = await open(context, site)
    await tab.click('dialog.webcrafts-drafts li:has-text("B.docx") .recover')
    await tab.waitForFunction(() => fake.calls.includes('ui.backstage'))
    await tab.waitForTimeout(2600)
    const said = alerted(tab)
    await tab.evaluate(() => fake.clickRecent('C.docx'))
    assert.match(await said, /«C\.docx».*otra pestaña/)
    assert.deepEqual((await drafts(tab)).map((d) => d.text).sort(), ['B', 'C'], 'a page keeps one copy: recovering C here would delete the one of B')
  })
})

test('work recovered and left unsaved again keeps its name, so Recent offers it; a new document has none', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const first = await open(context, site)
    await first.evaluate(() => fake.opened('Alfa.docx', 'alfa'))
    await first.keyboard.type('2')
    await first.waitForTimeout(2600)
    await first.close({ runBeforeUnload: false })

    const second = await open(context, site)
    await second.click('dialog.webcrafts-drafts .recover')
    await second.waitForFunction(() => fake.calls.includes('ui.backstage'))
    await second.keyboard.type('3')
    await second.waitForTimeout(2600)
    assert.deepEqual((await drafts(second)).map((d) => [d.name, d.text]), [['Alfa.docx', 'alfa23']])
    await second.evaluate(() => Object.assign(fake.doc, { id: 99, text: '' })) // another untitled document in front
    await second.keyboard.type('new')
    await second.waitForTimeout(2600)
    assert.deepEqual((await drafts(second)).map((d) => [d.name, d.text]), [[null, 'new']])
  })
})

test('a recent document this browser has no copy of says so', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext({ locale: 'es-ES' }), site)
    const said = alerted(tab)
    await tab.evaluate(() => fake.clickRecent('Viejo.docx'))
    assert.match(await said, /«Viejo\.docx».*Archivo › Abrir/)
  })
})

test('a document taken off Recent loses its copy; the ones listed, or kept less than a day ago, stay', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const first = await open(context, site)
    await first.evaluate(
      () =>
        new Promise((resolve) => {
          localStorage.setItem('fake-recent', '["Listed.docx"]')
          indexedDB.open('webcrafts-files').onsuccess = (e) => {
            const tx = e.target.result.transaction('files', 'readwrite')
            const put = (name, days) =>
              tx.objectStore('files').put({ id: `wordcraft/${name}`, app: 'wordcraft', name, savedAt: Date.now() - days * 864e5, blob: new Blob(['x']) })
            put('Listed.docx', 90)
            put('Removed.docx', 2)
            put('Just saved.docx', 0)
            tx.oncomplete = () => resolve()
          }
        }),
    )
    await first.close()
    const next = await open(context, site)
    await next.waitForTimeout(500)
    assert.deepEqual((await files(next)).sort(), ['Just saved.docx', 'Listed.docx'])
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
