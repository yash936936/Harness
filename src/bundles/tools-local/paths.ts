import { lstatSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep, basename } from 'node:path'
import { isSecretPath } from '../../architecture/secret-paths.js'

/** True if `target` is `root` or lies under it. Both must already be real, absolute paths. */
export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  if (rel === '') return true
  if (isAbsolute(rel)) return false // a different drive on Windows
  return rel !== '..' && !rel.startsWith('..' + sep)
}

export class PathRefused extends Error {
  override name = 'PathRefused'
}

const WINDOWS_FORBIDDEN_SEGMENT = /[<>:"|?*\u0000-\u001f\u007f]/
const WINDOWS_RESERVED_SEGMENT = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

function assertSafeWindowsPath(p: string): void {
  if (process.platform !== 'win32') return
  const normalized = p.replace(/\\/g, '/')
  const withoutDrivePrefix = /^[a-z]:\//i.test(normalized) ? normalized.slice(3) : normalized
  const segments = withoutDrivePrefix.split('/').filter(Boolean)
  if (segments.some((segment) =>
    WINDOWS_FORBIDDEN_SEGMENT.test(segment)
    || (segment !== '.' && segment !== '..' && segment.endsWith('.'))
    || segment.endsWith(' ')
    || WINDOWS_RESERVED_SEGMENT.test(segment)
  )) {
    throw new PathRefused('path contains a Windows-invalid, device, or alternate data stream segment')
  }
}

/**
 * Resolve a model-supplied path to a REAL absolute path inside `realRoot`, following symlinks.
 * The policy gate judges paths textually; this is the check that a symlink inside the project
 * cannot lead a write outside it. A path that does not exist yet is resolved through its nearest
 * existing ancestor, so `link-to-outside/new.txt` is refused too.
 */
export function confine(realRoot: string, p: string): string {
  if (typeof p !== 'string' || p.length === 0) throw new PathRefused('path is empty')
  if (p.includes('\0')) throw new PathRefused('path contains a NUL byte')
  assertSafeWindowsPath(p)
  const abs = resolve(realRoot, p)
  let existing = abs
  const tail: string[] = []
  while (true) {
    try {
      // lstat sees dangling symlinks; existsSync would treat them as absent and let
      // recursive mkdir follow the link before the later confinement check.
      lstatSync(existing)
      break
    } catch (e: any) {
      if (e?.code !== 'ENOENT') throw new PathRefused(`cannot inspect path "${p}": ${e?.message ?? e}`)
      const up = dirname(existing)
      if (up === existing) break
      tail.unshift(basename(existing))
      existing = up
    }
  }
  let real: string
  try {
    real = realpathSync(existing)
  } catch (e: any) {
    throw new PathRefused(`cannot resolve path "${p}": ${e?.message ?? e}`)
  }
  const full = tail.length ? join(real, ...tail) : real
  if (!isInside(realRoot, full)) throw new PathRefused(`path "${p}" is outside the project`)
  return full
}

/** Segments of `abs` relative to the root, lowercased, with forward slashes. */
export function relNorm(realRoot: string, abs: string): string {
  return relative(realRoot, abs).replace(/\\/g, '/').toLowerCase()
}

/* Harness control-plane state is never exposed to model-facing file tools. */
export function isHarnessInternal(rel: string): boolean {
  const normalized = rel.toLowerCase()
  return normalized === '.harness' || normalized.startsWith('.harness/') || normalized.includes('/.harness/') || normalized.endsWith('/.harness')
}

/** `.git` internals: never written through these tools, approval or not. */
export function isGitInternal(rel: string): boolean {
  return rel === '.git' || rel.startsWith('.git/') || rel.includes('/.git/') || rel.endsWith('/.git')
}

export { isSecretPath }

/** Identity of a directory at one moment: its real path plus device and inode. */
export interface DirIdentity {
  real: string
  dev: number | bigint
  ino: number | bigint
}

export function dirIdentity(dir: string): DirIdentity {
  const real = realpathSync(dir)
  const st = statSync(real)
  return { real, dev: st.dev, ino: st.ino }
}

/**
 * BUG-05: `confine()` validates a path at one instant; a concurrent process can swap a directory for a
 * symlink before the write lands. Capture `dirIdentity` right after validating, then call this just
 * before the file operation: it refuses if the directory is no longer the same directory, or is no
 * longer inside the root. This narrows the window to the few instructions between this check and the
 * syscall; closing it completely needs openat/O_NOFOLLOW on a directory handle, which Node does not expose.
 */
export function assertSameDir(realRoot: string, dir: string, id: DirIdentity): void {
  let now: DirIdentity
  try {
    now = dirIdentity(dir)
  } catch {
    throw new PathRefused('the target directory changed while the operation was running; refusing')
  }
  if (now.real !== id.real || (process.platform !== 'win32' && (now.dev !== id.dev || now.ino !== id.ino)) || !isInside(realRoot, now.real)) {
    throw new PathRefused('the target directory changed while the operation was running; refusing')
  }
}
