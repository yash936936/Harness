/** Guest-side no-follow workspace byte transfer scripts. */
import type { Writable } from 'node:stream'

type GuestFs = typeof import('node:fs')
type GuestCrypto = typeof import('node:crypto')

/**
 * Guest-side reader. Each path component is opened relative to a held directory
 * descriptor through /proc/self/fd and O_NOFOLLOW, so a replaced parent or leaf
 * symlink cannot redirect the read outside the workspace.
 */
export async function runGuestWorkspaceRead(
  fs: GuestFs,
  crypto: GuestCrypto,
  output: Writable,
  args: readonly string[],
): Promise<string> {
  const [rootPath, relativePath, sizeText, expectedSha256, maxFileText, chunkText] = args
  const expectedSize = Number(sizeText)
  const maxFileBytes = Number(maxFileText)
  const chunkBytes = Number(chunkText)
  const expectedModeText = args[6]
  const expectedMode = expectedModeText === undefined || expectedModeText === '-' ? undefined : Number(expectedModeText)
  if (!rootPath || !relativePath || relativePath.length > 1_024 || relativePath.startsWith('/') ||
      relativePath.includes('\\') || !Number.isSafeInteger(expectedSize) || expectedSize < 0 ||
      !Number.isSafeInteger(maxFileBytes) || maxFileBytes < 0 || expectedSize > maxFileBytes ||
      !Number.isSafeInteger(chunkBytes) || chunkBytes < 3 || chunkBytes > 1_048_576 ||
      (expectedSha256 !== '-' && !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '')) ||
      (expectedMode !== undefined && (!Number.isSafeInteger(expectedMode) || expectedMode < 0 || expectedMode > 0o777))) {
    throw new TypeError('invalid read request')
  }
  const segments = relativePath.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || /[\u0000-\u001f\u007f]/.test(segment))) {
    throw new TypeError('invalid relative path')
  }
  const noFollow = fs.constants.O_NOFOLLOW
  const directory = fs.constants.O_DIRECTORY
  if (noFollow === undefined || directory === undefined) throw new Error('no-follow directory opens are unavailable')
  const directoryFlags = fs.constants.O_RDONLY | directory | noFollow
  const fileFlags = fs.constants.O_RDONLY | noFollow | (fs.constants.O_NONBLOCK ?? 0)
  let rootFd = -1
  let parentFd = -1
  let fileFd = -1
  let verifyFd = -1
  try {
    rootFd = fs.openSync(rootPath, directoryFlags)
    const rootIdentity = fs.fstatSync(rootFd)
    if (!rootIdentity.isDirectory()) throw new TypeError('workspace root is not a directory')
    parentFd = rootFd
    for (const segment of segments.slice(0, -1)) {
      const nextFd = fs.openSync(`/proc/self/fd/${parentFd}/${segment}`, directoryFlags)
      if (!fs.fstatSync(nextFd).isDirectory()) {
        fs.closeSync(nextFd)
        throw new TypeError('workspace parent is not a directory')
      }
      if (parentFd !== rootFd) fs.closeSync(parentFd)
      parentFd = nextFd
    }
    fileFd = fs.openSync(`/proc/self/fd/${parentFd}/${segments.at(-1)}`, fileFlags)
    const before = fs.fstatSync(fileFd)
    if (!before.isFile() || before.nlink !== 1 || (before.mode & 0o7000) !== 0 || before.size !== expectedSize ||
        (expectedMode !== undefined && (before.mode & 0o777) !== expectedMode)) {
      throw new TypeError('workspace file metadata changed or is not transferable')
    }
    const digest = crypto.createHash('sha256')
    const buffer = Buffer.alloc(chunkBytes)
    let carry = Buffer.alloc(0)
    let total = 0
    const write = async (value: string): Promise<void> => {
      if (!value || output.write(value)) return
      await new Promise<void>((resolve, reject) => {
        output.once('drain', resolve)
        output.once('error', reject)
      })
    }
    while (true) {
      const count = fs.readSync(fileFd, buffer, 0, buffer.length, null)
      if (count === 0) break
      total += count
      if (total > expectedSize || total > maxFileBytes) throw new RangeError('workspace file exceeded its declared size')
      const chunk = buffer.subarray(0, count)
      digest.update(chunk)
      const combined = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const aligned = combined.length - (combined.length % 3)
      if (aligned > 0) await write(combined.subarray(0, aligned).toString('base64'))
      carry = Buffer.from(combined.subarray(aligned))
    }
    if (carry.length) await write(carry.toString('base64'))
    const after = fs.fstatSync(fileFd)
    const currentLeaf = fs.lstatSync(`/proc/self/fd/${parentFd}/${segments.at(-1)}`)
    if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs || after.mode !== before.mode ||
        !currentLeaf.isFile() || currentLeaf.dev !== before.dev || currentLeaf.ino !== before.ino ||
        currentLeaf.nlink !== 1 || currentLeaf.mode !== before.mode || total !== expectedSize) {
      throw new TypeError('workspace file changed during transfer or failed integrity validation')
    }
    verifyFd = fs.openSync(rootPath, directoryFlags)
    const verifiedRoot = fs.fstatSync(verifyFd)
    if (verifiedRoot.dev !== rootIdentity.dev || verifiedRoot.ino !== rootIdentity.ino) {
      throw new TypeError('workspace root path changed during transfer')
    }
    for (const segment of segments.slice(0, -1)) {
      const nextFd = fs.openSync(`/proc/self/fd/${verifyFd}/${segment}`, directoryFlags)
      fs.closeSync(verifyFd)
      verifyFd = nextFd
    }
    const openedParent = fs.fstatSync(parentFd)
    const currentParent = fs.fstatSync(verifyFd)
    if (openedParent.dev !== currentParent.dev || openedParent.ino !== currentParent.ino) {
      throw new TypeError('workspace parent path changed during transfer')
    }
    fs.closeSync(verifyFd)
    verifyFd = -1
    const actualSha256 = digest.digest('hex')
    if (expectedSha256 !== '-' && actualSha256 !== expectedSha256) {
      throw new TypeError('workspace file SHA-256 mismatch')
    }
    return actualSha256
  } finally {
    if (fileFd >= 0) fs.closeSync(fileFd)
    if (verifyFd >= 0) fs.closeSync(verifyFd)
    if (parentFd >= 0 && parentFd !== rootFd) fs.closeSync(parentFd)
    if (rootFd >= 0) fs.closeSync(rootFd)
  }
}

