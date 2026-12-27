// Chooses the release, and its web zip, that an app is installed from.
import { lockedTag } from './lock.mjs'

// "<name>-web.zip", "<name>-<version>-web.zip", "<name>-web-<version>.zip"
export const DEFAULT_ASSET = '-web([-.][^/]*)?\\.zip$'

// Returns the release's web zip: the asset that matches the app's pattern and has finished uploading. Undefined if
// none.
const webAsset = (release, app) => {
  const pattern = new RegExp(app.asset ?? DEFAULT_ASSET, 'i')
  return release.assets.find((a) => pattern.test(a.name) && (a.state ?? 'uploaded') === 'uploaded')
}

// Returns the newest published stable release with a matching asset, or null when there is none. For apps with
// `prerelease: true` it returns the newest release, stable or not. The tags in the app's `skipTags`, whose web build is
// known to be broken, are skipped.
export function pickRelease(releases, app) {
  const skip = new Set(app.skipTags ?? [])
  const candidates = releases
    .filter((r) => !r.draft && !skip.has(r.tag_name))
    .map((r) => ({ release: r, asset: webAsset(r, app) }))
    .filter((c) => c.asset)
    .sort((a, b) => (b.release.published_at ?? '').localeCompare(a.release.published_at ?? ''))
  return (app.prerelease ? candidates[0] : candidates.find((c) => !c.release.prerelease)) ?? null
}

// Returns the release that the build installs for the app: its `pin`, or else its first tag in the lock. If the app
// isn't in the lock yet, or its tag no longer exists or has no web zip, it returns the release that pickRelease
// chooses. `warning` explains why a pinned or locked tag wasn't used. When there is no release to install, `release`
// and `asset` are null.
export async function resolveRelease(app, lock, github, { lockFile = 'versions.lock.json' } = {}) {
  const tag = app.pin ?? lockedTag(lock, app.id)
  const source = app.pin ? 'pin in apps.json' : lockFile
  let problem
  if (tag) {
    try {
      const release = await github.getRelease(app.repo, tag)
      const asset = webAsset(release, app)
      if (asset) return { release, asset }
      problem = `${tag} from ${source} has no web zip`
    } catch (e) {
      if (!/ 404 /.test(e.message)) throw e
      problem = `${tag} from ${source} no longer exists`
    }
  }
  const pick = pickRelease(await github.listReleases(app.repo), app)
  const warning = problem && `${problem}${pick ? '; using its newest release instead' : ', and there is no other release to use'}`
  return { release: pick?.release ?? null, asset: pick?.asset ?? null, warning }
}
