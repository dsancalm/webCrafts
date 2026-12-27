// Registers the service worker of this app's folder, webcrafts-coi-sw.js, which has one of these two functions:
// - cross-origin isolation, for pages on a host that can't send COOP/COEP headers (GitHub Pages). The worker adds the
//   headers to every response;
// - packed files (data-webcrafts="pack" on this script). The worker serves the files that the build stored gzipped, so
//   it has to control the page before the app requests them.
// The build changed the type of the module scripts of this page to "text/x-webcrafts-module" so that they don't run by
// themselves. This script starts them once the page is isolated or controlled by the worker. If that isn't possible, it
// starts them straight away, and the app reports what is missing. They run after DOMContentLoaded, so a module that
// waits for that event would wait forever.
;(() => {
  const worker = new URL('webcrafts-coi-sw.js', document.currentScript.src)
  const packOnly = document.currentScript.dataset.webcrafts === 'pack'
  // It has to be our worker, because another Pages site on the same origin may have one whose scope covers this folder.
  const ours = () => navigator.serviceWorker?.controller?.scriptURL === worker.href
  const ready = () => ours() && (packOnly || window.crossOriginIsolated)
  // When the page is reloaded to go through the worker, its URL has the ?webcrafts-coi mark, which is removed from the
  // address bar before the app starts. This way the mark only applies to that navigation. It can't be kept in
  // sessionStorage: entering or leaving a COOP page changes the browsing context group of the tab, and Chrome then
  // shows an older copy of sessionStorage, where the mark would still be present after the reload. The mark is added
  // and removed as text, because URLSearchParams would re-encode the app's query (%20 as +, and a flag without a value
  // as flag=).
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
      // A script created from code is async by default, and the modules would not run in the order of the page.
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
  // There are no service workers (insecure origin, some private modes) or the reload didn't work, so the app starts
  // anyway.
  if (!window.isSecureContext || !('serviceWorker' in navigator) || reloaded) return startWhenParsed()
  navigator.serviceWorker.register(worker).then(
    (registration) => {
      // Our worker is already in control but the page isn't isolated, because the worker comes from a build without
      // isolation. The page is loaded again through it.
      if (ours()) return reload()
      navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true })
      // A worker that was already active doesn't take control of the page by itself, so it is asked to.
      registration.active?.postMessage('claim')
    },
    (error) => {
      console.warn('webcrafts: the service worker failed to register', error)
      startWhenParsed()
    },
  )
})()
