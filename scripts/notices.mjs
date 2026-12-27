#!/usr/bin/env node
// Writes THIRD-PARTY-NOTICES.md, the list of third-party components that the site distributes, with their version,
// license, copyright and license texts (lib/notices.mjs). It covers the apps in apps.json, at their pin or their tag in
// versions.lock.json. .github/workflows/update.yml runs it every day. After changing apps.json or versions.lock.json it
// has to be run by hand.
//
//   node scripts/notices.mjs [--catalog apps.json] [--lock versions.lock.json] [--out THIRD-PARTY-NOTICES.md]
//
// If the repository of an app can't be read, the app keeps the entry it had for that same version, with a warning, so
// that the others can continue. If it had none, the script fails and writes nothing, because no version may be
// distributed without its license. update.mjs already leaves out the releases that lack one.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { loadCatalog } from './lib/catalog.mjs'
import { lockedTag, readLock } from './lib/lock.mjs'
import { block, noticeOf } from './lib/notices.mjs'

const { values: opts } = parseArgs({
  options: {
    catalog: { type: 'string', default: 'apps.json' },
    lock: { type: 'string', default: 'versions.lock.json' },
    out: { type: 'string', default: 'THIRD-PARTY-NOTICES.md' },
  },
})

const catalog = loadCatalog(opts.catalog)
const lock = readLock(opts.lock)
const warn = (text) => console.warn(process.env.GITHUB_ACTIONS ? `::warning::${text}` : text)
const shipped = Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages).filter(([path, p]) => path && !p.dev)
if (shipped.length) throw new Error(`not only for development, so it needs its notice here: ${shipped.map(([path]) => path).join(', ')}`)

// Returns the entry that the last run wrote for an app. Each entry goes from its mark to the next one.
const mark = (id) => `<!-- app: ${id} -->\n`
const before = existsSync(opts.out) ? readFileSync(opts.out, 'utf8') : ''
function previous(app, tag) {
  const entry = before.split(mark(app.id))[1]?.split('\n<!-- app: ')[0]
  return entry?.startsWith(`### ${app.name} ${tag}\n`) ? entry : null
}

const entries = []
for (const app of catalog.apps) {
  const tag = app.pin ?? lockedTag(lock, app.id)
  if (!tag) {
    warn(`${app.id}: left out, it has no release in ${opts.lock}; run node scripts/update.mjs first`)
    continue
  }
  let entry
  try {
    entry = await noticeOf(app, tag)
  } catch (e) {
    entry = previous(app, tag)
    if (!entry) throw new Error(`${app.id} ${tag}: ${e.message}`)
    warn(`${app.id} ${tag}: ${e.message}; its notice stays as it was`)
  }
  entries.push(mark(app.id) + entry)
}

writeFileSync(opts.out, `# Avisos de terceros

Este fichero recoge los componentes de terceros que distribuye la web. Se genera mediante \`scripts/notices.mjs\` a partir
de \`apps.json\` y \`versions.lock.json\`, por lo que no se debe editar a mano.

Cada app es la versión web oficial de su proyecto, con cambios de webCrafts en su página de inicio y archivos añadidos
cuyo nombre empieza por \`webcrafts-\`. Algunas incluyen además sus propios avisos en su carpeta. El origen y la
licencia de cada icono se indican en \`icons/SOURCES.md\`, en el repositorio. Cuando una app permite elegir entre MIT y
Apache-2.0, webCrafts usa MIT.

Cada app incluye cientos de librerías de Rust compiladas. En su \`Cargo.lock\`, enlazado en cada entrada, figuran el
nombre, la versión y el origen de todas, incluidas las que solo usa su versión de escritorio. La licencia y el código de
cada librería se encuentran en ese origen: [crates.io](https://crates.io) o el repositorio que se indique. Algunos
proyectos publican además una lista con las licencias, también enlazada. Hay librerías con licencia MPL-2.0, como
Symphonia (audio), y alguna con LGPL en LightCraft Classic y Lemon Studio. Ambas licencias exigen dar acceso al código,
que es el de ese origen y que webCrafts no modifica.

Los nombres y logotipos de las apps pertenecen a sus propietarios y no están cubiertos por la licencia de su código.
DesignCraft, EffectCraft, FilmCraft y PdfCraft incluyen el logotipo de ArtCraft, y NoteCraft incluye su koala. Se
distribuyen tal como los publica cada proyecto en su versión oficial.

La web no incluye ningún paquete de npm. Los de \`package-lock.json\` solo se usan durante el desarrollo.

## Apps

${entries.join('\n')}
${mark('end')}
## Tipografía

### Bricolage Grotesque 1.001

- Licencia: OFL-1.1
- Copyright: Copyright 2022 The Bricolage Grotesque Project Authors
- Código fuente: https://github.com/ateliertriay/bricolage

${block(readFileSync('site/fonts/OFL.txt', 'utf8'))}
`)
console.log(`${opts.out}: ${entries.length} apps`)