/**
 * Guest-side staging writer. It writes only below the user's private
 * .harness-transfer directory, creates parents without following symlinks, and
 * publishes the staged file with a no-overwrite hard-link operation.
 */
export async function runGuestWorkspaceWrite(
  fs: GuestFs,
  crypto: GuestCrypto,
  input: AsyncIterable<Uint8Array>,
  args: readonly string[],
): Promise<void> {
  const [homePath, relativeStagePath, sizeText, expectedSha256, maxFileText, chunkText] = args
  const expectedSize = Number(sizeText)
  const maxFileBytes = Number(maxFileText)
  const chunkBytes = Number(chunkText)
  if (!homePath || !relativeStagePath || relativeStagePath.length > 512 ||
      relativeStagePath.startsWith('/') || relativeStagePath.includes('\\') ||
      !Number.isSafeInteger(expectedSize) || expectedSize < 0 ||
      !Number.isSafeInteger(maxFileBytes) || maxFileBytes < 0 || expectedSize > maxFileBytes ||
      !Number.isSafeInteger(chunkBytes) || chunkBytes < 1 || chunkBytes > 1_048_576 ||
      !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '')) {
    throw new TypeError('invalid staging request')
  }
  const segments = relativeStagePath.split('/')
  if (segments.some((segment) => !/^[A-Za-z0-9_-]{1,128}$/.test(segment))) {
    throw new TypeError('invalid staging path')
  }
  const noFollow = fs.constants.O_NOFOLLOW
  const directory = fs.constants.O_DIRECTORY
  if (noFollow === undefined || directory === undefined) throw new Error('no-follow directory opens are unavailable')
  const directoryFlags = fs.constants.O_RDONLY | directory | noFollow
  const fileFlags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow
  let homeFd = -1
  let parentFd = -1
  let fileFd = -1
  let temporaryPath = ''
  let publishedPath = ''
  try {
    homeFd = fs.openSync(homePath, directoryFlags)
    if (!fs.fstatSync(homeFd).isDirectory()) throw new TypeError('home root is not a directory')
    parentFd = homeFd
    const directories = ['.harness-transfer', ...segments.slice(0, -1)]
    for (const segment of directories) {
      const directoryPath = `/proc/self/fd/${parentFd}/${segment}`
      let nextFd: number
      try {
        nextFd = fs.openSync(directoryPath, directoryFlags)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        fs.mkdirSync(directoryPath, { mode: 0o700 })
        nextFd = fs.openSync(directoryPath, directoryFlags)
      }
      const stats = fs.fstatSync(nextFd)
      if (!stats.isDirectory() || (stats.mode & 0o077) !== 0) {
        fs.closeSync(nextFd)
        throw new TypeError('staging directory permissions are not private')
      }
      if (parentFd !== homeFd) fs.closeSync(parentFd)
      parentFd = nextFd
    }
    const targetPath = `/proc/self/fd/${parentFd}/${segments.at(-1)}`
    try {
      fs.lstatSync(targetPath)
      throw new TypeError('staging target already exists')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    const temporaryName = `.tmp-${crypto.randomBytes(16).toString('hex')}`
    temporaryPath = `/proc/self/fd/${parentFd}/${temporaryName}`
    fileFd = fs.openSync(temporaryPath, fileFlags, 0o600)
    const digest = crypto.createHash('sha256')
    let total = 0
    for await (const value of input) {
      const chunk = Buffer.from(value)
      if (chunk.length === 0) continue
      total += chunk.length
      if (total > expectedSize || total > maxFileBytes) throw new RangeError('staging input exceeded its declared size')
      for (let start = 0; start < chunk.length; start += chunkBytes) {
        const part = chunk.subarray(start, Math.min(chunk.length, start + chunkBytes))
        digest.update(part)
        let offset = 0
        while (offset < part.length) {
          const written = fs.writeSync(fileFd, part, offset, part.length - offset)
          if (written <= 0) throw new Error('staging write made no progress')
          offset += written
        }
      }
    }
    if (total !== expectedSize || digest.digest('hex') !== expectedSha256) {
      throw new TypeError('staged bytes failed size or SHA-256 validation')
    }
    fs.fsyncSync(fileFd)
    fs.closeSync(fileFd)
    fileFd = -1
    // link() fails rather than replacing an existing target or following a target symlink.
    fs.linkSync(temporaryPath, targetPath)
    publishedPath = targetPath
    fs.unlinkSync(temporaryPath)
    temporaryPath = ''
    fs.fsyncSync(parentFd)
    publishedPath = ''
  } finally {
    if (fileFd >= 0) fs.closeSync(fileFd)
    if (temporaryPath) {
      try { fs.unlinkSync(temporaryPath) } catch { /* best-effort cleanup of incomplete staging data */ }
    }
    if (publishedPath) {
      try { fs.unlinkSync(publishedPath) } catch { /* best-effort cleanup of an unpublished staging target */ }
    }
    if (parentFd >= 0 && parentFd !== homeFd) fs.closeSync(parentFd)
    if (homeFd >= 0) fs.closeSync(homeFd)
  }
}


