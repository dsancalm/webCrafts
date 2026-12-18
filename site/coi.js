// Puts this app's folder under its service worker, webcrafts-coi-sw.js, for one of two jobs:
// - cross-origin isolation, for pages served by a host that can't send COOP/COEP headers (GitHub Pages):
//   the worker adds the headers to every response;
// - packed files (data-webcrafts="pack" on this script): the worker serves the files the build stored
//   gzipped, so the page has to be in its hands before the app asks for them.
// The build held back this page's module scripts (type="text/x-webcrafts-module"), and they start here
// once the page is isolated (or in the worker's hands), or straight away when it can't be (the app then
// reports what it lacks). They run after DOMContentLoaded: a module that waits for that event waits forever.
;(() => {
  const worker = new URL('webcrafts-coi-sw.js', document.currentScript.src)
  const packOnly = document.currentScript.dataset.webcrafts === 'pack'
  // Not just any controller: another Pages site on the same origin may have a worker over this folder.
  const ours = () => navigator.serviceWorker?.controller?.scriptURL === worker.href
  const ready = () => ours() && (packOnly || window.crossOriginIsolated)
  // A reload made to come back through the worker carries ?webcrafts-coi in its URL, and the param comes off
  // the address bar before the app starts. The mark travels with that one navigation: sessionStorage can't
  // hold it, because going in and out of a COOP page swaps the tab's browsing context group and Chrome then
  // shows an older copy of it, so a mark there outlives the reload it was meant for.
  // Added and removed as text: URLSearchParams would re-encode the app's query (%20 as +, a bare flag as flag=).
  const MARK = /[?&]webcrafts-coi$/
  const reloaded = MARK.test(location.search)
  if (reloaded) {
    const here = new URL(location.href)
    here.search = here.search.replace(MARK, '')
    history.replaceState(history.state, '', here)
  }

  const start = () => {
    for (const held of document.querySelectorAll('script[type="text/x-webcrafts-module"]')) {
      const script = document.createElement('script')
      for (const { name, value } of held.attributes) if (name !== 'type') script.setAttribute(name, value)
      script.type = 'module'
      // A created script is async unless told otherwise: the modules would no longer run in the page's order.
      script.async = held.hasAttribute('async')
      script.textContent = held.textContent
      held.replaceWith(script)
    }
  }
  const startWhenParsed = () => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
    else start()
  }
  const reload = () => {
    const url = new URL(location.href)
    url.search += `${url.search ? '&' : '?'}webcrafts-coi`
    location.replace(url)
  }

  if (ready()) return startWhenParsed()
  // No service workers (insecure origin, some private modes), or the reload made for it didn't help: give up.
  if (!window.isSecureContext || !('serviceWorker' in navigator) || reloaded) return startWhenParsed()
  navigator.serviceWorker.register(worker).then(
    (registration) => {
      navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true })
      // Ours already, yet the page isn't isolated (a worker from a build without isolation): register() keeps a
      // worker with the same URL, so fetch the new one and load again through it (at once if there is none).
      if (ours()) return registration.update().then(() => registration.installing || registration.waiting || reload(), reload)
      // A worker that was already active claims nothing new; nudge it.
      registration.active?.postMessage('claim')
    },
    (error) => {
      console.warn('webcrafts: the service worker failed to register', error)
      startWhenParsed()
    },
  )
})()
