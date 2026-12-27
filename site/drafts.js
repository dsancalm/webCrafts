// Drafts and recent files, kept in this browser for the Craft apps. What it can do depends on the app (CRAFTS).
//
// Drafts: copies of unsaved work, for an app that speaks the Craft web host contract (WordCraft's
// apps/wordcraft-web/src/host.rs) and gives a copy of the open document through its page API (window.<app>). The
// build puts this script right after the app's canvas (scripts/lib/install.mjs). While the document has unsaved
// changes, a copy goes to IndexedDB 2 s after the last input, and at least every 10 s while the input goes on. If the
// page goes away without saving (tab or browser closed, crash), the next visit offers the copies back. Saving the
// document, or closing it without saving, deletes its copy; copies nobody comes back for go after 30 days.
//
// Recent files: on the web the apps can't read a file again after it was closed. This script keeps the bytes of what
// is opened and saved in IndexedDB too. WordCraft lists them in its own Recent list, and this script opens the one
// picked there; the other apps have no list on the web, so theirs shows when they ask for a file to open.
//
// In host mode (data-host="page" on the canvas) the app hands every save and export to the page instead of
// downloading it, and doesn't guard leaving the page: both are done here, and this script turns host mode on only
// once they are in place. If it doesn't run (not found, an error, a page that isn't https), the app starts in its
// normal mode, with its own downloads and guard. It runs before the app's module script, which reads the
// attribute when the app starts. Apps with recent files only stay in their normal mode.
;(() => {
  const app = document.currentScript.dataset.app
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
      intro: 'This browser has the following copies of documents that were closed without saving.',
      untitled: 'Untitled document',
      recover: 'Recover',
      discard: 'Discard',
      later: 'Not now',
      failed: 'The copy could not be opened, but it has not been deleted. The browser console shows the reason.',
      busy: (name) => `“${name}” has unsaved work from another visit. This tab already has a document with unsaved changes. To recover “${name}”, save that document first or open the app in another tab.`,
      missing: (name) => `This browser has no copy of “${name}”. Open it from the computer with File › Open. The next time it will open from Recent.`,
      recent: 'Recent files',
      recentIntro: 'Files previously opened or saved in this app. This browser keeps them as they were last saved.',
      open: 'Open',
      forget: 'Remove',
      browse: 'Browse this computer…',
      cancel: 'Cancel',
    },
    es: {
      title: 'Trabajo sin guardar',
      intro: 'Este navegador conserva las siguientes copias de documentos que se cerraron sin guardar.',
      untitled: 'Documento sin título',
      recover: 'Recuperar',
      discard: 'Descartar',
      later: 'Ahora no',
      failed: 'No se ha podido abrir la copia, pero no se ha borrado. La consola del navegador indica el motivo.',
      busy: (name) => `«${name}» tiene trabajo sin guardar de otra visita. En esta pestaña ya hay un documento con cambios sin guardar. Para recuperar «${name}», es necesario guardar antes ese documento o abrir la app en otra pestaña.`,
      missing: (name) => `Este navegador no tiene ninguna copia de «${name}». Es necesario abrirlo desde el equipo con Archivo › Abrir. La próxima vez se abrirá desde Recientes.`,
      recent: 'Archivos recientes',
      recentIntro: 'Archivos abiertos o guardados anteriormente en esta app. Este navegador los conserva tal como se guardaron la última vez.',
      open: 'Abrir',
      forget: 'Quitar',
      browse: 'Buscar en el equipo…',
      cancel: 'Cancelar',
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
  const remove = (id, name) =>
    store('readwrite', (s) => s.delete(id), name).then(
      () => true,
      (e) => console.warn('webcrafts drafts:', e),
    )

  const api = (command, params) => window[app].execute(command, params)
  const stem = (name) => name.replace(/\.[a-z]\w*$/i, '')

  // What this script knows of each app. `saves`: the extensions of the files it saves its documents in (the rest of what
  // it writes are exports, not kept as recent files). An app with `front` keeps drafts too:
  // - front: the document in front ({ dirty, name, locked, typing }: `locked` for one with a password, `typing` if a copy
  //   now would cut the typing short), or nothing;
  // - copy: its bytes in base64, leaving it as it is (WordCraft's come in a save event);
  // - recover(name, base64): opens that copy, of the document `name`, with unsaved changes. An app that opens it as saved
  //   gets an edit that changes nothing, so that it asks before closing it.
  // The apps left out keep their work in the browser on their own (LightCraft, LightCraft Classic, FilmCraft, EffectCraft,
  // FireCraft, SolidCraft) or have no file to open again (NoteCraft).
  const CRAFTS = {
    wordcraft: {
      saves: /./,
      front: async () => {
        const { dirty, encrypted, path } = await api('file.info', {})
        if (!dirty || encrypted) return { dirty, locked: encrypted }
        if (path) return { dirty, name: path.split(/[\\/]/).pop() }
        return { dirty, name: recoveredAs && recoveredAs.document === (await activeDocument()) ? recoveredAs.name : null }
      },
      copy: () => api('file.save', { copy: true, path: copyName }).then(() => {}),
      // A new document with no file, as the desktop app restores. The copy is a .docx whatever the document's own file
      // was, and the app reads by the name's extension. The template the call attaches goes again.
      recover: async (name, data) => {
        await api('file.newFromTemplate', { path: 'Document.docx', data, replaceBlank: true })
        recoveredAs = { document: await activeDocument(), name }
        await api('tools.detachTemplate', {})
        await api('ui.backstage', { value: false }) // out of File › Home, onto the document
      },
      // Its dirty event is the front document's; the other apps' is of all the open ones.
      othersDirty: async () => (await api('view.switchWindows', {})).documents.some((d) => d.dirty),
    },
    gridcraft: {
      saves: /\.xls[xm]$/i,
      // Its file commands enter the cell or the text box being typed first, and the next keys would replace what they
      // entered. So no copy until it's Ready, asked once the keys before this have been dealt with (the first uiInspect),
      // nor if one came meanwhile. A key after the copy is asked for comes after it.
      front: async () => {
        const before = inputs
        await window[app].uiInspect()
        const { documents, activeDocument, mode } = await window[app].uiInspect()
        const doc = documents[activeDocument]
        return doc && { dirty: doc.dirty, name: doc.title, locked: locked.has(doc.title), typing: mode !== 'Ready' || inputs !== before }
      },
      // As .xlsm, which keeps the macros and doesn't bring up the .xlsx warning on Distinct Count fields at each copy.
      copy: async () => (await api('file.saveBytes', { format: 'xlsm' })).base64,
      recover: async (name, base64) => {
        // readOnly only counts for a workbook with a password to modify, which doesn't open without it.
        await api('file.open', { name: /\.xlsm$/i.test(name) ? name : `${stem(name)}.xlsx`, base64, readOnly: true })
        await api('file.properties', {})
      },
    },
    deckcraft: {
      saves: /\.(deckcraft|pptx)$/i,
      front: async () => {
        const { dirty, title } = await api('file.info', {})
        return { dirty, name: title }
      },
      copy: async () => (await api('file.saveBytes', { format: 'deckcraft' })).data,
      recover: async (name, data) => {
        await api('file.openBytes', { name: `${stem(name)}.deckcraft`, data })
        await api('file.properties', { title: (await api('file.info', {})).properties.title })
      },
    },
    cadcraft: {
      saves: /\.(dxf|dwg)$/i,
      front: async () => {
        const doc = (await window[app].uiInspect()).session.documents.find((d) => d.active)
        return doc && { dirty: doc.dirty, name: doc.title }
      },
      copy: async () => (await api('document.bytes', { format: 'dxf' })).data,
      recover: async (name, data) => {
        await api('open', { name: `${stem(name)}.dxf`, data })
        await api('layer.current', { name: (await api('layer', {})).layers.find((l) => l.current).name })
      },
    },
    figcraft: {
      saves: /\.figcraft$/i,
      front: async () => (await api('doc.list', {})).find((d) => d.active),
      copy: async () => (await api('file.saveAs', { data: true })).data,
      recover: (name, data) => api('file.recover', { data }),
    },
    // It keeps copies of unsaved work itself every 2 minutes, but no recent files.
    vectorcraft: { saves: /\.(vectorcraft|svg|ai)$/i },
    // No way to take a copy of the open document without saving it.
    photocraft: { saves: /\.(pcraft|psd|psb)$/i },
    designcraft: { saves: /\.(designcraft|idml)$/i },
    pdfcraft: { saves: /\.pdf$/i },
    soundcraft: { saves: /\.scraftz?$/i },
    texturecraft: { saves: /\.tcraft$/i },
    materialcraft: { saves: /(\.mcraft|\.sbs|_sbs\.zip)$/i },
    'lemon-studio': { saves: /\.flp$/i },
  }
  const craft = CRAFTS[app]
  let ready = false
  let dirty = false
  let timer = 0
  let firstChange = 0
  let inputs = 0
  let busy = false
  let again = false
  let name = null // the document's file name, for the list of copies
  let recovered = null // the copy this page recovered: it goes once this page has its own
  let recoveredAs = null // the open document it became, which the app has as untitled, and the name it had
  let kept = false // whether this page has a copy in the store

  // An input while there are unsaved changes: a copy 2 s after the last one, or 10 s after the first not copied yet.
  function changed() {
    inputs++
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
    const since = firstChange
    firstChange = 0
    try {
      const front = await craft.front()
      if (!front?.dirty) return
      // A document with a password gets no copy (as WordCraft's desktop recovery does).
      if (front.locked) return await remove(page)
      if (front.typing) {
        // Still due: at the next input if the 10 s are up (the Enter that ends a cell), or after another pause.
        firstChange = since
        timer = setTimeout(snapshot, PAUSE_MS)
        return
      }
      name = front.name
      const copy = await craft.copy()
      if (copy) await keep(await (await fetch(`data:;base64,${copy}`)).arrayBuffer())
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

  if (craft.front) {
    const canvas = document.getElementById(`${app}_canvas`)
    canvas.addEventListener(`${app}:save`, onSave)
    canvas.addEventListener(`${app}:dirty`, onDirty)
    canvas.addEventListener(`${app}:ready`, onReady)
    for (const type of ['keydown', 'pointerup', 'paste', 'cut', 'drop', 'compositionend']) addEventListener(type, changed, true)
    addEventListener('beforeunload', (e) => dirty && e.preventDefault())
    canvas.dataset.control = '' // FigCraft has its page API only if asked for it
    canvas.dataset.host = 'page'
  }

  function onSave(e) {
    const { name, bytes } = e.detail
    if (name === copyName) return keep(bytes)
    download(name, bytes)
    keepSaved(name, new Blob([bytes]))
    // WordCraft adds a saved document to Recent at its next command.
    if (app === 'wordcraft') api('file.info', {}).catch((e) => console.warn('webcrafts drafts:', e))
  }
  async function onDirty(e) {
    dirty = e.detail.dirty
    if (dirty) return changed()
    clearTimeout(timer)
    timer = 0
    firstChange = 0
    if (!kept && !recovered) return
    // Another open document may still have unsaved changes, and the copy may be of it. Then the copy stays.
    try {
      if (await craft.othersDirty?.()) return
    } catch (e) {
      console.warn('webcrafts drafts:', e)
    }
    if (dirty) return
    remove(page)
    kept = false
    // The recovered document was saved or closed before this page kept a copy of it.
    if (recovered) remove(recovered)
    recovered = null
  }
  function onReady() {
    ready = true
    offer().catch((e) => console.warn('webcrafts drafts:', e))
    if (app === 'wordcraft') prune().catch((e) => console.warn('webcrafts drafts:', e))
  }

  const fileId = (name) => `${app}/${name}`
  const KEEP_FILES = 20
  let recents = [] // the files kept, newest first
  const readRecents = async () => {
    recents = (await store('readonly', (s) => s.getAll(), 'files')).filter((f) => f.app === app).sort((a, b) => b.savedAt - a.savedAt)
  }
  // Every file opened, whatever its type. In WordCraft, what never gets into its Recent list (an exported PDF, a picture
  // picked) goes in prune(); the other apps keep the last ones: of their documents, and apart of the rest, so that
  // pictures don't push the documents out.
  const keepFile = async (name, blob) => {
    try {
      await store('readwrite', (s) => s.put({ id: fileId(name), app, name, savedAt: Date.now(), blob }), 'files')
      if (app === 'wordcraft') return
      await readRecents()
      for (const documents of [true, false])
        for (const f of recents.filter((f) => craft.saves.test(f.name) === documents).slice(KEEP_FILES)) await remove(f.id, 'files')
      await readRecents()
    } catch (e) {
      console.warn('webcrafts drafts: the document was not kept for Recent:', e)
    }
  }
  // An export isn't kept, unless it goes over a file that is: its copy would be older than the file.
  const keepSaved = (name, blob) => {
    if (craft.saves.test(name) || recents.some((f) => f.name === name)) keepFile(name, blob)
  }

  // Workbooks opened with a password: GridCraft doesn't tell, but such an .xlsx is a compound file instead of a zip.
  // shortcut: an .xls or .xlsb with a password isn't spotted, and its copy is kept without it. Ask GridCraft instead if it
  // ever says it.
  const locked = new Set()
  const spotPassword = async (f) => {
    if (app !== 'gridcraft' || !/\.xls[xm]$/i.test(f.name)) return
    if (new DataView(await f.slice(0, 4).arrayBuffer()).getUint32(0) === 0xd0cf11e0) locked.add(f.name)
    else locked.delete(f.name)
  }

  // Documents that come from the computer: the apps' file picker is an <input>, in the page or not (offerRecents).
  // Not those of a folder, nor more than are kept: a package's hundreds of files would fill the storage for nothing.
  const keepPicked = (files) => {
    if (!files || (app !== 'wordcraft' && files.length > KEEP_FILES)) return
    for (const f of files) {
      if (f.webkitRelativePath) continue
      keepFile(f.name, f)
      spotPassword(f).catch(() => {}) // under 4 bytes, not a workbook
    }
  }
  addEventListener('change', (e) => keepPicked(e.target.files), true)
  addEventListener('drop', (e) => keepPicked(e.dataTransfer?.files), true)

  if (app !== 'wordcraft') offerRecents()
  if (!craft.front) keepDownloads()

  // When the app asks for a file, the recent ones it takes are offered first.
  function offerRecents() {
    readRecents().catch((e) => console.warn('webcrafts drafts:', e))
    // FigCraft takes the window getting the focus back for the picker closed with nothing picked: it isn't told until it
    // has its answer. Added here because the window calls its listeners in the order they came, and this is before the app's.
    let holding = false
    let focused = false
    addEventListener('focus', (e) => {
      if (!holding || e.target !== window) return
      focused = true
      e.stopImmediatePropagation()
    })
    const browse = HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click = function () {
      if (this.type !== 'file') return browse.call(this)
      if (!this.isConnected) this.addEventListener('change', () => keepPicked(this.files), { capture: true, once: true })
      const types = this.accept.toLowerCase().split(',').map((t) => t.trim())
      const files = recents.filter((f) => types.some((t) => t.startsWith('.') && f.name.toLowerCase().endsWith(t)))
      // Straight away, with no wait: the browser opens its picker only right after a click or a key.
      if (!files.length) return browse.call(this)
      holding = true
      const answer = (type) => {
        this.dispatchEvent(new Event(type, { bubbles: type === 'change' }))
        holding = false
        if (focused) dispatchEvent(new Event('focus'))
        focused = false
      }
      const cancel = () => answer('cancel')
      const open = async (f) => {
        // Read again: another tab may have saved it since.
        const { blob } = (await store('readonly', (s) => s.get(f.id), 'files').catch(() => {})) ?? f
        const picked = new DataTransfer()
        picked.items.add(new File([blob], f.name))
        this.files = picked.files
        answer('change')
      }
      list({
        title: TEXT.recent,
        intro: TEXT.recentIntro,
        items: files,
        act: TEXT.open,
        pick: (f) =>
          openRecent(f.name, () => open(f), cancel).catch((e) => {
            console.warn('webcrafts drafts:', e)
            cancel()
          }),
        drop: TEXT.forget,
        remove: async (f) => {
          if (!(await remove(f.id, 'files'))) return false
          recents = recents.filter((r) => r.id !== f.id)
          return true
        },
        close: TEXT.cancel,
        closed: cancel,
        other: [
          TEXT.browse,
          () => {
            holding = focused = false
            browse.call(this)
          },
        ],
      })
    }
  }

  // An app in its normal mode saves with a download link, or with the browser's save dialog (PdfCraft in Chrome and Edge).
  function keepDownloads() {
    const follow = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      const name = this.download
      if (name && this.href.startsWith('blob:'))
        fetch(this.href)
          .then((r) => r.blob())
          .then((blob) => keepSaved(name, blob))
          .catch((e) => console.warn('webcrafts drafts:', e))
      return follow.call(this)
    }
    const save = window.showSaveFilePicker
    if (!save) return
    window.showSaveFilePicker = async (...options) => {
      const handle = await save.apply(window, options)
      const write = handle.createWritable
      handle.createWritable = async (...how) => {
        const file = await write.apply(handle, how)
        const close = file.close
        file.close = async () => {
          await close.call(file)
          const saved = await handle.getFile()
          keepSaved(saved.name, saved)
        }
        return file
      }
      return handle
    }
  }

  // A click on a recent document reaches the page only as the app's log line that it can't read the file.
  // shortcut: tied to that line's text (WordCraft's frame.rs and io.rs); if it changes, Recent shows the app's own
  // error again. Move to an event of the host contract if WordCraft adds one.
  const warn = console.warn
  if (app === 'wordcraft')
    console.warn = (...args) => {
      warn.apply(console, args)
      const name = /: (.+): \1: files are opened through the browser on the web$/.exec(args[0])?.[1]
      if (name) openRecent(name, () => openFile(name)).catch((e) => warn('webcrafts drafts:', e))
    }

  // `cancel` runs if the file isn't opened in the end.
  async function openRecent(name, open, cancel) {
    // Unsaved work on it that another page left: not to be missed by opening the saved file. DeckCraft and FigCraft name
    // a document without its extension.
    const drafts = (await leftBehind()).filter((d) => d.name === name || (app !== 'wordcraft' && d.name === stem(name)))
    if (!drafts.length) return open()
    // Recovering it here would put its copy over the one of the document this page has unsaved.
    if (dirty || kept || recovered) {
      cancel?.()
      return alert(TEXT.busy(name))
    }
    show(drafts, open, cancel)
  }
  async function openFile(name) {
    const file = await store('readonly', (s) => s.get(fileId(name)), 'files')
    if (!file) return alert(TEXT.missing(name))
    document.getElementById(`${app}_canvas`).dispatchEvent(new CustomEvent(`${app}:open`, { detail: { name, bytes: new Uint8Array(await file.blob.arrayBuffer()) } }))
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

  // `without` runs if the dialog closes with nothing recovered, `recovering` if something is.
  function show(drafts, without, recovering) {
    list({
      title: TEXT.title,
      intro: TEXT.intro,
      items: drafts,
      act: TEXT.recover,
      // One per page: this page keeps a copy of its open document only, so the others wait for another visit.
      pick: async (d) => {
        recovering?.()
        try {
          await craft.recover(d.name, await base64(d.bytes))
          recovered = d.id
        } catch (e) {
          console.warn('webcrafts drafts: the copy could not be opened:', e)
          alert(TEXT.failed)
        }
      },
      drop: TEXT.discard,
      remove: (d) => remove(d.id),
      close: TEXT.later,
      closed: without,
    })
  }

  // A dialog with the kept `items` ({ name, savedAt }). `act` names the button of each that closes it and runs `pick`, and
  // `drop` the one that deletes it with `remove`. `closed` runs if it closes with nothing picked. `other`: one more way
  // out, [name, what it runs].
  function list({ title, intro, items, act, pick, drop, remove, close, closed, other }) {
    let picked = false
    const dialog = document.createElement('dialog')
    dialog.className = 'webcrafts-drafts'
    dialog.innerHTML = `<style>
.webcrafts-drafts { max-width: 34rem; border: 0; border-radius: 8px; padding: 20px 24px; font: 14px/1.4 system-ui, sans-serif; color: #222; background: #fff; color-scheme: light; box-shadow: 0 8px 32px #0004 }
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
    dialog.querySelector('h2').textContent = title
    dialog.querySelector('p').textContent = intro
    dialog.querySelector('.later').textContent = close
    dialog.querySelector('.later').onclick = () => dialog.close()
    const leave = (run) => {
      picked = true
      dialog.close()
      run()
    }
    if (other) {
      const button = document.createElement('button')
      button.className = 'other'
      button.textContent = other[0]
      button.onclick = () => leave(other[1])
      dialog.append(button)
    }
    const when = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' })
    const ul = dialog.querySelector('ul')
    for (const d of items) {
      const li = document.createElement('li')
      li.innerHTML = '<span><b></b><small></small></span><button class="recover"></button><button class="discard"></button>'
      li.querySelector('b').textContent = d.name ?? TEXT.untitled
      li.querySelector('small').textContent = when.format(d.savedAt)
      li.querySelector('.recover').textContent = act
      li.querySelector('.discard').textContent = drop
      li.querySelector('.recover').onclick = () => leave(() => pick(d))
      li.querySelector('.discard').onclick = async () => {
        if (!(await remove(d))) return
        li.remove()
        if (!ul.children.length) dialog.close()
      }
      ul.append(li)
    }
    dialog.addEventListener('close', () => {
      dialog.remove()
      if (!picked) closed?.()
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
