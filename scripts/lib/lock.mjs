import { existsSync, readFileSync, writeFileSync } from 'node:fs'

// versions.lock.json: the last KEEP release tags of each app, the deployed one first.
// scripts/update.mjs moves it forward; scripts/build.mjs installs the first tag of each app.
const KEEP = 3

export function readLock(file) {
  if (!existsSync(file)) return { apps: {} }
  return { apps: JSON.parse(readFileSync(file, 'utf8')).apps ?? {} }
}

export const lockedTag = (lock, id) => lock.apps[id]?.[0]

// Puts `tag` first in the app's list, keeping the KEEP most recent tags.
export function promote(lock, id, tag) {
  lock.apps[id] = [tag, ...(lock.apps[id] ?? []).filter((t) => t !== tag)].slice(0, KEEP)
}

// The version `app` stays on when it can't move to its newest release. `locked` is its entry in the lock file, and
// `pending` the one in the update that waits to be merged. The pending version counts when it was made from the locked
// one, unless apps.json skips it now or it's a step back (a pin that was taken out), which is only right when the locked
// one is skipped.
export function stayOn({ skipTags = [] }, [current, ...old] = [], [tag, ...from] = []) {
  const stepBack = old.includes(tag) && !skipTags.includes(current)
  return (!current || from.includes(current)) && !skipTags.includes(tag) && !stepBack ? tag : current
}

// One app per line, in catalog order, so the file reads well and diffs show one line per update.
export function writeLock(file, lock, order) {
  const ids = order.filter((id) => lock.apps[id])
  const lines = ids.map((id) => `    ${JSON.stringify(id)}: ${JSON.stringify(lock.apps[id])}`)
  const comment = `Release tag of each app, newest (the deployed one) first, at most ${KEEP}. Updated daily by .github/workflows/update.yml, which puts a pinned app (pin in apps.json) on its pin; to stay on an older version of any app, set pin in apps.json.`
  writeFileSync(file, `{\n  "$comment": ${JSON.stringify(comment)},\n  "apps": {\n${lines.join(',\n')}\n  }\n}\n`)
}
