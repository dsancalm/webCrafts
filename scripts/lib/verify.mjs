// Which of the releases about to be promoted shouldn't be, with the reason: `built` is the trial build's
// versions.json `apps`, `smoke` the smoke report's `apps` ({ [id]: { ok, problems } }), or null when Chrome
// couldn't run (the build alone decides).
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
