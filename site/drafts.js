// Drafts: copies of unsaved work kept in this browser, for an app that speaks the Craft web host contract
// (WordCraft's apps/wordcraft-web/src/host.rs). The build puts this script right after the app's canvas
// (scripts/lib/install.mjs). While the document has unsaved changes, a copy goes to
// IndexedDB 2 s after the last input, and at least every 10 s while the input goes on. If the page goes away
// without saving (tab or browser closed, crash), the next visit offers the copies back. Saving the document,
// or closing it without saving, deletes its copy; copies nobody comes back for go after 30 days.
//
// Recent documents: the app lists by name the documents opened and saved, but on the web it has no files to read
// them from. This script keeps their bytes in IndexedDB too, and opens them when the user picks one of that list.
//
// In host mode (data-host="page" on the canvas) the app hands every save and export to the page instead of
// downloading it, and doesn't guard leaving the page: both are done here, and this script turns host mode on only
// once they are in place. If it doesn't run (not found, an error, a page that isn't https), the app starts in its
// normal mode, with its own downloads and guard. It runs before the app's module script, which reads the
// attribute when the app starts.
;(() => {
  const app = document.currentScript.dataset.app
  const canvas = document.getElementById(`${app}_canvas`)
  const PAUSE_MS = 2000
  const MAX_WAIT_MS = 10_000
  const DAY_MS = 24 * 3600 * 1000
  const KEEP_MS = 30 * DAY_MS
  // One copy per page: a reload is a new page, so the copy of the one before is offered back.
  const page = crypto.randomUUID()
  // The copy is a save under this name, which tells it apart from the user's own saves.
  const copyName = `webcrafts-draft-${page}.docx`
  // A page holds its lock while it lives, so another tab doesn't offer copies that are still being written.
  const lockOf = (id) => `webcrafts-draft-${id}`
  navigator.locks.request(lockOf(page), () => new Promise(() => {}))

  const lang = (() => {
    try {
      return localStorage.getItem('webcrafts-lang')
    } catch {}
  })() ?? (navigator.language.startsWith('es') ? 'es' : 'en')
  const TEXT = {
    en: {
      title: 'Unsaved work',
      intro: 'These copies of documents that were closed without saving are kept in this browser.',
      untitled: 'Untitled document',
      recover: 'Recover',
      discard: 'Discard',
      later: 'Not now',
      failed: 'The copy could not be opened. It is kept; the browser console says why.',
      busy: (name) => `“${name}” has unsaved work from another visit. This tab already has a document with unsaved changes: save it first, or open WordCraft in another tab to recover “${name}”.`,
      missing: (name) => `This browser has no copy of “${name}”. Open it from your computer with File › Open, and it will open from Recent next time.`,
    },
    es: {
      title: 'Trabajo sin guardar',
      intro: 'Estas copias de documentos que se cerraron sin guardar están guardadas en este navegador.',
      untitled: 'Documento sin título',
      recover: 'Recuperar',
      discard: 'Descartar',
      later: 'Ahora no',
      failed: 'No se pudo abrir la copia. Sigue guardada; la consola del navegador dice por qué.',
      busy: (name) => `«${name}» tiene trabajo sin guardar de otra visita. En esta pestaña ya hay un documento con cambios sin guardar: guárdalo antes, o abre WordCraft en otra pestaña para recuperar «${name}».`,
      missing: (name) => `Este navegador no tiene copia de «${name}». Ábrelo desde tu equipo con Archivo › Abrir y la próxima vez se abrirá desde Recientes.`,
    },
  }[lang === 'es' ? 'es' : 'en']

  const openDb = (name) =>
    new Promise((resolve, reject) => {
      const open = indexedDB.open(`webcrafts-${name}`, 1)
      open.onupgradeneeded = () => open.result.createObjectStore(name, { keyPath: 'id' })
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
  const dbs = { drafts: openDb('drafts'), files: openDb('files') }
  async function store(mode, fn, name = 'drafts') {
    const tx = (await dbs[name]).transaction(name, mode)
    const request = fn(tx.objectStore(name))
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = tx.onabort = () => reject(tx.error)
    })
  }
  const remove = (id) =>
    store('readwrite', (s) => s.delete(id)).then(
      () => true,
      (e) => console.warn('webcrafts drafts:', e),
    )

  const api = (command, params) => window[app].execute(command, params)
  let ready = false
  let dirty = false
  let timer = 0
  let firstChange = 0
  let busy = false
  let again = false
  let name = null // the document's file name, for the list of copies
  let recovered = null // the copy this page recovered: it goes once this page has its own
  let recoveredAs = null // the open document it became, which the app has as untitled, and the name it had
  let kept = false // whether this page has a copy in the store

  // An input while there are unsaved changes: a copy 2 s after the last one, or 10 s after the first not copied yet.
  function changed() {
    if (!ready || !dirty) return
    const now = Date.now()
    firstChange ||= now
    clearTimeout(timer)
    timer = setTimeout(snapshot, Math.max(0, Math.min(PAUSE_MS, firstChange + MAX_WAIT_MS - now)))
  }

  const activeDocument = async () => (await api('view.switchWindows', {})).documents.find((d) => d.active)?.id

  async function snapshot() {
    clearTimeout(timer)
    timer = 0
    if (busy) return void (again = true)
    busy = true
    firstChange = 0
    try {
      const info = await api('file.info', {})
      if (!info.dirty) return
      // A document with a password gets no copy (as the desktop app's recovery does).
      if (info.encrypted) return await remove(page)
      if (info.path) name = info.path.split(/[\\/]/).pop()
      else name = recoveredAs && recoveredAs.document === (await activeDocument()) ? recoveredAs.name : null
      await api('file.save', { copy: true, path: copyName }) // the bytes come in the save event
    } catch (e) {
      console.warn('webcrafts drafts:', e)
    } finally {
      busy = false
      if (again) {
        again = false
        changed()
      }
    }
  }

  async function keep(bytes) {
    // Saved or closed meanwhile: that copy would bring back work the user is done with.
    if (!dirty) return
    kept = true // before the write: a save meanwhile must delete what it writes
    try {
      await store('readwrite', (s) => s.put({ id: page, app, name, savedAt: Date.now(), bytes }))
      if (recovered) await remove(recovered)
      recovered = null
    } catch (e) {
      console.warn('webcrafts drafts: the copy was not kept:', e)
    }
  }

  function download(name, bytes) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([bytes]))
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  }

  canvas.addEventListener(`${app}:save`, (e) => {
    const { name, bytes } = e.detail
    if (name === copyName) return keep(bytes)
    download(name, bytes)
    keepFile(name, new Blob([bytes]))
    // The app adds a saved document to Recent at its next command.
    api('file.info', {}).catch((e) => console.warn('webcrafts drafts:', e))
  })
  canvas.addEventListener(`${app}:dirty`, async (e) => {
    dirty = e.detail.dirty
    if (dirty) return changed()
    clearTimeout(timer)
    timer = 0
    firstChange = 0
    if (!kept && !recovered) return
    // The flag is the front document's: another open document may still have unsaved changes, and the copy may be
    // of it. Then the copy stays.
    try {
      if ((await api('view.switchWindows', {})).documents.some((d) => d.dirty)) return
    } catch (e) {
      console.warn('webcrafts drafts:', e)
    }
    if (dirty) return
    remove(page)
    kept = false
    // The recovered document was saved or closed before this page kept a copy of it.
    if (recovered) remove(recovered)
    recovered = null
  })
  canvas.addEventListener(`${app}:ready`, () => {
    ready = true
    offer().catch((e) => console.warn('webcrafts drafts:', e))
    prune().catch((e) => console.warn('webcrafts drafts:', e))
  })
  for (const type of ['keydown', 'pointerup', 'paste', 'cut', 'drop', 'compositionend']) addEventListener(type, changed, true)
  addEventListener('beforeunload', (e) => dirty && e.preventDefault())
  canvas.dataset.host = 'page'

  const fileId = (name) => `${app}/${name}`
  // Every file, whatever its type: what never gets into Recent (an exported PDF, a picture picked) goes in prune().
  const keepFile = (name, blob) =>
    store('readwrite', (s) => s.put({ id: fileId(name), app, name, savedAt: Date.now(), blob }), 'files').catch((e) =>
      console.warn('webcrafts drafts: the document was not kept for Recent:', e),
    )
  // Documents that come from the computer: the app's file picker is an <input> in the page.
  const keepPicked = (files) => {
    for (const f of files ?? []) keepFile(f.name, f)
  }
  addEventListener('change', (e) => keepPicked(e.target.files), true)
  addEventListener('drop', (e) => keepPicked(e.dataTransfer?.files), true)

  // A click on a recent document reaches the page only as the app's log line that it can't read the file.
  // shortcut: tied to that line's text (WordCraft's frame.rs and io.rs); if it changes, Recent shows the app's own
  // error again. Move to an event of the host contract if WordCraft adds one.
  const warn = console.warn
  console.warn = (...args) => {
    warn.apply(console, args)
    const name = /: (.+): \1: files are opened through the browser on the web$/.exec(args[0])?.[1]
    if (name) openRecent(name).catch((e) => warn('webcrafts drafts:', e))
  }

  async function openRecent(name) {
    // Unsaved work on it that another page left: not to be missed by opening the saved file.
    const drafts = (await leftBehind()).filter((d) => d.name === name)
    if (!drafts.length) return openFile(name)
    // Recovering it here would put its copy over the one of the document this page has unsaved.
    if (dirty || kept || recovered) return alert(TEXT.busy(name))
    show(drafts, () => openFile(name))
  }
  async function openFile(name) {
    const file = await store('readonly', (s) => s.get(fileId(name)), 'files')
    if (!file) return alert(TEXT.missing(name))
    canvas.dispatchEvent(new CustomEvent(`${app}:open`, { detail: { name, bytes: new Uint8Array(await file.blob.arrayBuffer()) } }))
  }

  // Deletes the files not in Recent. A day of grace: another tab's may not be in this one's list yet.
  async function prune() {
    const { recent } = (await window[app].uiInspect()).ui
    for (const f of await store('readonly', (s) => s.getAll(), 'files'))
      if (f.app === app && !recent.includes(f.name) && Date.now() - f.savedAt > DAY_MS) await store('readwrite', (s) => s.delete(f.id), 'files')
  }

  async function leftBehind() {
    const held = new Set((await navigator.locks.query()).held.map((l) => l.name))
    return (await store('readonly', (s) => s.getAll())).filter((d) => d.app === app && !held.has(lockOf(d.id)))
  }

  // The copies other pages left behind: the ones under 30 days old are offered, the rest deleted.
  async function offer() {
    const left = await leftBehind()
    const now = Date.now()
    for (const d of left) if (now - d.savedAt > KEEP_MS) await remove(d.id)
    const drafts = left.filter((d) => now - d.savedAt <= KEEP_MS).sort((a, b) => b.savedAt - a.savedAt)
    if (drafts.length) show(drafts)
  }

  // `without` runs if the dialog closes with nothing recovered.
  function show(drafts, without) {
    let recovering = false
    const dialog = document.createElement('dialog')
    dialog.className = 'webcrafts-drafts'
    dialog.innerHTML = `<style>
.webcrafts-drafts { max-width: 34rem; border: 0; border-radius: 8px; padding: 20px 24px; font: 14px/1.4 system-ui, sans-serif; color: #222; box-shadow: 0 8px 32px #0004 }
.webcrafts-drafts::backdrop { background: #0005 }
.webcrafts-drafts h2 { margin: 0 0 6px; font-size: 18px }
.webcrafts-drafts p { margin: 0 0 12px; color: #555 }
.webcrafts-drafts ul { list-style: none; margin: 0 0 16px; padding: 0 }
.webcrafts-drafts li { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-top: 1px solid #ddd }
.webcrafts-drafts li span { flex: 1; overflow-wrap: anywhere }
.webcrafts-drafts small { display: block; color: #666 }
.webcrafts-drafts button { font: inherit; padding: 4px 12px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer }
.webcrafts-drafts button.recover { background: #2b6cd4; border-color: #2b6cd4; color: #fff }
.webcrafts-drafts .later { float: right }
</style><h2></h2><p></p><ul></ul><button class="later"></button>`
    dialog.querySelector('h2').textContent = TEXT.title
    dialog.querySelector('p').textContent = TEXT.intro
    dialog.querySelector('.later').textContent = TEXT.later
    dialog.querySelector('.later').onclick = () => dialog.close()
    const when = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' })
    const list = dialog.querySelector('ul')
    for (const d of drafts) {
      const li = document.createElement('li')
      li.innerHTML = '<span><b></b><small></small></span><button class="recover"></button><button class="discard"></button>'
      li.querySelector('b').textContent = d.name ?? TEXT.untitled
      li.querySelector('small').textContent = when.format(d.savedAt)
      li.querySelector('.recover').textContent = TEXT.recover
      li.querySelector('.discard').textContent = TEXT.discard
      // One per page: this page keeps a copy of its open document only, so the others wait for another visit.
      li.querySelector('.recover').onclick = async () => {
        recovering = true
        dialog.close()
        try {
          // A new document with no file, as the desktop app restores. The copy is a .docx whatever the document's
          // own file was, and the app reads by the name's extension. The template the call attaches goes again.
          await api('file.newFromTemplate', { path: 'Document.docx', data: await base64(d.bytes), replaceBlank: true })
          recovered = d.id
          recoveredAs = { document: await activeDocument(), name: d.name }
          await api('tools.detachTemplate', {})
          await api('ui.backstage', { value: false }) // out of File › Home, onto the document
        } catch (e) {
          console.warn('webcrafts drafts: the copy could not be opened:', e)
          alert(TEXT.failed)
        }
      }
      li.querySelector('.discard').onclick = async () => {
        if (!(await remove(d.id))) return
        li.remove()
        if (!list.children.length) dialog.close()
      }
      list.append(li)
    }
    dialog.addEventListener('close', () => {
      dialog.remove()
      if (!recovering) without?.()
    })
    document.body.append(dialog)
    dialog.showModal()
  }

  const base64 = (bytes) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(new Blob([bytes]))
    })
})()
