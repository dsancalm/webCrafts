// Deciding which of the releases about to be promoted shouldn't be, from the trial build
// (scripts/build.mjs --only into a temporary folder) and the smoke test of those pages (scripts/smoke.mjs).

// `built` is the trial build's versions.json `apps`, `smoke` the smoke report's `apps`
// ({ [id]: { ok, problems } }). `smoke` is null when the smoke test couldn't run at all (no browser): the
// build alone decides then. Returns a Map of the ids that shouldn't be promoted, with the reason.
export function rejectedUpdates(ids, built, smoke) {
  const rejected = new Map()
  for (const id of ids) {
    const b = built?.[id]
    if (b?.status !== 'ok') {
      rejected.set(id, `doesn't install${b?.error ? `: ${b.error}` : ''}`)
      continue
    }
    if (!smoke) continue
    const s = smoke[id]
    if (!s?.ok) {
      const problem = s?.problems?.[0]?.replace(`${id}: `, '').slice(0, 200)
      rejected.set(id, `fails in Chrome${problem ? `: ${problem}` : ''}`)
    }
  }
  return rejected
}
