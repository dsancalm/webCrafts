// Drafts and recent files (site/drafts.js) for the Crafts other than WordCraft (drafts.test.mjs), in headless Chrome, on
// a site built from fake releases: GridCraft's side of the page API, and an app that only has recent files.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from '../helpers.mjs'
import { withBrowser } from './helpers.mjs'

// GridCraft's API over a workbook of one cell, plain text. Its file commands enter the cell being typed first, and typing
// after that replaces what the cell had, as in the real app.
const gridJs = `
const canvas = document.getElementById('gridcraft_canvas')
const book = { title: 'Book1', dirty: false }
let cell = ''
let editor = null
const post = (kind, detail) => canvas.dispatchEvent(new CustomEvent('gridcraft:' + kind, { detail }))
const setDirty = (dirty) => dirty !== book.dirty && post('dirty', { dirty: (book.dirty = dirty) })
const enter = () => {
  if (editor !== null) cell = editor
  editor = null
}
const opened = (title, text) => {
  Object.assign(book, { title })
  cell = text
  editor = null
  setDirty(false)
}
window.fake = {
  book,
  hosted: canvas.dataset.host === 'page',
  cell: () => cell,
  cancelled: 0,
  save(name = book.title) {
    enter()
    post('save', { name, bytes: new TextEncoder().encode(cell).buffer })
    book.title = name
    setDirty(false)
  },
  // File › Open.
  ask() {
    const input = document.createElement('input')
    Object.assign(input, { type: 'file', accept: '.xlsx,.csv' })
    input.addEventListener('change', async () => opened(input.files[0].name, await input.files[0].text()))
    input.addEventListener('cancel', () => fake.cancelled++)
    input.click()
  },
}
addEventListener('keydown', (e) => {
  if (e.key === 'Enter') enter()
  if (e.key.length !== 1) return
  editor = (editor ?? '') + e.key
  setDirty(true)
})
window.gridcraft = {
  uiInspect: async () => ({ documents: [{ ...book }], activeDocument: 0, mode: editor === null ? 'Ready' : 'Enter' }),
  async execute(command, params) {
    enter()
    if (command === 'file.saveBytes') return { base64: btoa(cell) }
    if (command === 'file.open') return void opened(params.name, atob(params.base64))
    if (command === 'file.properties') return void setDirty(true)
    throw new Error('unknown command ' + command)
  },
}
post('ready', {})
document.title = 'started'
`

// An app in its normal mode: an <input> to open, and a download link or the browser's save dialog to save.
const pdfJs = `
window.fake = {
  hosted: Boolean(document.querySelector('canvas').dataset.host),
  opened: [],
  ask(accept = '.pdf') {
    const input = document.createElement('input')
    Object.assign(input, { type: 'file', accept })
    input.addEventListener('change', async () => fake.opened.push([input.files[0].name, await input.files[0].text()]))
    document.body.append(input)
    input.click()
  },
  download(name, text) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text]))
    a.download = name
    a.click()
    URL.revokeObjectURL(a.href)
  },
  async saveAs(name, text) {
    const file = await (await showSaveFilePicker({ suggestedName: name })).createWritable()
    await file.write(text)
    await file.close()
  },
}
document.title = 'started'
`

const dir = tempDir()
const files = (id, js) => ({ 'index.html': page('app', `<canvas id="${id}_canvas"></canvas><script type="module" src="./main.js"></script>`), 'main.js': js })
await buildSite(dir, {
  releases: { 'o/grid': [release('v1', files('gridcraft', gridJs))], 'o/pdf': [release('v1', files('pdfcraft', pdfJs))] },
  apps: [app('gridcraft', 'o/grid', { drafts: true }), app('pdfcraft', 'o/pdf', { recents: true })],
})
const dist = join(dir, 'dist')

async function open(context, site, id = 'gridcraft') {
  const tab = await context.newPage()
  await tab.goto(`${site}${id}/`)
  await tab.waitForFunction(() => document.title === 'started')
  await tab.waitForTimeout(200) // the script reads the recent files at start
  return tab
}

