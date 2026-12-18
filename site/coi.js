// Puts this app's folder under its service worker, webcrafts-coi-sw.js, for one of two jobs:
// - cross-origin isolation, for pages served by a host that can't send COOP/COEP headers (GitHub Pages):
//   the worker adds the headers to every response;
// - packed files (data-webcrafts="pack" on this script): the worker serves the files the build stored
//   gzipped, so the page has to be in its hands before the app asks for them.
// The build held back this page's module scripts (type="text/x-webcrafts-module"), and they start here
// once the page is isolated (or in the worker's hands), or straight away when it can't be (the app then
// reports what it lacks).
;(() => {
  const KEY = 'webcrafts-coi-reloaded'
  const worker = new URL('webcrafts-coi-sw.js', document.currentScript.src)
  const packOnly = document.currentScript.dataset.webcrafts === 'pack'
  const ready = () => (packOnly ? Boolean(navigator.serviceWorker?.controller) : window.crossOriginIsolated)
  const session = {
    get: () => { try { return sessionStorage.getItem(KEY) } catch { return null } },
    set: (value) => { try { sessionStorage.setItem(KEY, value) } catch {} },
    clear: () => { try { sessionStorage.removeItem(KEY) } catch {} },
  }

  const start = () => {
    for (const held of document.querySelectorAll('script[type="text/x-webcrafts-module"]')) {
      const script = document.createElement('script')
      for (const { name, value } of held.attributes) if (name !== 'type') script.setAttribute(name, value)
      script.type = 'module'
      script.textContent = held.textContent
      held.replaceWith(script)
    }
  }
  const startWhenParsed = () => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
    else start()
  }
  // The mark is "<time of the last reload>:<reloads in a row>". Reloads more than a minute apart start a
  // new count.
  const [markedAt, markedCount] = (session.get() ?? '').split(':').map(Number)
  const sinceMark = markedAt > 0 ? Date.now() - markedAt : Infinity
  const reload = () => {
    session.set(`${Date.now()}:${(sinceMark < 60_000 ? markedCount || 0 : 0) + 1}`)
    location.reload()
  }

  if (ready()) {
    session.clear()
    return startWhenParsed()
  }
  // No service workers (insecure origin, some private modes), or reloading didn't help: give up. It didn't help
  // when the reload was just made (the mark is from the last 10 s) or when this is the third one in a row (a
  // page that loads slowly and still can't be isolated, as in a frame of a page that isn't).
  // An older mark doesn't count. The isolated page's own clear() doesn't always reach the tab's other pages:
  // going in and out of a COOP page swaps the tab's browsing context group, and Chrome then shows an older
  // copy of sessionStorage that still has the mark. It would give up on the next visit with no worker (after
  // "Clear data", a hard reload or an evicted worker) instead of reloading.
  const reloadedInVain = sinceMark < 10_000 || (sinceMark < 60_000 && markedCount >= 3)
  if (!window.isSecureContext || !('serviceWorker' in navigator) || reloadedInVain) {
    session.clear()
    return startWhenParsed()
  }
  navigator.serviceWorker.register(worker).then(
    (registration) => {
      // Already in charge, but this load bypassed it (a hard reload): load again through it.
      if (navigator.serviceWorker.controller) return reload()
      navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true })
      // A worker that was already active claims nothing new; nudge it.
      registration.active?.postMessage('claim')
    },
    (error) => {
      console.warn('webcrafts: cross-origin isolation service worker failed to register', error)
      startWhenParsed()
    },
  )
})()
