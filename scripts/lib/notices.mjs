import { getFile } from './github.mjs'

// The licenses the project accepts, each with words its text has. Each app is a work of its own, served beside the
// others: the GPL of one doesn't reach the rest.
const BSD = /Redistribution and use in source and binary forms/
const GPL3 = /GNU GENERAL PUBLIC LICENSE\s+Version 3/i
const ACCEPTED = {
  MIT: /Permission is hereby granted, free of charge/,
  'Apache-2.0': /Apache License\s+Version 2\.0/,
  'BSD-2-Clause': BSD,
  'BSD-3-Clause': BSD,
  ISC: /Permission to use, copy, modify/,
  '0BSD': /Permission to use, copy, modify/,
  Zlib: /provided ['‘"]as-is/i,
  'MPL-2.0': /Mozilla Public License,? Version 2\.0/i,
  'GPL-3.0-only': GPL3,
  'GPL-3.0-or-later': GPL3,
}
const LICENSES = ['LICENSE', 'LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE-GPL-3.0', 'LICENSE-GPL', 'COPYING'].flatMap((name) => [name, `${name}.txt`, `${name}.md`])
const NOTICES = ['NOTICE', 'NOTICE.md', 'NOTICE.txt', 'LICENSE-BRAND', 'TRADEMARKS.md']
// Lists of what an app includes, linked: some run to a megabyte. Cargo.lock names every library compiled into it.
const LISTS = ['Cargo.lock', 'ATTRIBUTION.md', 'ASSETS.md', 'assets/ATTRIBUTION.md', 'docs/ATTRIBUTION.md', 'THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-LICENSES.txt']

// The copyright lines of a text: not the blanks a license leaves to fill in, nor the GPL's own, its publisher's.
const copyrights = (text) =>
  (text?.match(/^[ \t]*copyright (?:(?:\(c\)|©) *(?![[<{ ])|\d{4}).*$/gim) ?? []).map((line) => line.trim()).filter((line) => !line.includes('Free Software Foundation'))

export const block = (text) => `~~~~text\n${text.replace(/\r/g, '').trimEnd()}\n~~~~`

// The entry of an app's release in THIRD-PARTY-NOTICES.md, from its repository at `tag`: the license its Cargo.toml
// states, the holders, and its license and notice files, whole. Throws when the license isn't one the project
// accepts (of "A OR B", one is enough; anything more involved is for a person to read), or its text isn't there.
export async function noticeOf(app, tag) {
  const names = ['Cargo.toml', 'README.md', ...LICENSES, ...NOTICES, ...LISTS]
  const files = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await getFile(app.repo, tag, name)])))
  const has = (list) => list.filter((name) => files[name])
  const license = files['Cargo.toml']?.match(/^\s*license\s*=\s*"([^"]+)"/m)?.[1]
  const accepted = /[()]|\bAND\b/.test(license) ? [] : (license ?? '').split(/ OR |\//).filter((id) => Object.hasOwn(ACCEPTED, id))
  if (!accepted.length) throw new Error(`its license is ${license ?? 'unknown'}, not one the project accepts`)
  const isText = (name, id) => ACCEPTED[id].test(files[name])
  if (!has(LICENSES).some((name) => accepted.some((id) => isText(name, id)))) throw new Error(`its repository has no text of its license, ${license}`)
  // With MIT to choose, the Apache text (11 KB) only goes in when it names someone.
  const mit = accepted.includes('MIT') && has(LICENSES).some((name) => isText(name, 'MIT'))
  const texts = has(LICENSES).filter((name) => !mit || isText(name, 'MIT') || !isText(name, 'Apache-2.0') || copyrights(files[name]).length)
  const holders = [...new Set(texts.flatMap((name) => copyrights(files[name])))]
  if (!holders.length) {
    // A NOTICE names its app's holders in its first paragraph; further down come those of what the app includes. A
    // README goes on after the holders in the same line (Lemon Studio's).
    const line = copyrights(files.NOTICE?.trim().split(/\n\s*\n/)[0])[0] ?? copyrights(files['README.md'])[0]?.replace(/\. [A-Z].*$/, '.')
    const authors = files['Cargo.toml'].match(/^authors\s*=\s*\["([^"]+)"/m)?.[1]
    holders.push(line ?? authors ?? `Colaboradores de ${app.name}${files.NOTICE ? ' y los titulares que nombra su NOTICE' : ''}`)
  }
  const link = (name) => `[${name}](https://github.com/${app.repo}/blob/${encodeURIComponent(tag)}/${name})`
  return `### ${app.name} ${tag}

- Licencia: ${license}
- Copyright: ${holders.join('; ')}
- Código fuente: https://github.com/${app.repo}/tree/${encodeURIComponent(tag)}
${has(LISTS).length ? `- Lo que incluye de otros: ${has(LISTS).map(link).join(', ')}\n` : ''}${[...texts, ...has(NOTICES)].map((name) => `\n${link(name)}:\n\n${block(files[name])}\n`).join('')}`
}
