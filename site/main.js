// Dashboard behavior: language and naming toggles (both remembered), search, and local dates.
const root = document.documentElement
const store = {
  get: (k) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k, v) => { try { localStorage.setItem(k, v) } catch {} },
}
const TEXT = {
  en: {
    search: 'Search apps',
    toDelete: (size) => `To be deleted: ${size}`,
    working: 'Deleting…',
    removed: 'Deleted:',
    nothing: 'There was nothing to delete.',
    workers: (n) => `${n} service worker${n === 1 ? '' : 's'}`,
    caches: (n, size) => `${n} cache${n === 1 ? '' : 's'} (${size})`,
    cookies: (n) => `${n} cookie${n === 1 ? '' : 's'}`,
    failed: 'Some data could not be deleted (the browser console says why).',
  },
  es: {
    search: 'Buscar apps',
    toDelete: (size) => `Se van a borrar: ${size}`,
    working: 'Borrando…',
    removed: 'Borrado:',
    nothing: 'No había nada que borrar.',
    workers: (n) => `${n} service worker${n === 1 ? '' : 's'}`,
    caches: (n, size) => `${n} caché${n === 1 ? '' : 's'} (${size})`,
    cookies: (n) => `${n} cookie${n === 1 ? '' : 's'}`,
    failed: 'No se pudieron borrar algunos datos (la consola del navegador dice por qué).',
  },
}
const text = () => TEXT[root.dataset.lang === 'es' ? 'es' : 'en']

const filter = document.getElementById('filter')
const naming = document.getElementById('naming')
const langButtons = document.querySelectorAll('[data-set-lang]')

function applyLang(lang) {
  root.dataset.lang = lang
  root.lang = lang
  for (const b of langButtons) b.setAttribute('aria-pressed', String(b.dataset.setLang === lang))
  filter.placeholder = TEXT[lang].search
  filter.setAttribute('aria-label', TEXT[lang].search)
  const format = new Intl.DateTimeFormat(lang, { dateStyle: 'medium' })
  for (const time of document.querySelectorAll('time[datetime]')) {
    const date = new Date(time.getAttribute('datetime'))
    if (!Number.isNaN(date.getTime())) time.textContent = format.format(date)
  }
}

for (const b of langButtons) {
  b.addEventListener('click', () => {
    store.set('webcrafts-lang', b.dataset.setLang)
    applyLang(b.dataset.setLang)
  })
}
applyLang(root.dataset.lang === 'es' ? 'es' : 'en')

naming.checked = root.dataset.naming === 'alternative'
naming.addEventListener('change', () => {
  if (naming.checked) root.dataset.naming = 'alternative'
  else delete root.dataset.naming
  store.set('webcrafts-naming', naming.checked ? 'alternative' : 'own')
})

// Search: every word typed must appear in the card's name, alternative, description or repo.
const cards = [...document.querySelectorAll('.card')]
const groups = [...document.querySelectorAll('.group')]
const empty = document.querySelector('.empty')
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
for (const card of cards) card.dataset.search = fold(card.dataset.search)

function search() {
  const words = fold(filter.value).split(/\s+/).filter(Boolean)
  for (const card of cards) card.hidden = !words.every((w) => card.dataset.search.includes(w))
  for (const group of groups) group.hidden = !group.querySelector('.card:not([hidden])')
  empty.hidden = cards.some((c) => !c.hidden)
}
filter.addEventListener('input', search)
filter.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    filter.value = ''
    search()
  } else if (e.key === 'Enter') {
    const first = cards.find((c) => !c.hidden && c.querySelector('.stretch'))
    first?.querySelector('.stretch').click()
  }
})
if (filter.value) search()

document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return
  const target = e.target
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
  e.preventDefault()
  filter.focus()
})

// "Clear data": only what the apps keep in this browser under this site's folder: service workers, Cache
// Storage entries and cookies whose path is in it. IndexedDB, browser files (OPFS), local and session storage
// and cookies for '/' belong to the whole origin, which on <user>.github.io every Pages site of that user
// shares and can't be told apart by site, so they are left alone. The dialog shows the size of what it will
// delete: that of the cached files (service workers and cookies weigh next to nothing).
const dialog = document.querySelector('dialog.reset')
const base = new URL('.', location.href)
const inSite = (url) => url.startsWith(base.href)

