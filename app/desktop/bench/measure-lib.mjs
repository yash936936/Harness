// Minimal historical desktop benchmark helpers. Native builds and process launches are disabled under D-117.

const HOST_EXECUTION_DISABLED = 'desktop benchmarks are disabled under D-117: native host builds and process launches are not permitted; run development and acceptance commands only inside an explicitly selected remote cloud sandbox.'

export function assertDesktopBenchmarkDisabled() {
  throw new Error(HOST_EXECUTION_DISABLED)
}

/** Pure aggregation helper for supplied process snapshots; it never queries or launches processes. */
export function sumTreeWorkingSetMB(procs, rootPid) {
  const byParent = new Map()
  for (const process of procs) {
    const children = byParent.get(process.ParentProcessId) ?? []
    children.push(process)
    byParent.set(process.ParentProcessId, children)
  }
  const byPid = new Map(procs.map((process) => [process.ProcessId, process]))
  const seen = new Set()
  const stack = [rootPid]
  let bytes = 0
  let processCount = 0
  while (stack.length) {
    const pid = stack.pop()
    if (seen.has(pid)) continue
    seen.add(pid)
    const process = byPid.get(pid)
    if (process) {
      bytes += Number(process.WorkingSetSize) || 0
      processCount += 1
    }
    for (const child of byParent.get(pid) ?? []) stack.push(child.ProcessId)
  }
  return { mb: bytes / 1024 / 1024, processCount }
}
