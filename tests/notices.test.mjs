import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, MIT, tempDir, writeCatalog } from './helpers.mjs'

const root = join(import.meta.dirname, '..')

// Runs scripts/notices.mjs with `apps` and `lock` against a fake raw.githubusercontent.com that has `files`
// ({ 'owner/repo/tag/path': text }). `before` is the file of an earlier run. Resolves to the resulting file, or null,
// the exit code and stderr.
async function notices(files, apps, lock, before) {
  const dir = tempDir()
  const out = join(dir, 'out.md')
  if (before) writeFileSync(out, before)
  writeCatalog(join(dir, 'apps.json'), apps)
  writeFileSync(join(dir, 'lock.json'), JSON.stringify({ apps: lock }))
  const server = createServer((req, res) => {
    const text = files[decodeURIComponent(req.url.slice(1))]
    if (text === 403) return res.writeHead(403).end()
    res.writeHead(text === undefined ? 404 : 200).end(text)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    const args = ['scripts/notices.mjs', '--catalog', join(dir, 'apps.json'), '--lock', join(dir, 'lock.json'), '--out', out]
    const env = { ...process.env, GITHUB_RAW_URL: `http://127.0.0.1:${server.address().port}` }
    const { stderr, code = 0 } = await promisify(execFile)(process.execPath, args, { cwd: root, env }).catch((e) => e)
    return { text: existsSync(out) ? readFileSync(out, 'utf8') : null, stderr, code }
  } finally {
    server.close()
  }
}

const GPL = ' GNU GENERAL PUBLIC LICENSE\n Version 3, 29 June 2007\n\n Copyright (C) 2007 Free Software Foundation, Inc.\n    Copyright (C) <year>  <name of author>\n'
const APACHE = 'Apache License\nVersion 2.0, January 2004\n\nCopyright [yyyy] [name of copyright owner]\n'

test('each app goes in at its deployed version, with its own copyright, license and notice', async () => {
  const { text, stderr } = await notices(
    {
      'o/photo/v2/Cargo.toml': '[workspace.package]\nlicense = "MIT OR Apache-2.0"\n',
      'o/photo/v2/LICENSE-MIT': MIT('Photo team'),
      'o/photo/v2/LICENSE-APACHE': APACHE,
      'o/photo/v2/NOTICE': 'Photo includes the Inter font.',
      'o/gpl/v5/Cargo.toml': 'license = "GPL-3.0-or-later"\nauthors = ["GPL people"]\n',
      'o/gpl/v5/LICENSE': GPL,
      'o/apache/v1/Cargo.toml': 'license = "MIT OR Apache-2.0"\n',
      'o/apache/v1/LICENSE-APACHE': APACHE,
    },
    [app('photo', 'o/photo'), app('gpl', 'o/gpl', { pin: 'v5' }), app('apache', 'o/apache'), app('unreleased', 'o/none')],
    { photo: ['v2', 'v1'], gpl: ['v6'], apache: ['v1'] },
  )
  assert.ok(text, stderr)
  assert.match(text, /### photo v2\n\n- Licencia: MIT OR Apache-2\.0\n- Copyright: Copyright \(c\) 2026 Photo team\n/)
  assert.match(text, /Photo includes the Inter font\./)
  // the site installs the pin, whatever the lock says, and the FSF owns the text of the GPL, not the app
  assert.match(text, /### gpl v5\n\n- Licencia: GPL-3\.0-or-later\n- Copyright: GPL people\n/)
  assert.match(text, /Version 3, 29 June 2007/)
  assert.equal(text.match(/January 2004/g).length, 1, 'the Apache text only where there is no MIT to choose')
  assert.match(text, /Bricolage Grotesque/)
})

// MIT requires the names of all the holders to be kept, whatever file of the repo they are in.
test('no holder is lost or cut, whatever license file they are in', async () => {
  const { text, stderr } = await notices(
    {
      'o/one/v1/Cargo.toml': 'license = "MIT OR Apache-2.0"\n',
      'o/one/v1/LICENSE-MIT': MIT('John Q. Public'),
      'o/one/v1/LICENSE-APACHE': `${APACHE}\nCopyright 2025 Acme\n`,
      'o/two/v1/Cargo.toml': 'license = "GPL-3.0-only"\n',
      'o/two/v1/LICENSE': GPL,
      'o/two/v1/README.md': '# Two\n\nCopyright (C) 2026 Two Inc. and friends. Each file says\nwhose it is.',
    },
    [app('one', 'o/one'), app('two', 'o/two')],
    { one: ['v1'], two: ['v1'] },
  )
  assert.ok(text, stderr)
  assert.match(text, /- Copyright: Copyright \(c\) 2026 John Q\. Public; Copyright 2025 Acme\n/)
  assert.match(text, /- Copyright: Copyright \(C\) 2026 Two Inc\. and friends\.\n/)
})

// LightCraft Classic's NOTICE quotes the license of the icons it includes, whose author isn't the author of the app.
test('the holder of something an app includes does not pass for the holder of the app', async () => {
  const gpl = (repo, notice) => ({ [`${repo}/v1/Cargo.toml`]: 'license = "GPL-3.0-only"\n', [`${repo}/v1/LICENSE`]: GPL, [`${repo}/v1/NOTICE`]: notice })
  const { text, stderr } = await notices(
    {
      ...gpl('o/fork', 'Fork\n\n- Fork of X, Copyright (c) 2026 X team\n- Icons:\n\n  Copyright (c) Some Icon Author\n'),
      ...gpl('o/own', 'Own\nCopyright 2026 Own Inc.\n\nCopyright (c) Some Icon Author\n'),
    },
    [app('fork', 'o/fork'), app('own', 'o/own')],
    { fork: ['v1'], own: ['v1'] },
  )
  assert.ok(text, stderr)
  assert.match(text, /- Copyright: Colaboradores de fork y los titulares que nombra su NOTICE\n/)
  assert.match(text, /- Copyright: Copyright 2026 Own Inc\.\n/)
})

test('it fails, writing nothing, for an app whose license is not accepted or not there to read', async () => {
  const apps = [app('photo', 'o/photo')]
  const lock = { photo: ['v1'] }
  const files = (license) => ({ 'o/photo/v1/Cargo.toml': license && `license = "${license}"\n`, 'o/photo/v1/LICENSE': MIT('x') })
  for (const license of ['BUSL-1.1', 'AGPL-3.0-only', 'MIT AND CC-BY-NC-4.0', '(Zlib OR MIT) AND CC-BY-NC-4.0', '', undefined]) {
    const { text, stderr } = await notices(files(license), apps, lock)
    assert.equal(text, null, `${license}`)
    assert.match(stderr, /photo v1: its license is .*, not one the project accepts/)
  }
  // The MIT text isn't valid for an app that declares the GPL. When the GPL text is there under its own name, it is
  // accepted.
  const other = await notices(files('GPL-3.0-only'), apps, lock)
  assert.equal(other.text, null)
  assert.match(other.stderr, /no text of its license, GPL-3\.0-only/)
  assert.ok((await notices({ ...files('GPL-3.0-only'), 'o/photo/v1/LICENSE-GPL-3.0.txt': GPL }, apps, lock)).text)
  // An error is not the same as a missing file. If it were treated as one, the notice would be published without that
  // file and nobody would know.
  const failing = await notices({ ...files('MIT'), 'o/photo/v1/NOTICE': 403 }, apps, lock)
  assert.equal(failing.text, null)
  assert.match(failing.stderr, /NOTICE: HTTP 403/)
})

test('an app that can no longer be read keeps its entry, and does not stop the others', async () => {
  const project = (repo, tag) => ({ [`${repo}/${tag}/Cargo.toml`]: 'license = "MIT"\n', [`${repo}/${tag}/LICENSE`]: MIT(repo) })
  const apps = [app('gone', 'o/gone'), app('word', 'o/word')]
  const first = await notices({ ...project('o/gone', 'v1'), ...project('o/word', 'v1') }, apps, { gone: ['v1'], word: ['v1'] })
  const next = await notices(project('o/word', 'v2'), apps, { gone: ['v1'], word: ['v2'] }, first.text)
  assert.equal(next.code, 0, next.stderr)
  const entry = (text, name) => text.split(`\n### ${name} `)[1].split('\n### ')[0]
  assert.equal(entry(next.text, 'gone'), entry(first.text, 'gone'))
  assert.match(entry(next.text, 'word'), /^v2\n/)
  assert.match(next.stderr, /gone v1: .*; its notice stays as it was/)
  // The entry of another version isn't valid for the version being published.
  const moved = await notices(project('o/word', 'v2'), apps, { gone: ['v2'], word: ['v2'] }, first.text)
  assert.notEqual(moved.code, 0)
  assert.equal(moved.text, first.text)
})

test('THIRD-PARTY-NOTICES.md has every app of the catalog, at its version', () => {
  const read = (file) => readFileSync(join(root, file), 'utf8')
  const text = read('THIRD-PARTY-NOTICES.md')
  const lock = JSON.parse(read('versions.lock.json')).apps
  for (const a of JSON.parse(read('apps.json')).groups.flatMap((g) => g.apps)) {
    assert.ok(text.includes(`\n### ${a.name} ${a.pin ?? lock[a.id]?.[0]}\n`), `${a.name}: run node scripts/update.mjs, if it's new, and node scripts/notices.mjs`)
  }
})
