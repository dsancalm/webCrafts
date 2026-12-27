#!/usr/bin/env node
// Writes THIRD-PARTY-NOTICES.md: what the site hands out that isn't ours, with its version, license, copyright and
// license texts (lib/notices.mjs). The apps are the ones in apps.json, at their pin or their tag in versions.lock.json.
// .github/workflows/update.yml runs it every day; run it by hand after changing apps.json or versions.lock.json.
//
//   node scripts/notices.mjs [--catalog apps.json] [--lock versions.lock.json] [--out THIRD-PARTY-NOTICES.md]
//                            [--pending notices.md]
//
// An app whose repository can't be read now keeps the entry it had for that same version, with a warning, so it doesn't
// stop the others. --pending is the file of the update that waits to be merged, which may have that entry too. With no
// entry in either, it fails and writes nothing: no version goes out without its license (update.mjs already leaves out
// the releases that lack it).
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
    pending: { type: 'string' },
  },
})

const catalog = loadCatalog(opts.catalog)
const lock = readLock(opts.lock)
const warn = (text) => console.warn(process.env.GITHUB_ACTIONS ? `::warning::${text}` : text)
const shipped = Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages).filter(([path, p]) => path && !p.dev)
if (shipped.length) throw new Error(`not only for development, so it needs its notice here: ${shipped.map(([path]) => path).join(', ')}`)

// The entries of the last run, by app: each one goes from its mark to the next.
const mark = (id) => `<!-- app: ${id} -->\n`
const before = [opts.out, opts.pending].filter((file) => file && existsSync(file)).map((file) => readFileSync(file, 'utf8')).join('')
function previous(app, tag) {
  const entries = before.split(mark(app.id)).slice(1).map((entry) => entry.split('\n<!-- app: ')[0])
  return entries.find((entry) => entry.startsWith(`### ${app.name} ${tag}\n`))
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

Lo que reparte la web y no es de webCrafts. Este fichero lo genera \`scripts/notices.mjs\` a partir de \`apps.json\` y
\`versions.lock.json\`: no lo edites a mano.

Cada app es la versión web oficial de su proyecto, con cambios de webCrafts en su página de inicio y archivos añadidos
que empiezan por \`webcrafts-\`. Algunas llevan además sus propios avisos en su carpeta. El origen y la licencia de
cada icono están en \`icons/SOURCES.md\`, en el repositorio. Si una app deja elegir entre MIT y Apache-2.0, usamos MIT.

Cada app lleva compiladas cientos de librerías de Rust. Su \`Cargo.lock\`, enlazado en cada una, dice el nombre, la
versión y el origen de todas, también de las que solo usa su versión de escritorio. La licencia y el código de cada
librería están en ese origen: [crates.io](https://crates.io) o el repositorio que indique. Algunos proyectos publican
además una lista con las licencias, también enlazada. Hay librerías con MPL-2.0, como Symphonia (audio), y alguna con
LGPL en LightCraft Classic y Lemon Studio, que piden dar acceso a su código: es el de ese origen, y webCrafts no lo
modifica.

Los nombres y logotipos de las apps son de sus dueños y no los cubre la licencia de su código. DesignCraft, EffectCraft,
FilmCraft y PdfCraft llevan dentro el logotipo de ArtCraft, y NoteCraft su koala: aquí van tal como los publica cada
proyecto en su versión oficial.

Ningún paquete de npm llega a la web: los de \`package-lock.json\` solo se usan para desarrollar.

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
