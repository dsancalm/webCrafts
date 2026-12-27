import { existsSync, readFileSync, writeFileSync } from 'node:fs'

// versions.lock.json has the last KEEP release tags of each app, with the deployed one first.
// scripts/update.mjs adds the new ones and scripts/build.mjs installs the first tag of each app.
const KEEP = 3

export function readLock(file) {
  if (!existsSync(file)) return { apps: {} }
  return { apps: JSON.parse(readFileSync(file, 'utf8')).apps ?? {} }
}

export const lockedTag = (lock, id) => lock.apps[id]?.[0]

// Puts `tag` first in the app's list and keeps the KEEP most recent tags.
export function promote(lock, id, tag) {
  lock.apps[id] = [tag, ...(lock.apps[id] ?? []).filter((t) => t !== tag)].slice(0, KEEP)
}

// Writes one app per line, in catalog order, so that the file is easy to read and each update changes one line.
export function writeLock(file, lock, order) {
  const ids = order.filter((id) => lock.apps[id])
  const lines = ids.map((id) => `    ${JSON.stringify(id)}: ${JSON.stringify(lock.apps[id])}`)
  const comment = `Release tag of each app, newest (the deployed one) first, at most ${KEEP}. Updated daily by .github/workflows/update.yml. To keep an app on a given version, set its pin in apps.json: the update then writes that tag here.`
  writeFileSync(file, `{\n  "$comment": ${JSON.stringify(comment)},\n  "apps": {\n${lines.join(',\n')}\n  }\n}\n`)
}
