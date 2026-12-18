import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '../scripts/serve.mjs'
import { tempDir } from './helpers.mjs'

const dir = tempDir()
mkdirSync(join(dir, 'app', '文'), { recursive: true })
writeFileSync(join(dir, 'app', '文', 'index.html'), 'x')
writeFileSync(join(dir, 'app', '..config.json'), '{}')
const { server, url } = await serve({ dir, base: '/webCrafts/', port: 0 })
after(() => server.close())

// A folder asked for without its trailing slash is redirected the way Pages does it, whatever its name: a
// Location header can't carry the decoded name of a folder like 文, and the server would die on it.
test('serve redirects a folder to its trailing slash, keeping the path encoded', async () => {
  const res = await fetch(`${url}app/%E6%96%87?a=1`, { redirect: 'manual' })
  assert.equal(res.status, 301)
  assert.equal(res.headers.get('location'), '/webCrafts/app/%E6%96%87/?a=1')
})

// Only a path that climbs out of the site is refused, not a file whose name starts with two dots.
test('serve refuses paths out of the site but serves names that start with ..', async () => {
  assert.equal((await fetch(`${url}app/..config.json`)).status, 200)
  assert.equal((await fetch(`${url}app/%2e%2e/%2e%2e/x`)).status, 404)
})