/** Install one already-validated staged file into an isolated workspace without following parents. */
export async function runGuestWorkspaceInstall(
  fs: GuestFs,
  crypto: GuestCrypto,
  args: readonly string[],
): Promise<void> {
  const [homePath, stagePath, destination, sizeText, expectedSha256, modeText, operationText, baseSha256] = args
  const size = Number(sizeText)
  const mode = Number(modeText)
  const operation = operationText ?? 'replace'
  const validRelative = (value: string, max: number) => value.length > 0 && value.length <= max &&
    !value.startsWith('/') && !value.includes('\\') &&
    value.split('/').every((part) => part && part !== '.' && part !== '..' &&
      part.length <= 255 && !/[\u0000-\u001f\u007f]/.test(part))
  const validStage = (value: string) => validRelative(value, 512) &&
    value.split('/').every((part) => /^[A-Za-z0-9_-]{1,128}$/.test(part))
  if (!homePath || !validStage(stagePath ?? '') || !validRelative(destination ?? '', 1_024) ||
      !Number.isSafeInteger(size) || size < 0 || !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '') ||
      !Number.isSafeInteger(mode) || mode < 0 || mode > 0o777 ||
      !['create', 'modify', 'replace'].includes(operation) ||
      (operation === 'modify' && !/^[a-f0-9]{64}$/.test(baseSha256 ?? ''))) throw new TypeError('invalid staged install request')
  const noFollow = fs.constants.O_NOFOLLOW
  const directory = fs.constants.O_DIRECTORY
  if (noFollow === undefined || directory === undefined) throw new Error('no-follow directory opens are unavailable')
  const dirFlags = fs.constants.O_RDONLY | directory | noFollow
  let homeFd = -1, stageParentFd = -1, workspaceFd = -1, destinationParentFd = -1, fileFd = -1
  try {
    homeFd = fs.openSync(homePath, dirFlags)
    stageParentFd = fs.openSync('/proc/self/fd/' + homeFd + '/.harness-transfer', dirFlags)
    for (const part of stagePath!.split('/').slice(0, -1)) {
      const next = fs.openSync('/proc/self/fd/' + stageParentFd + '/' + part, dirFlags)
      if (stageParentFd !== -1) fs.closeSync(stageParentFd)
      stageParentFd = next
    }
    const stagedName = stagePath!.split('/').at(-1)!
    fileFd = fs.openSync('/proc/self/fd/' + stageParentFd + '/' + stagedName, fs.constants.O_RDONLY | noFollow)
    const before = fs.fstatSync(fileFd)
    if (!before.isFile() || before.nlink !== 1 || before.size !== size) throw new TypeError('staged file metadata mismatch')
    const hash = crypto.createHash('sha256'), buffer = Buffer.alloc(64 * 1024)
    let total = 0
    while (true) {
      const count = fs.readSync(fileFd, buffer, 0, buffer.length, null)
      if (!count) break
      total += count
      if (total > size) throw new RangeError('staged file exceeds declared size')
      hash.update(buffer.subarray(0, count))
    }
    if (total !== size || hash.digest('hex') !== expectedSha256) throw new TypeError('staged file digest mismatch')
    fs.fchmodSync(fileFd, mode)
    fs.fsyncSync(fileFd)
    fs.closeSync(fileFd); fileFd = -1
    workspaceFd = fs.openSync('/proc/self/fd/' + homeFd + '/workspace', dirFlags)
    destinationParentFd = workspaceFd
    for (const part of destination!.split('/').slice(0, -1)) {
      const path = '/proc/self/fd/' + destinationParentFd + '/' + part
      let next: number
      try { next = fs.openSync(path, dirFlags) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        fs.mkdirSync(path, { mode: 0o755 })
        next = fs.openSync(path, dirFlags)
      }
      if (destinationParentFd !== workspaceFd) fs.closeSync(destinationParentFd)
      destinationParentFd = next
    }
    const destinationName = destination!.split('/').at(-1)!
    const destinationPath = '/proc/self/fd/' + destinationParentFd + '/' + destinationName
    let existing: ReturnType<GuestFs['lstatSync']> | undefined
    try {
      existing = fs.lstatSync(destinationPath)
      if (!existing.isFile() || existing.nlink !== 1 || (existing.mode & 0o7000) !== 0) {
        throw new TypeError('destination is not a regular transferable file')
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (operation === 'create' && existing) throw new TypeError('create target already exists')
    if (operation === 'modify' && !existing) throw new TypeError('modify target is missing')
    if (operation === 'modify') {
      const currentFd = fs.openSync(destinationPath, fs.constants.O_RDONLY | noFollow | (fs.constants.O_NONBLOCK ?? 0))
      try {
        const current = fs.fstatSync(currentFd)
        if (current.dev !== existing!.dev || current.ino !== existing!.ino || current.nlink !== 1) {
          throw new TypeError('modify target changed during validation')
        }
        const currentHash = crypto.createHash('sha256'), currentBuffer = Buffer.alloc(64 * 1024)
        let currentSize = 0
        while (true) {
          const count = fs.readSync(currentFd, currentBuffer, 0, currentBuffer.length, null)
          if (!count) break
          currentSize += count
          currentHash.update(currentBuffer.subarray(0, count))
        }
        if (currentSize !== existing!.size || currentHash.digest('hex') !== baseSha256) {
          throw new TypeError('modify base digest conflict')
        }
      } finally { fs.closeSync(currentFd) }
    }
    const stagedPath = '/proc/self/fd/' + stageParentFd + '/' + stagedName
    if (operation === 'create') {
      // link() provides an atomic no-overwrite publish for newly-created paths.
      fs.linkSync(stagedPath, destinationPath)
      fs.unlinkSync(stagedPath)
    } else {
      fs.renameSync(stagedPath, destinationPath)
    }
    const installedFd = fs.openSync(destinationPath, fs.constants.O_RDONLY | noFollow)
    try {
      const installed = fs.fstatSync(installedFd)
      if (!installed.isFile() || installed.nlink !== 1 || installed.size !== size || (installed.mode & 0o777) !== mode) {
        throw new TypeError('installed file metadata mismatch')
      }
    } finally { fs.closeSync(installedFd) }
    fs.fsyncSync(destinationParentFd)
    fs.fsyncSync(stageParentFd)
  } finally {
    if (fileFd >= 0) fs.closeSync(fileFd)
    if (destinationParentFd >= 0 && destinationParentFd !== workspaceFd) fs.closeSync(destinationParentFd)
    if (workspaceFd >= 0) fs.closeSync(workspaceFd)
    if (stageParentFd >= 0) fs.closeSync(stageParentFd)
    if (homeFd >= 0) fs.closeSync(homeFd)
  }
}


/** Delete a file only when its current no-follow identity and digest match the supplied base. */
export async function runGuestWorkspaceDelete(
  fs: GuestFs,
  crypto: GuestCrypto,
  args: readonly string[],
): Promise<void> {
  const [homePath, destination, expectedSha256] = args
  if (!homePath || !destination || destination.length > 1_024 || destination.startsWith('/') ||
      destination.includes('\\') || !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '') ||
      destination.split('/').some((part) => !part || part === '.' || part === '..' || /[\u0000-\u001f\u007f]/.test(part))) {
    throw new TypeError('invalid delete request')
  }
  const noFollow = fs.constants.O_NOFOLLOW
  const directory = fs.constants.O_DIRECTORY
  if (noFollow === undefined || directory === undefined) throw new Error('no-follow directory opens are unavailable')
  const dirFlags = fs.constants.O_RDONLY | directory | noFollow
  let homeFd = -1, workspaceFd = -1, parentFd = -1, fileFd = -1
  try {
    homeFd = fs.openSync(homePath, dirFlags)
    workspaceFd = fs.openSync('/proc/self/fd/' + homeFd + '/workspace', dirFlags)
    parentFd = workspaceFd
    for (const part of destination.split('/').slice(0, -1)) {
      const next = fs.openSync('/proc/self/fd/' + parentFd + '/' + part, dirFlags)
      if (parentFd !== workspaceFd) fs.closeSync(parentFd)
      parentFd = next
    }
    const name = destination.split('/').at(-1)!
    const path = '/proc/self/fd/' + parentFd + '/' + name
    fileFd = fs.openSync(path, fs.constants.O_RDONLY | noFollow | (fs.constants.O_NONBLOCK ?? 0))
    const before = fs.fstatSync(fileFd)
    if (!before.isFile() || before.nlink !== 1 || (before.mode & 0o7000) !== 0) {
      throw new TypeError('delete target is not a regular transferable file')
    }
    const digest = crypto.createHash('sha256'), buffer = Buffer.alloc(64 * 1024)
    let total = 0
    while (true) {
      const count = fs.readSync(fileFd, buffer, 0, buffer.length, null)
      if (!count) break
      total += count
      digest.update(buffer.subarray(0, count))
    }
    if (total !== before.size || digest.digest('hex') !== expectedSha256) {
      throw new TypeError('delete base digest conflict')
    }
    const current = fs.lstatSync(path)
    if (!current.isFile() || current.dev !== before.dev || current.ino !== before.ino || current.nlink !== 1) {
      throw new TypeError('delete target changed during validation')
    }
    fs.closeSync(fileFd); fileFd = -1
    fs.unlinkSync(path)
    fs.fsyncSync(parentFd)
  } finally {
    if (fileFd >= 0) fs.closeSync(fileFd)
    if (parentFd >= 0 && parentFd !== workspaceFd) fs.closeSync(parentFd)
    if (workspaceFd >= 0) fs.closeSync(workspaceFd)
    if (homeFd >= 0) fs.closeSync(homeFd)
  }
}

