// Tests the drafts and recent files (site/drafts.js) of the Craft apps other than WordCraft, which has its own tests in
// drafts.test.mjs. They run in headless Chrome, on a site built from fake releases, with a fake GridCraft page API and
// an app that only has recent files.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { app, buildSite, page, release, tempDir } from '../helpers.mjs'
import { withBrowser } from './helpers.mjs'

// GridCraft's API for a workbook with a single cell of plain text. As in the real app, its file commands first confirm
// the cell being edited, and typing after that replaces the content of the cell.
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
  keyMeanwhile: null, // a key pressed while the page is being told the app's state
  formats: [],
  reserved: false, // the workbook has a password to modify
  save(name = book.title) {
    enter()
    post('save', { name, bytes: new TextEncoder().encode(cell).buffer })
    book.title = name
    setDirty(false)
  },
  // File › Open.
  ask() {
    const input = document.createElement('input')
    Object.assign(input, { type: 'file', accept: '.xlsx,.xlsm,.csv' })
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
  async uiInspect() {
    const state = { documents: [{ ...book }], activeDocument: 0, mode: editor === null ? 'Ready' : 'Enter' }
    if (fake.keyMeanwhile) dispatchEvent(new KeyboardEvent('keydown', { key: fake.keyMeanwhile }))
    return state
  },
  async execute(command, params) {
    enter()
    if (command === 'file.saveBytes') return fake.formats.push(params.format), { base64: btoa(cell) }
    if (command === 'file.open') {
      if (fake.reserved && !params.readOnly) throw new Error('reserved by its author')
      return void opened(params.name, atob(params.base64))
    }
    if (command === 'file.properties') return void setDirty(true)
    throw new Error('unknown command ' + command)
  },
}
post('ready', {})
document.title = 'started'
`

// An app in its normal mode, which opens with an <input> and saves with a download link or the browser's save dialog.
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
// Picks a file in the browser's own picker. It only works if the app gets to open it.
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

    // Several cells are typed without a pause, and the copy is made between two of them.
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

test('a key pressed while a copy is being decided is not cut off', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext(), site)
    await tab.keyboard.type('1')
    await tab.keyboard.press('Enter')
    await tab.evaluate(() => {
      const inspect = gridcraft.uiInspect
      let calls = 0
      gridcraft.uiInspect = () => {
        fake.keyMeanwhile = ++calls === 2 ? 'x' : null // after the app said it's Ready
        return inspect()
      }
    })
    await tab.waitForTimeout(2600)
    await tab.keyboard.type('y')
    await tab.keyboard.press('Enter')
    assert.equal(await tab.evaluate(() => fake.cell()), 'xy')
  })
})

test('a workbook with macros keeps them in its copy, and its format when it comes back', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const first = await open(context, site)
    await pick(first, 'Macros.xlsm', '1')
    await first.keyboard.type('2')
    await first.keyboard.press('Enter')
    await first.waitForTimeout(2600)
    assert.deepEqual(await first.evaluate(() => fake.formats), ['xlsm'], 'an .xlsx has no macros')
    await first.close({ runBeforeUnload: false })
    const next = await open(context, site)
    await next.evaluate(() => (fake.reserved = true))
    await next.click(`${DIALOG} .recover`)
    await next.waitForFunction(() => fake.book.dirty, null, { timeout: 3000 }) // also with a password to modify
    assert.equal(await next.evaluate(() => fake.book.title), 'Macros.xlsm')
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
    await next.waitForFunction(() => fake.cancelled === 1) // the app waits for an answer, and without one it may not ask again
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
    await pick(next, 'Fourth.xlsx', 'fourth') // there are no recent files left, so the browser's picker opens directly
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

test('unsaved work under the name without extension is offered too, but not over the unsaved work of the page', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext()
    const first = await open(context, site)
    await pick(first, 'Deck.xlsx', 'old')
    await first.evaluate(() => (fake.book.title = 'Deck')) // as DeckCraft and FigCraft name it
    await first.keyboard.type('newer')
    await first.keyboard.press('Enter')
    await first.waitForTimeout(2600)
    await first.close({ runBeforeUnload: false })

    const next = await open(context, site)
    await next.click(`${DIALOG} .later`)
    await next.keyboard.type('mine')
    await next.keyboard.press('Enter')
    const said = new Promise((resolve) =>
      next.once('dialog', (d) => {
        resolve(d.message())
        d.accept()
      }),
    )
    await next.evaluate(() => fake.ask())
    await next.click(`${DIALOG} .recover`)
    assert.match(await said, /“Deck\.xlsx” has unsaved work/)
    await next.waitForTimeout(2600)
    assert.deepEqual((await kept(next, 'drafts')).map(([, text]) => text).sort(), ['mine', 'newer'], 'a page keeps one copy: recovering here would delete the other')
    assert.equal(await next.evaluate(() => fake.cancelled), 1)
  })
})

test('a recent file opens as another tab last saved it', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    const one = await open(context, site)
    await pick(one, 'Shared.xlsx', 'v1')
    const two = await open(context, site)
    await two.keyboard.type('v2')
    await two.evaluate(() => fake.save('Shared.xlsx'))
    await two.waitForTimeout(300)
    await one.evaluate(() => fake.ask())
    await one.click(`${DIALOG} .recover`)
    await one.waitForFunction(() => fake.cell() === 'v2', null, { timeout: 3000 })
  })
})

// When the window gets the focus, FigCraft waits 1 s and assumes that its picker was closed without choosing a file.
test('switching windows with the recent files open does not cancel the pick', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext(), site)
    await pick(tab, 'Kept.xlsx', 'kept')
    await tab.evaluate(() => {
      window.focuses = []
      addEventListener('focus', () => focuses.push(document.querySelector('dialog') ? 'open' : 'closed'))
      fake.ask()
      dispatchEvent(new Event('focus'))
    })
    assert.deepEqual(await tab.evaluate(() => focuses), [])
    await tab.click(`${DIALOG} .recover`)
    await tab.waitForFunction(() => focuses.length)
    assert.deepEqual(await tab.evaluate(() => focuses), ['closed'], 'the app hears of it once it has its file')
    await tab.evaluate(() => dispatchEvent(new Event('focus')))
    assert.equal(await tab.evaluate(() => focuses.length), 2)
    // With the browser's own picker, the app receives the event as usual.
    await tab.evaluate(() => fake.ask())
    await Promise.all([tab.waitForEvent('filechooser', { timeout: 5000 }), tab.click(`${DIALOG} .other`)])
    await tab.evaluate(() => dispatchEvent(new Event('focus')))
    assert.ok((await tab.evaluate(() => focuses.length)) > 2)
  })
})

test('an app that only has recent files stays in its normal mode, and what it saves is kept', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const context = await browser.newContext({ acceptDownloads: true })
    // The browser's save dialog can't be controlled from a test, so a file of the page's private storage is used
    // instead.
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

test('the last 20 documents are kept, apart from the pictures; the files of a folder are not', { timeout: 120_000 }, async () => {
  await withBrowser(dist, async (browser, site) => {
    const tab = await open(await browser.newContext({ acceptDownloads: true }), site)
    await tab.evaluate(async () => {
      const add = (files) => {
        const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true })
        document.body.append(input)
        const picked = new DataTransfer()
        for (const f of files) picked.items.add(f)
        input.files = picked.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return new Promise((resolve) => setTimeout(resolve, 40))
      }
      for (let n = 1; n <= 22; n++) await add([new File(['x'], `F${n}.xlsx`)])
      for (let n = 1; n <= 21; n++) await add([new File(['x'], `P${n}.png`)])
      await add(Array.from({ length: 21 }, (_, n) => new File(['x'], `Many${n}.xlsx`)))
      await add([Object.defineProperty(new File(['x'], 'Inside.xlsx'), 'webkitRelativePath', { value: 'folder/Inside.xlsx' })])
    })
    await tab.waitForTimeout(800)
    const names = (await kept(tab, 'files')).map(([name]) => name)
    assert.deepEqual(
      names.sort(),
      [...Array.from({ length: 20 }, (_, n) => `F${n + 3}.xlsx`), ...Array.from({ length: 20 }, (_, n) => `P${n + 2}.png`)].sort(),
    )
  })
})
