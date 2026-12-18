// Picking the release (and its web zip) an app is installed from.
import { lockedTag } from './lock.mjs'

// "<name>-web.zip", "<name>-<version>-web.zip", "<name>-web-<version>.zip"
export const DEFAULT_ASSET = '-web([-.][^/]*)?\\.zip$'

export const assetPattern = (app) => new RegExp(app.asset ?? DEFAULT_ASSET, 'i')

// The release's web zip for the app (uploaded, matching its asset pattern), or undefined.
export const webAsset = (release, app) => {
  const pattern = assetPattern(app)
  return release.assets.find((a) => pattern.test(a.name) && (a.state ?? 'uploaded') === 'uploaded')
}

// The newest stable (not pre-release) published release with a matching asset, or null when there is none.
// Apps with `prerelease: true` take the newest release, stable or not. Tags in the app's `skipTags`
// (releases whose web build is known to be broken) are passed over.
export function pickRelease(releases, app) {
  const skip = new Set(app.skipTags ?? [])
  const candidates = releases
    .filter((r) => !r.draft && !skip.has(r.tag_name))
    .map((r) => ({ release: r, asset: webAsset(r, app) }))
    .filter((c) => c.asset)
    .sort((a, b) => (b.release.published_at ?? '').localeCompare(a.release.published_at ?? ''))
  return (app.prerelease ? candidates[0] : candidates.find((c) => !c.release.prerelease)) ?? null
}

// The release the build installs for the app: the one its `pin` names, else the first tag versions.lock.json
// has for it (scripts/update.mjs keeps a pin first there too). One not in the lock yet, or whose tag is gone
// or has no web zip, gets the release pickRelease would choose, and `warning` says why. With no release to
// install, `release` and `asset` are null (and `warning` still says what happened to the locked tag). `github` supplies getRelease(repo, tag) and listReleases(repo) (lib/github.mjs, or a fake in tests);
// `lockFile` only names the lock in the warning.
export async function resolveRelease(app, lock, github, { lockFile = 'versions.lock.json' } = {}) {
  const tag = app.pin ?? lockedTag(lock, app.id)
  let problem
  if (tag) {
    try {
      const release = await github.getRelease(app.repo, tag)
      const asset = webAsset(release, app)
      if (asset) return { release, asset }
      problem = `${tag} from ${lockFile} has no web zip`
    } catch (e) {
      if (!/ 404 /.test(e.message)) throw e
      problem = `${tag} from ${lockFile} no longer exists`
    }
  }
  const pick = pickRelease(await github.listReleases(app.repo), app)
  const warning = problem && `${problem}${pick ? '; using its newest release instead' : ', and there is no other release to use'}`
  return { release: pick?.release ?? null, asset: pick?.asset ?? null, warning }
}