/** Remove the private staging directory only when every staged file was consumed. */
export async function runGuestWorkspaceCleanupStaging(
  fs: GuestFs,
  args: readonly string[],
): Promise<void> {
  const [homePath] = args
  if (!homePath || homePath.length > 1_024) throw new TypeError('invalid staging cleanup home')
  const noFollow = fs.constants.O_NOFOLLOW
  const directory = fs.constants.O_DIRECTORY
  if (noFollow === undefined || directory === undefined) throw new Error('no-follow directory opens are unavailable')
  const flags = fs.constants.O_RDONLY | directory | noFollow
  let homeFd = -1
  let stagingFd = -1
  try {
    homeFd = fs.openSync(homePath, flags)
    if (!fs.fstatSync(homeFd).isDirectory()) throw new TypeError('staging cleanup home is not a directory')
    const stagingPath = '/proc/self/fd/' + homeFd + '/.harness-transfer'
    try {
      stagingFd = fs.openSync(stagingPath, flags)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    const opened = fs.fstatSync(stagingFd)
    const current = fs.lstatSync(stagingPath)
    if (!opened.isDirectory() || (opened.mode & 0o077) !== 0 ||
        !current.isDirectory() || current.isSymbolicLink() ||
        current.dev !== opened.dev || current.ino !== opened.ino) {
      throw new TypeError('staging directory identity or permissions changed')
    }
    fs.closeSync(stagingFd)
    stagingFd = -1
    // rmdir is intentionally non-recursive: any leftover staged file fails the operation.
    fs.rmdirSync(stagingPath)
    try {
      fs.lstatSync(stagingPath)
      throw new TypeError('staging directory still exists after cleanup')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  } finally {
    if (stagingFd >= 0) fs.closeSync(stagingFd)
    if (homeFd >= 0) fs.closeSync(homeFd)
  }
}

export const WORKSPACE_READ_SCRIPT =
  `(${runGuestWorkspaceRead.toString()})(require('node:fs'), require('node:crypto'), process.stdout, process.argv.slice(1)).catch(() => { process.stderr.write('workspace-read-failed\\n'); process.exitCode = 1 })`

export const WORKSPACE_HASH_SCRIPT =
  `(${runGuestWorkspaceRead.toString()})(require('node:fs'), require('node:crypto'), new (require('node:stream').Writable)({ write(_chunk, _encoding, callback) { callback() } }), process.argv.slice(1)).then((sha256) => process.stdout.write(sha256 + '\n')).catch(() => { process.stderr.write('workspace-hash-failed\\n'); process.exitCode = 1 })`

export const WORKSPACE_WRITE_SCRIPT =
  `(${runGuestWorkspaceWrite.toString()})(require('node:fs'), require('node:crypto'), process.stdin, process.argv.slice(1)).catch(() => { process.stderr.write('workspace-write-failed\\n'); process.exitCode = 1 })`

export const WORKSPACE_INSTALL_SCRIPT =
  `(${runGuestWorkspaceInstall.toString()})(require('node:fs'), require('node:crypto'), process.argv.slice(1)).catch(() => { process.stderr.write('workspace-install-failed\\n'); process.exitCode = 1 })`

export const WORKSPACE_DELETE_SCRIPT =
  `(${runGuestWorkspaceDelete.toString()})(require('node:fs'), require('node:crypto'), process.argv.slice(1)).catch(() => { process.stderr.write('workspace-delete-failed\\n'); process.exitCode = 1 })`

export const WORKSPACE_CLEANUP_STAGING_SCRIPT =
  `(${runGuestWorkspaceCleanupStaging.toString()})(require('node:fs'), process.argv.slice(1)).catch(() => { process.stderr.write('workspace-staging-cleanup-failed\\n'); process.exitCode = 1 })`
