#!/usr/bin/env node
// Writes THIRD-PARTY-NOTICES.md: what the site hands out that isn't ours, with its version, license, copyright and
// license texts. The apps are the ones in apps.json at their tag in versions.lock.json (or their pin); what it says of
// each comes from its repository at that tag: the license from Cargo.toml, the texts from its LICENSE and NOTICE files.
// .github/workflows/update.yml runs it every day; run it by hand after changing apps.json or versions.lock.json.
//
//   node scripts/notices.mjs [--catalog apps.json] [--lock versions.lock.json] [--out THIRD-PARTY-NOTICES.md]
//
// It fails, writing nothing, when an app's license isn't one the project accepts, or a package of package-lock.json
// would ship with the site.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { loadCatalog } from './lib/catalog.mjs'
import { getFile } from './lib/github.mjs'
import { lockedTag, readLock } from './lib/lock.mjs'

const { values: opts } = parseArgs({
  options: {
    catalog: { type: 'string', default: 'apps.json' },
    lock: { type: 'string', default: 'versions.lock.json' },
    out: { type: 'string', default: 'THIRD-PARTY-NOTICES.md' },
  },
})

// Each app is a work of its own, served beside the others: the GPL of one doesn't reach the rest.
const ACCEPTED = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Zlib', '0BSD', 'MPL-2.0', 'GPL-3.0-only', 'GPL-3.0-or-later'])
const LICENSES = ['LICENSE', 'LICENSE-MIT', 'LICENSE-APACHE']
const NOTICES = ['LICENSE.md', 'NOTICE', 'NOTICE.md']
// Lists of what an app includes, linked: some run to a megabyte.
const LISTS = ['ATTRIBUTION.md', 'ASSETS.md', 'assets/ATTRIBUTION.md', 'THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-LICENSES.txt']

const COPYRIGHT = /^copyright (\(c\)|©) \d{4}.*$/gim
// The copyright lines of a text. The GPL's own, its publisher's, says nothing of the app.
const copyrights = (text) => (text?.match(COPYRIGHT) ?? []).filter((line) => !line.includes('Free Software Foundation'))

async function lookUp(app, tag) {
  const names = ['Cargo.toml', 'README.md', ...LICENSES, ...NOTICES, ...LISTS]
  const files = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await getFile(app.repo, tag, name)])))
  const license = files['Cargo.toml']?.match(/^\s*license\s*=\s*"([^"]+)"/m)?.[1]
  if (!license?.split(' OR ').some((id) => ACCEPTED.has(id))) {
    throw new Error(`${app.id} ${tag}: license ${license ?? 'unknown'}, not one the project accepts; pin an earlier release in apps.json or remove the app`)
  }
  const has = (list) => list.filter((name) => files[name])
  if (!has(LICENSES).length) throw new Error(`${app.id} ${tag}: no license text in its repository`)
  const holders = ['LICENSE-MIT', 'LICENSE.md', 'NOTICE', 'README.md'].map((name) => copyrights(files[name])).find((lines) => lines.length)
  return {
    app, tag, license, files, notices: has(NOTICES), lists: has(LISTS), licenses: has(LICENSES),
    copyright: holders ?? [files['Cargo.toml'].match(/^authors\s*=\s*\["([^"]+)"/m)?.[1] ?? `Colaboradores de ${app.name}`],
  }
}

const catalog = loadCatalog(opts.catalog)
const lock = readLock(opts.lock)
const shipped = Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages).filter(([path, p]) => path && !p.dev)
if (shipped.length) throw new Error(`not only for development, so it needs its notice here: ${shipped.map(([path]) => path).join(', ')}`)

const apps = []
for (const app of catalog.apps) {
  const tag = app.pin ?? lockedTag(lock, app.id)
  if (tag) apps.push(await lookUp(app, tag))
}

// Each license text once, with the apps under it. The copyright lines are what changes from one MIT to the next: each
// app's are in its entry.
const texts = new Map()
for (const { app, files, licenses } of apps) {
  for (const name of licenses) {
    const text = files[name].split('\n').filter((line) => !copyrights(line).length).join('\n').trim()
    const key = text.replace(/\s+/g, ' ')
    if (!texts.has(key)) texts.set(key, { text, apps: new Set() })
    texts.get(key).apps.add(app.name)
  }
}

const block = (text) => `~~~~text\n${text.replace(/\r/g, '').trimEnd()}\n~~~~`
const file = (a, name) => `[${name}](https://github.com/${a.app.repo}/blob/${encodeURIComponent(a.tag)}/${name})`
const entry = (a) => `### ${a.app.name} ${a.tag}

- Licencia: ${a.license}
- Copyright: ${a.copyright.join('; ')}
- Código fuente: https://github.com/${a.app.repo}/tree/${encodeURIComponent(a.tag)}
${a.lists.length ? `- Lo que incluye de otros: ${a.lists.map((name) => file(a, name)).join(', ')}\n` : ''}${a.notices.map((name) => `\n${file(a, name)}:\n\n${block(a.files[name])}\n`).join('')}`

writeFileSync(opts.out, `# Avisos de terceros

Lo que reparte la web y no es de webCrafts. Este fichero lo genera \`scripts/notices.mjs\` a partir de \`apps.json\` y
\`versions.lock.json\`: no lo edites a mano.

Cada app es la versión web oficial de su proyecto, con cambios de webCrafts en su página de inicio y archivos añadidos
que empiezan por \`webcrafts-\`. Algunas llevan además sus propios avisos en su carpeta. El origen y la licencia de
cada icono están en \`icons/SOURCES.md\`, en el repositorio.

Ningún paquete de npm llega a la web: los de \`package-lock.json\` solo se usan para desarrollar.

## Apps

${apps.map(entry).join('\n')}
## Tipografía

### Bricolage Grotesque 1.001

- Licencia: OFL-1.1
- Copyright: Copyright 2022 The Bricolage Grotesque Project Authors
- Código fuente: https://github.com/ateliertriay/bricolage

${block(readFileSync('site/fonts/OFL.txt', 'utf8'))}

## Textos de las licencias

${[...texts.values()].map((t) => `### ${[...t.apps].join(', ')}\n\n${block(t.text)}`).join('\n\n')}
`)
console.log(`${opts.out}: ${apps.length} apps`)