const formatSize = (bytes) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(2)} GB`
    : bytes >= 1024 ** 2
      ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
      : `${Math.round(bytes / 1024)} KB`

// Runs in a short-lived worker (see siteCachesIn): finds the Cache Storage entries under `base`, deletes them
// if `clear`, and says how many caches had some and what they weigh.
function siteCaches() {
  onmessage = async ({ data: { base, clear } }) => {
    try {
      let count = 0
      let bytes = 0
      for (const name of await caches.keys()) {
        const cache = await caches.open(name)
        const requests = await cache.keys()
        const mine = requests.filter((r) => r.url.startsWith(base))
        if (!mine.length) continue // (an empty cache can't be told apart by site: it stays)
        count++
        for (const r of mine) bytes += (await (await cache.match(r))?.blob())?.size ?? 0
        if (!clear) continue
        if (mine.length === requests.length) await caches.delete(name)
        else await Promise.all(mine.map((r) => cache.delete(r)))
      }
      postMessage({ count, bytes })
    } catch (e) {
      postMessage({ error: String(e) })
    }
  }
}

// A deleted cache stays on disk while any page or worker still holds it open, and each one has to be opened
// to read its URLs: a worker does it, and ending the worker lets go of them at once.
const siteCachesIn = (clear) =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([`(${siteCaches})()`], { type: 'text/javascript' }))
    const worker = new Worker(url)
    const end = (settle, value) => {
      worker.terminate()
      URL.revokeObjectURL(url)
      settle(value)
    }
    worker.onmessage = ({ data }) => (data.error ? end(reject, data.error) : end(resolve, data))
    worker.onerror = (e) => end(reject, e.message)
    worker.postMessage({ base: base.href, clear })
  })

async function clearSiteData(appIds) {
  const done = { workers: 0, caches: 0, bytes: 0, cookies: 0, failed: false }
  // Each step runs only where the browser has its API.
  const step = async (supported, fn) => {
    if (!supported) return
    try {
      await fn()
    } catch (e) {
      console.warn('webcrafts: clear data', e)
      done.failed = true
    }
  }
  await step('serviceWorker' in navigator, async () => {
    for (const registration of await navigator.serviceWorker.getRegistrations()) {
      if (inSite(registration.scope) && (await registration.unregister())) done.workers++
    }
  })
  await step('caches' in self, async () => {
    const { count, bytes } = await siteCachesIn(true)
    done.caches = count
    done.bytes = bytes
  })
  await step(true, async () => {
    // A cookie is only visible from its own path: those the apps set for their folder are read and expired
    // through a hidden iframe of a small same-origin file there (the app's icon). document.cookie doesn't
    // say which path each one has, so every name seen is expired at this site's paths only, never at '/',
    // and what disappeared is counted. A cookie set without a path gets its page's folder without the
    // final slash ('/webCrafts/app'), one set with it keeps it: both are expired.
    const count = (doc) => doc.cookie.split(';').filter((c) => c.trim()).length
    const expire = (doc, folder) => {
      const before = count(doc)
      const names = new Set(doc.cookie.split(';').map((c) => c.split('=')[0].trim()).filter(Boolean))
      const paths = new Set([base.pathname, folder].flatMap((p) => [p, p.slice(0, -1)]).filter((p) => p.length > 1))
      for (const name of names) {
        for (const p of paths) doc.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${p}`
      }
      return before - count(doc)
    }
    done.cookies += expire(document, base.pathname)
    const inFolder = (id) =>
      new Promise((resolve) => {
        const frame = document.createElement('iframe')
        const finish = (n) => {
          frame.remove()
          resolve(n)
        }
        frame.hidden = true
        frame.onload = () => {
          try {
            finish(expire(frame.contentDocument, `${base.pathname}${id}/`))
          } catch {
            finish(0)
          }
        }
        setTimeout(() => finish(0), 5000)
        frame.src = `${base.pathname}${id}/webcrafts-icon.png`
        document.body.append(frame)
      })
    for (const n of await Promise.all(appIds.map(inFolder))) done.cookies += n
  })
  return done
}

if (dialog) {
  const appIds = dialog.dataset.apps.split(' ').filter(Boolean)
  const usageLine = dialog.querySelector('.usage')
  const result = dialog.querySelector('.result')
  const [cancel, go, close] = ['.cancel', '.go', '.close'].map((s) => dialog.querySelector(s))

  // `busy` while a deletion runs: the dialog can be closed (Escape) and opened again meanwhile, and then it
  // shows that one until it ends instead of offering a second. `opened` tells a late size estimate from an
  // earlier opening to stay quiet.
  let busy = false
  let opened = 0

  document.querySelector('.reset-open').addEventListener('click', async () => {
    if (busy) return dialog.showModal()
    const mine = ++opened
    result.hidden = true
    result.replaceChildren()
    cancel.hidden = go.hidden = false
    close.hidden = true
    go.disabled = false
    usageLine.textContent = ''
    dialog.showModal()
    try {
      const { bytes } = await siteCachesIn(false)
      if (mine === opened && dialog.open && !go.disabled) usageLine.textContent = text().toDelete(formatSize(bytes))
    } catch {}
  })

  go.addEventListener('click', async () => {
    go.disabled = true
    busy = true
    usageLine.textContent = text().working
    const done = await clearSiteData(appIds).finally(() => (busy = false))
    const t = text()
    const lines = [
      done.workers && t.workers(done.workers),
      done.caches && t.caches(done.caches, formatSize(done.bytes)),
      done.cookies && t.cookies(done.cookies),
    ].filter(Boolean)
    const items = lines.length ? [t.removed, ...lines] : [t.nothing]
    if (done.failed) items.push(t.failed)
    result.replaceChildren(...items.map((line) => Object.assign(document.createElement('li'), { textContent: line })))
    result.hidden = false
    usageLine.textContent = ''
    cancel.hidden = go.hidden = true
    close.hidden = false
    close.focus()
  })
}
