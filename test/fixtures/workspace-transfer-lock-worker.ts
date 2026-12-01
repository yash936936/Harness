import { SQLiteWorkspaceStore } from '../../src/bundles/app-core/index.js'

async function main(): Promise<void> {
  const [mode, databasePath, workspaceId, ownerId, leaseId, fenceText, nowText, holdText] = process.argv.slice(2)
  if (!mode || !databasePath || !workspaceId || !ownerId || !leaseId || !fenceText || !nowText) {
    throw new TypeError('workspace transfer lock worker arguments are incomplete')
  }
  const fencingToken = Number(fenceText)
  const now = Number(nowText)
  if (!Number.isSafeInteger(fencingToken) || fencingToken < 1 || !Number.isSafeInteger(now)) {
    throw new TypeError('workspace transfer lock worker arguments are invalid')
  }
  const store = new SQLiteWorkspaceStore(databasePath, { now: () => now })
  const transition = (expectedState: 'ready' | 'transferring', nextState: 'ready' | 'transferring') =>
    store.transitionSession({
      workspaceId,
      ownerId,
      leaseId,
      fencingToken,
      expectedState,
      nextState,
    })

  if (mode === 'hold') {
    await transition('ready', 'transferring')
    process.stdout.write('locked\\n')
    const holdMs = Number(holdText ?? '250')
    await new Promise((resolve) => setTimeout(resolve, holdMs))
    await transition('transferring', 'ready')
    process.stdout.write('released\\n')
    return
  }
  if (mode === 'stale') {
    try {
      await transition('ready', 'transferring')
      process.stdout.write('unexpected-success\\n')
      process.exitCode = 1
    } catch (error) {
      if (!(error instanceof Error) || !/stale owner|unexpected session state/.test(error.message)) throw error
      process.stdout.write('rejected\\n')
    }
    return
  }
  throw new TypeError('workspace transfer lock worker mode is invalid')
}

main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : 'worker failed') + '\\n')
  process.exitCode = 1
})
