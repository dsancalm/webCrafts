// Returns the new releases that shouldn't be promoted, with the reason. `built` is the `apps` field of the trial
// build's versions.json. `smoke` is the `apps` field of the smoke test report ({ [id]: { ok, problems } }), or null
// when Chrome couldn't run. In that case only the build is taken into account.
export function rejectedUpdates(ids, built, smoke) {
  const rejected = new Map()
  for (const id of ids) {
    const b = built[id]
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
