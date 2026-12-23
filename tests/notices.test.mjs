import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app, tempDir, writeCatalog } from './helpers.mjs'

// Runs scripts/notices.mjs on `apps` and `lock` against a stand-in for raw.githubusercontent.com that has `files`
// ({ 'owner/repo/tag/path': text }). Resolves to the file it wrote, or null when it failed, and its stderr.
async function notices(files, apps, lock) {
  const dir = tempDir()
  const out = join(dir, 'out.md')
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
    const { stderr } = await promisify(execFile)(process.execPath, args, { cwd: join(import.meta.dirname, '..'), env }).catch((e) => e)
    return { text: existsSync(out) ? readFileSync(out, 'utf8') : null, stderr }
  } finally {
    server.close()
  }
}

const MIT = (who) => `MIT License\n\nCopyright (c) 2026 ${who}\n\nPermission is hereby granted`
const GPL = ' GNU GENERAL PUBLIC LICENSE\n Copyright (C) 2007 Free Software Foundation, Inc.\n'

test('each app goes in at its deployed version, with its own copyright and notice, and each license text once', async () => {
  const { text, stderr } = await notices(
    {
      'o/photo/v2/Cargo.toml': '[workspace.package]\nlicense = "MIT OR Apache-2.0"\n',
      'o/photo/v2/LICENSE-MIT': MIT('Photo team'),
      'o/photo/v2/NOTICE': 'Photo includes the Inter font.',
      'o/word/v1/Cargo.toml': 'license = "MIT"\n',
      'o/word/v1/LICENSE': MIT('Word team'),
      'o/word/v1/LICENSE-MIT': MIT('Word team'),
      'o/gpl/v5/Cargo.toml': 'license = "GPL-3.0-or-later"\nauthors = ["GPL people"]\n',
      'o/gpl/v5/LICENSE': GPL,
    },
    [app('photo', 'o/photo'), app('word', 'o/word'), app('gpl', 'o/gpl', { pin: 'v5' }), app('unreleased', 'o/none')],
    { photo: ['v2', 'v1'], word: ['v1'], gpl: ['v6'] },
  )
  assert.ok(text, stderr)
  assert.match(text, /### photo v2\n\n- Licencia: MIT OR Apache-2\.0\n- Copyright: Copyright \(c\) 2026 Photo team\n/)
  assert.match(text, /Photo includes the Inter font\./)
  assert.match(text, /### word v1\n\n- Licencia: MIT\n- Copyright: Copyright \(c\) 2026 Word team\n/)
  // the pin is what the site installs, whatever the lock says; and the FSF owns the GPL's text, not the app
  assert.match(text, /### gpl v5\n\n- Licencia: GPL-3\.0-or-later\n- Copyright: GPL people\n/)
  assert.equal(text.match(/Permission is hereby granted/g).length, 2, 'the MIT text once, and the OFL of the font')
  assert.match(text, /### photo, word\n/)
  assert.match(text, /Bricolage Grotesque/)
})

// MIT asks for the holder's name to stay, wherever the repo keeps its license.
test('the holder is found in a lone LICENSE, and what the README says after the name is cut', async () => {
  const { text, stderr } = await notices(
    {
      'o/one/v1/Cargo.toml': 'license = "MIT"\n',
      'o/one/v1/LICENSE': MIT('Jane Doe'),
      'o/two/v1/Cargo.toml': 'license = "(MIT OR Apache-2.0) AND ISC"\n',
      'o/two/v1/LICENSE': GPL,
      'o/two/v1/README.md': '# Two\n\nCopyright (C) 2026 Two Inc. and friends. Each file says\nwhose it is.',
    },
    [app('one', 'o/one'), app('two', 'o/two')],
    { one: ['v1'], two: ['v1'] },
  )
  assert.ok(text, stderr)
  assert.match(text, /- Copyright: Copyright \(c\) 2026 Jane Doe\n/)
  assert.match(text, /- Copyright: Copyright \(C\) 2026 Two Inc\. and friends\.\n/)
})

test('an app whose license the project does not accept, or is not there to read, stops it', async () => {
  const apps = [app('photo', 'o/photo')]
  const lock = { photo: ['v1'] }
  const files = (license) => ({ 'o/photo/v1/Cargo.toml': license && `license = "${license}"\n`, 'o/photo/v1/LICENSE': MIT('x') })
  for (const license of ['BUSL-1.1', 'AGPL-3.0-only', 'MIT AND CC-BY-NC-4.0', '(Zlib OR MIT) AND CC-BY-NC-4.0', '', undefined]) {
    const { text, stderr } = await notices(files(license), apps, lock)
    assert.equal(text, null, `${license}`)
    assert.match(stderr, /photo v1: license .*, not one the project accepts/)
  }
  const noText = await notices({ 'o/photo/v1/Cargo.toml': 'license = "MIT"\n' }, apps, lock)
  assert.match(noText.stderr, /no license text/)
  // An error isn't a missing file: the notice would silently go out without it.
  const failing = await notices({ ...files('MIT'), 'o/photo/v1/NOTICE': 403 }, apps, lock)
  assert.equal(failing.text, null)
  assert.match(failing.stderr, /NOTICE: HTTP 403/)
})

test('THIRD-PARTY-NOTICES.md has every app of the catalog', () => {
  const root = join(import.meta.dirname, '..')
  const text = readFileSync(join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8')
  for (const g of JSON.parse(readFileSync(join(root, 'apps.json'), 'utf8')).groups) {
    for (const a of g.apps) assert.ok(text.includes(`\n### ${a.name} `), `${a.name}: run node scripts/update.mjs, if it's new, and node scripts/notices.mjs`)
  }
})