const kept = (tab, name) =>
  tab.evaluate(
    (name) =>
      new Promise((resolve) => {
        indexedDB.open(`webcrafts-${name}`).onsuccess = (e) => {
          e.target.result.transaction(name).objectStore(name).getAll().onsuccess = async (r) =>
            resolve(await Promise.all(r.target.result.map(async (d) => [d.name, await new Blob([d.bytes ?? d.blob]).text()])))
        }
      }),
    name,
  )
const DIALOG = 'dialog.webcrafts-drafts'
const listed = (tab) => tab.$$eval(`${DIALOG}[open] li b`, (bs) => bs.map((b) => b.textContent))
// Picks a file in the browser's own picker, which the app has to reach for this to work.
async function pick(tab, name, text) {
  const [chooser] = await Promise.all([tab.waitForEvent('filechooser', { timeout: 5000 }), tab.evaluate(() => fake.ask())])
  await chooser.setFiles({ name, mimeType: '', buffer: Buffer.from(text) })
  await tab.waitForTimeout(300)
}

test('unsaved work comes back on the next visit, still unsaved, and saving it deletes the copy', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    const first = await open(context, site)
    assert.ok(await first.evaluate(() => fake.hosted))
    await first.keyboard.type('42')
    await first.keyboard.press('Enter')
    await first.waitForTimeout(2600)
    assert.deepEqual(await kept(first, 'drafts'), [['Book1', '42']])
    await first.close({ runBeforeUnload: false })

    const next = await open(context, site)
    await next.click(`${DIALOG} .recover`)
    await next.waitForFunction(() => fake.book.dirty)
    assert.deepEqual(await next.evaluate(() => [fake.cell(), fake.book.title]), ['42', 'Book1.xlsx'])
    await next.waitForTimeout(2600)
    assert.deepEqual(await kept(next, 'drafts'), [['Book1.xlsx', '42']], 'its own copy, and not the one it came from')
    const download = next.waitForEvent('download')
    await next.evaluate(() => fake.save())
    assert.equal((await download).suggestedFilename(), 'Book1.xlsx')
    await next.waitForTimeout(300)
    assert.deepEqual(await kept(next, 'drafts'), [])
  })
})

test('a copy never enters the cell being typed: it waits for it, also past the 10 s', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext(), site)
    await tab.keyboard.type('abc')
    await tab.waitForTimeout(3000)
    await tab.keyboard.type('def')
    await tab.keyboard.press('Enter')
    assert.equal(await tab.evaluate(() => fake.cell()), 'abcdef', 'a copy in the pause would have left only "def"')

    // Cell after cell with no pause: the copy comes between two of them.
    const start = Date.now()
    for (let n = 0; Date.now() - start < 12_000; n++) {
      await tab.keyboard.type(`w${n}`, { delay: 40 })
      await tab.keyboard.press('Enter')
      assert.equal(await tab.evaluate(() => fake.cell()), `w${n}`)
      await tab.waitForTimeout(40)
    }
    assert.match((await kept(tab, 'drafts'))[0]?.[1] ?? 'no copy', /^w\d+$/)
  })
})

test('a workbook opened with a password gets no copy', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext(), site)
    await pick(tab, 'Secret.xlsx', Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))
    await tab.keyboard.type('1')
    await tab.keyboard.press('Enter')
    await tab.waitForTimeout(2600)
    assert.deepEqual(await kept(tab, 'drafts'), [])
  })
})

