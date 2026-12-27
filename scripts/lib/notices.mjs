import { getFile } from './github.mjs'

// The licenses the project accepts, each with a pattern found in its text. Each app is an independent work served next
// to the others, so the GPL of one app doesn't apply to the rest.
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
// Lists of what an app includes. They are linked and not copied, because some take up a megabyte. Cargo.lock names
// every library compiled into the app.
const LISTS = ['Cargo.lock', 'ATTRIBUTION.md', 'ASSETS.md', 'assets/ATTRIBUTION.md', 'docs/ATTRIBUTION.md', 'THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-LICENSES.txt']

// Returns the copyright lines of a text. It leaves out the blank ones that a license template has to fill in, and the
// one of the GPL's own text, which belongs to its publisher.
const copyrights = (text) =>
  (text?.match(/^[ \t]*copyright (?:(?:\(c\)|©) *(?![[<{ ])|\d{4}).*$/gim) ?? []).map((line) => line.trim()).filter((line) => !line.includes('Free Software Foundation'))

export const block = (text) => `~~~~text\n${text.replace(/\r/g, '').trimEnd()}\n~~~~`

// Returns the entry of an app's release in THIRD-PARTY-NOTICES.md, read from its repository at `tag`. It has the
// license stated in its Cargo.toml, the copyright holders, and the complete license and notice files. Throws when the
// project doesn't accept the license or when the repository doesn't have its text. For "A OR B" it is enough to accept
// one of them. A person has to review any more complex expression.
export async function noticeOf(app, tag) {
  const names = ['Cargo.toml', 'README.md', ...LICENSES, ...NOTICES, ...LISTS]
  const files = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await getFile(app.repo, tag, name)])))
  const has = (list) => list.filter((name) => files[name])
  const license = files['Cargo.toml']?.match(/^\s*license\s*=\s*"([^"]+)"/m)?.[1]
  const accepted = /[()]|\bAND\b/.test(license) ? [] : (license ?? '').split(/ OR |\//).filter((id) => Object.hasOwn(ACCEPTED, id))
  if (!accepted.length) throw new Error(`its license is ${license ?? 'unknown'}, not one the project accepts`)
  const isText = (name, id) => ACCEPTED[id].test(files[name])
  if (!has(LICENSES).some((name) => accepted.some((id) => isText(name, id)))) throw new Error(`its repository has no text of its license, ${license}`)
  // When MIT can be chosen, the Apache text (11 KB) is only included if it names a copyright holder.
  const mit = accepted.includes('MIT') && has(LICENSES).some((name) => isText(name, 'MIT'))
  const texts = has(LICENSES).filter((name) => !mit || isText(name, 'MIT') || !isText(name, 'Apache-2.0') || copyrights(files[name]).length)
  const holders = [...new Set(texts.flatMap((name) => copyrights(files[name])))]
  if (!holders.length) {
    // A NOTICE names the holders of the app in its first paragraph, and further down those of what the app includes. In
    // a README, the line may continue after the holders, as in Lemon Studio's.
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
