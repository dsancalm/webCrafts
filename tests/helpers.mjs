import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { execFile, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

export const tempDir = () => mkdtempSync(join(tmpdir(), 'webcrafts-test-'))

// Creates a zip with `files` ({ 'path/in/zip': 'contents' }) and returns its path.
export function makeZip(files) {
  const dir = tempDir()
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, 'src', path)), { recursive: true })
    writeFileSync(join(dir, 'src', path), contents)
  }
  const zip = join(dir, 'out.zip')
  execFileSync('zip', ['-q', '-r', zip, '.'], { cwd: join(dir, 'src') })
  return zip
}

export const MIT = (who) => `MIT License\n\nCopyright (c) 2026 ${who}\n\nPermission is hereby granted, free of charge`
const MIT_PROJECT = { 'Cargo.toml': 'license = "MIT"\n', LICENSE: MIT('its team') }

// Starts a fake api.github.com. `releases` maps each owner/repo to its releases. The assets of a release have a `zip`
// (local path), which is served at the API URL of the asset.
export async function fakeGitHub(releases) {
  const assets = new Map()
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    const m = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/releases$/)
    if (m) {
      const list = releases[m[1]]
      if (!list) return res.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"Not Found"}')
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(list.map(strip)))
    }
    const t = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/releases\/tags\/(.+)$/)
    if (t) {
      const release = releases[t[1]]?.find((r) => r.tag_name === decodeURIComponent(t[2]))
      if (!release) return res.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"Not Found"}')
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(strip(release)))
    }
    // raw.githubusercontent.com: a release has the files of an MIT project, unless `files` sets others
    const f = url.pathname.match(/^\/raw\/([^/]+\/[^/]+)\/([^/]+)\/(.+)$/)
    const text = f && (releases[f[1]]?.find((r) => r.tag_name === decodeURIComponent(f[2]))?.files ?? MIT_PROJECT)[f[3]]
    if (text) return res.writeHead(200).end(text)
    const a = url.pathname.match(/^\/assets\/(\d+)$/)
    if (a && assets.has(Number(a[1])) && req.headers.accept === 'application/octet-stream') {
      return res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(readFileSync(assets.get(Number(a[1]))))
    }
    res.writeHead(404).end()
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  let id = 1
  const strip = (r) => ({
    ...r,
    assets: r.assets.map((asset) => ({ ...asset, zip: undefined })),
  })
  for (const list of Object.values(releases)) {
    for (const r of list) {
      r.html_url ??= `https://github.com/x/y/releases/tag/${r.tag_name}`
      for (const asset of r.assets) {
        asset.id ??= id++
        asset.url = `${base}/assets/${asset.id}`
        if (asset.zip) {
          assets.set(asset.id, asset.zip)
          asset.size = statSync(asset.zip).size
        }
      }
    }
  }
  return { url: base, close: () => server.close() }
}

// A minimal app page.
export const page = (title = 'x', body = '<script type="module" src="./main.js"></script>') =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`

export const writeCatalog = (file, apps) => writeFileSync(file, JSON.stringify({ groups: [{ id: 'g', name: { en: 'G', es: 'G' }, apps }] }))

export const app = (id, repo, extra = {}) => ({ id, name: id, repo, description: { en: id, es: id }, ...extra })

// A release with one web zip that contains `files`.
export const release = (tag, files, extra = {}) => ({
  tag_name: tag,
  published_at: '2026-10-01T00:00:00Z',
  prerelease: false,
  assets: [{ name: `app-web-${tag}.zip`, state: 'uploaded', zip: makeZip(files) }],
  ...extra,
})

// Runs scripts/build.mjs with output in <dir>/dist, against a fake GitHub that serves `releases`. `apps` is the catalog
// and <dir>/versions.lock.json the lock. Resolves to { stdout, stderr } and the apps of the versions.json it wrote.
export async function buildSite(dir, { releases, apps, args = [], env = {} }) {
  const gh = await fakeGitHub(releases)
  const catalog = join(dir, 'apps.json')
  writeCatalog(catalog, apps)
  const build = ['scripts/build.mjs', '--catalog', catalog, '--out', join(dir, 'dist'), '--cache', join(dir, 'cache'), '--lock', join(dir, 'versions.lock.json')]
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [...build, ...args], {
      cwd: join(import.meta.dirname, '..'),
      env: { ...process.env, GITHUB_API_URL: gh.url, GITHUB_TOKEN: '', GITHUB_STEP_SUMMARY: '', GITHUB_ACTIONS: '', ...env },
    })
    return { stdout, stderr, versions: JSON.parse(readFileSync(join(dir, 'dist', 'versions.json'), 'utf8')).apps }
  } finally {
    gh.close()
  }
}