test('when the app asks for a file, the recent ones come first; the picker stays one click away', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    const first = await open(context, site)
    await pick(first, 'Picked.xlsx', 'picked')
    await first.keyboard.type('new')
    await first.evaluate(() => {
      fake.save('Saved.xlsx')
      fake.save('Export.pdf')
    })
    await first.waitForTimeout(300)
    await first.close()

    const next = await open(context, site)
    await next.evaluate(() => fake.ask())
    assert.deepEqual(await listed(next), ['Saved.xlsx', 'Picked.xlsx'], 'the newest first, and no exports')
    await next.keyboard.press('Escape')
    await next.waitForFunction(() => fake.cancelled === 1) // the app waits for an answer: without one it may never ask again
    await next.evaluate(() => fake.ask())
    await next.click(`${DIALOG} li:has-text("Picked.xlsx") .recover`)
    await next.waitForFunction(() => fake.book.title === 'Picked.xlsx')
    assert.equal(await next.evaluate(() => fake.cell()), 'picked')

    await next.evaluate(() => fake.ask())
    const [chooser] = await Promise.all([next.waitForEvent('filechooser', { timeout: 5000 }), next.click(`${DIALOG} .other`)])
    await chooser.setFiles({ name: 'Third.csv', mimeType: '', buffer: Buffer.from('third') })
    await next.waitForFunction(() => fake.book.title === 'Third.csv')

    await next.evaluate(() => fake.ask())
    for (const name of ['Third.csv', 'Picked.xlsx', 'Saved.xlsx']) await next.click(`${DIALOG} li:has-text("${name}") .discard`)
    await next.waitForSelector(DIALOG, { state: 'detached' })
    assert.deepEqual(await kept(next, 'files'), [])
    await pick(next, 'Fourth.xlsx', 'fourth') // with none left, straight to the browser's picker
  })
})

test('a recent file with unsaved work offers that copy first', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const first = await open(context, site)
    await pick(first, 'Sums.xlsx', 'old')
    await first.keyboard.type('newer')
    await first.keyboard.press('Enter')
    await first.waitForTimeout(2600)
    await first.close({ runBeforeUnload: false })

    const next = await open(context, site)
    await next.click(`${DIALOG} .later`)
    await next.waitForSelector(DIALOG, { state: 'detached' })
    await next.evaluate(() => fake.ask())
    await next.click(`${DIALOG} .recover`)
    await next.waitForSelector(`${DIALOG} h2:has-text("Unsaved work")`)
    await next.click(`${DIALOG} .recover`)
    await next.waitForFunction(() => fake.book.dirty)
    assert.equal(await next.evaluate(() => fake.cell()), 'newer')
    assert.equal(await next.evaluate(() => fake.cancelled), 1, 'the app stops waiting for the file it asked for')
  })
})

test('an app that only has recent files stays in its normal mode, and what it saves is kept', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    // The browser's save dialog can't be driven: a file of the page's private storage stands in for the one picked.
    await context.addInitScript(() => {
      window.showSaveFilePicker = async ({ suggestedName }) => (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true })
    })
    const first = await open(context, site, 'pdfcraft')
    assert.equal(await first.evaluate(() => fake.hosted), false)
    await first.evaluate(async () => {
      fake.download('Linked.pdf', 'linked')
      fake.download('Page 1.png', 'an export')
      await fake.saveAs('Chosen.pdf', 'chosen')
    })
    await first.waitForTimeout(500)
    assert.deepEqual((await kept(first, 'files')).sort(), [['Chosen.pdf', 'chosen'], ['Linked.pdf', 'linked']])
    await first.close()

    const next = await open(context, site, 'pdfcraft')
    const [chooser] = await Promise.all([next.waitForEvent('filechooser', { timeout: 5000 }), next.evaluate(() => fake.ask('.png'))])
    await chooser.setFiles([]) // no recent file is of a type it takes
    await next.evaluate(() => fake.ask())
    await next.click(`${DIALOG} li:has-text("Linked.pdf") .recover`)
    await next.waitForFunction(() => fake.opened.length)
    assert.deepEqual(await next.evaluate(() => fake.opened), [['Linked.pdf', 'linked']])
  })
})

test('only the last 20 files of an app are kept', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext({ acceptDownloads: true }), site)
    await tab.evaluate(async () => {
      for (let n = 1; n <= 22; n++) {
        fake.save(`F${n}.xlsx`)
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
    })
    await tab.waitForTimeout(500)
    const names = (await kept(tab, 'files')).map(([name]) => name)
    assert.equal(names.length, 20)
    assert.ok(!names.includes('F1.xlsx') && !names.includes('F2.xlsx') && names.includes('F22.xlsx'))
  })
})
