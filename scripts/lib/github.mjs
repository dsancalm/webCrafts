import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'

// GITHUB_API_URL is set on Actions runners. The tests set it to a local fake server.
const API = (process.env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/$/, '')
const RAW = (process.env.GITHUB_RAW_URL ?? 'https://raw.githubusercontent.com').replace(/\/$/, '')
const headers = (auth) => ({
  accept: 'application/vnd.github+json',
  'user-agent': 'webcrafts-build',
  ...(auth && process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
})

// Calls fetch and retries on network errors, 5xx answers and 429 (too many requests).
async function request(url, init = {}, { auth = true } = {}) {
  for (let attempt = 1; ; attempt++) {
    let res
    try {
      res = await fetch(url, { ...init, headers: { ...headers(auth), ...init.headers } })
    } catch (e) {
      if (attempt >= 4) throw e
    }
    if (res && ((res.status < 500 && res.status !== 429) || attempt >= 4)) return res
    await sleep(attempt * 2000)
  }
}

async function api(path) {
  const res = await request(`${API}/${path}`)
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

export const listReleases = (repo) => api(`repos/${repo}/releases?per_page=100`)
export const getRelease = (repo, tag) => api(`repos/${repo}/releases/tags/${encodeURIComponent(tag)}`)

// Returns a text file of the repo at `tag`, or null when the file doesn't exist there.
export async function getFile(repo, tag, path) {
  const res = await request(`${RAW}/${repo}/${encodeURIComponent(tag)}/${path}`, {}, { auth: false })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${repo} ${tag} ${path}: HTTP ${res.status}`)
  return res.text()
}

// Downloads a release asset to `file` from its API URL, or from its public download link if that fails.
export async function downloadAsset(asset, file) {
  let res = await request(asset.url, { headers: { accept: 'application/octet-stream' } })
  if (!res.ok && asset.browser_download_url) {
    await res.body?.cancel()
    res = await request(asset.browser_download_url, {}, { auth: false })
  }
  if (!res.ok) throw new Error(`download ${asset.name}: HTTP ${res.status}`)
  await pipeline(res.body, createWriteStream(file))
}
