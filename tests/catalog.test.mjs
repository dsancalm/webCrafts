import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { loadCatalog, parseCatalog } from '../scripts/lib/catalog.mjs'

const root = join(import.meta.dirname, '..')

test('apps.json is valid and every app has an icon and both descriptions', () => {
  const { apps } = loadCatalog(join(root, 'apps.json'))
  assert.ok(apps.length > 0)
  for (const app of apps) {
    assert.ok(existsSync(join(root, 'icons', `${app.id}.png`)), `icons/${app.id}.png`)
    assert.ok(existsSync(join(root, 'icons', '256', `${app.id}.webp`)), `icons/256/${app.id}.webp`)
    assert.ok(app.description.es, `${app.id}: description.es`)
    assert.match(app.accent ?? '#000000', /^#[0-9a-f]{6}$/i, `${app.id}: accent`)
  }
})

test('rejects duplicate ids, bad ids, bad repos and bad pins', () => {
  const group = (apps) => ({ groups: [{ id: 'g', name: { en: 'G' }, apps }] })
  const app = (extra) => ({ id: 'a', name: 'A', repo: 'o/a', description: { en: 'A' }, ...extra })
  assert.throws(() => parseCatalog(group([app(), app()])), /duplicate/)
  assert.throws(() => parseCatalog(group([app({ id: 'Bad Id' })])), /lowercase/)
  // the dashboard's own folders in the site: installing the app there would wipe them
  for (const id of ['assets', 'icons']) assert.throws(() => parseCatalog(group([app({ id })])), /dashboard/)
  assert.throws(() => parseCatalog(group([app({ repo: 'nope' })])), /owner\/name/)
  assert.throws(() => parseCatalog(group([app({ asset: '(' })])), /Invalid regular expression/)
  assert.throws(() => parseCatalog(group([app({ skipTags: 'v1' })])), /skipTags/)
  assert.equal(parseCatalog(group([app({ pin: 'v1.2.3' })])).apps[0].pin, 'v1.2.3')
  assert.throws(() => parseCatalog(group([app({ pin: true })])), /pin must be a release tag/)
  assert.throws(() => parseCatalog(group([app({ pin: '' })])), /pin must be a release tag/)
  assert.throws(() => parseCatalog(group([app({ drafts: 'yes' })])), /drafts must be true or false/)
  assert.throws(() => parseCatalog(group([app({ recents: 'yes' })])), /recents must be true or false/)
})
