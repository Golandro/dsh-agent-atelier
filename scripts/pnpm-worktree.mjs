#!/usr/bin/env node
/**
 * Worktree-aware pnpm store control for this repository.
 *
 * Store policy (方案 A):
 *   canonical store: <main worktree>/.pnpm/store  -> resolved by pnpm as .../v11
 *   fallback store:  <current worktree>/.pnpm/store (inside the session workspace)
 *
 * The canonical store is used only after a real write + hardlink probe succeeds
 * from the target worktree. Otherwise the script falls back to the worktree's
 * own store, never to the global ~ store. Every mutation backs up node_modules
 * and rolls back on failure. The script uses Node builtins only so it can run
 * before node_modules is installed.
 *
 * Host extension point: grant write access to <main>/.pnpm for linked-worktree
 * sessions (DSH profile additionalWritableRoots or a Host plugin calling
 * ctx.sandboxPolicy.registerWritableRoot). The script only probes and falls
 * back; it never grants itself permission.
 *
 * Usage:
 *   node scripts/pnpm-worktree.mjs status  [--root <wt>] [--all] [--json]
 *   node scripts/pnpm-worktree.mjs sync    [--root <wt>] [--dry-run] [--relink]
 *                                          [--offline] [--require-main-store]
 *                                          [--no-frozen-lockfile]
 *   node scripts/pnpm-worktree.mjs migrate [--dry-run|--apply]
 *                                          [--adopt-store <legacy-root>]
 *                                          [--prune-legacy] [--install-missing]
 *                                          [--offline] [--no-frozen-lockfile]
 *   node scripts/pnpm-worktree.mjs run [--root <wt>] [--require-main-store] -- <pnpm args...>
 *
 * Environment: PNPM_WORKTREE_PNPM overrides the pnpm executable (tests).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const STORE_ENV = 'DSH_PNPM_STORE_DIR'
export const STORE_REL = join('.pnpm', 'store')
export const LEGACY_STORE_REL = '.pnpm-store'
const MODULES_YAML = '.modules.yaml'
const WORKTREE_LOCK_REL = join('.pnpm', 'worktree.lock')

class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message)
    this.name = 'CliError'
    this.exitCode = exitCode
  }
}

class InstallFailure extends Error {
  constructor(message, stdout, stderr) {
    super(message)
    this.name = 'InstallFailure'
    this.stdout = stdout
    this.stderr = stderr
  }
}

function sanitizedGitEnv() {
  const env = { ...process.env }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  return env
}

function gitText(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: sanitizedGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function safeLstat(path) {
  try {
    return lstatSync(path)
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined
    throw error
  }
}

function physical(path) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

function normalizeKey(path) {
  const abs = resolve(path)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function samePath(a, b) {
  return normalizeKey(a) === normalizeKey(b)
}

function isUnder(root, path) {
  const rel = relative(resolve(root), resolve(path))
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

function probeFailureReason(error) {
  const code = error && error.code
  if (code === 'EXDEV') return 'cross-device'
  if (code === 'EPERM' || code === 'EACCES' || code === 'EROFS') return 'unwritable'
  if (code === 'ENOENT') return 'missing'
  if (code === 'ENOTDIR') return 'not-directory'
  if (code === 'EEXIST') return 'exists'
  return code || (error && error.message) || String(error)
}

export function gitToplevel(cwd) {
  try {
    const out = gitText(cwd, ['rev-parse', '--show-toplevel'])
    const line = out.split(/\r?\n/)[0]
    return line ? physical(line) : undefined
  } catch {
    return undefined
  }
}

export function listWorktrees(cwd) {
  const out = gitText(cwd, ['worktree', 'list', '--porcelain'])
  const records = []
  let current
  const finish = () => {
    if (current && current.path) records.push(current)
    current = undefined
  }
  for (const line of out.split(/\r?\n/)) {
    if (line === '') {
      finish()
      continue
    }
    if (line.startsWith('worktree ')) {
      finish()
      current = { path: line.slice('worktree '.length).trim(), bare: false }
    } else if (current && line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length).trim()
    } else if (current && line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).trim()
    } else if (current && line === 'bare') {
      current.bare = true
    } else if (current && line === 'detached') {
      current.detached = true
    }
  }
  finish()
  return records.map((record) => ({
    ...record,
    path: physical(record.path),
    exists: existsSync(record.path),
  }))
}

export function resolveMainRoot(cwd) {
  let records = []
  try {
    records = listWorktrees(cwd)
  } catch {
    records = []
  }
  const first = records[0]
  if (first && !first.bare && first.exists) return first.path
  const nonBare = records.find((record) => !record.bare && record.exists)
  if (nonBare) return nonBare.path
  const common = gitText(cwd, ['rev-parse', '--git-common-dir'])
  return physical(resolve(cwd, common))
}

function resolveTargetRoot(rootArg) {
  const base = rootArg === undefined ? process.cwd() : resolve(rootArg)
  let st
  try {
    st = statSync(base)
  } catch {
    throw new CliError('path does not exist: ' + base)
  }
  if (!st.isDirectory()) throw new CliError('path is not a directory: ' + base)
  const top = gitToplevel(base)
  if (!top) throw new CliError('not inside a git worktree: ' + base)
  return top
}

function pnpmBinary() {
  return process.env.PNPM_WORKTREE_PNPM || 'pnpm'
}

function pnpmEnv(storeRoot) {
  const env = { ...process.env }
  delete env.pnpm_config_store_dir
  delete env.npm_config_store_dir
  delete env[STORE_ENV]
  if (storeRoot !== undefined) {
    env[STORE_ENV] = storeRoot
    env.pnpm_config_store_dir = storeRoot
  }
  return env
}

function spawnPnpm(args, options = {}) {
  const { cwd, storeRoot, inherit = false } = options
  const result = spawnSync(pnpmBinary(), args, {
    cwd,
    env: pnpmEnv(storeRoot),
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) {
    return { status: null, signal: null, stdout: '', stderr: String(result.error.message || result.error), error: result.error }
  }
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  }
}

export function resolveStorePath(storeRoot, cwd) {
  const root = resolve(storeRoot)
  const result = spawnPnpm(['store', 'path', '--store-dir', root], { cwd, storeRoot: root })
  if (result.error) return { error: 'pnpm not runnable: ' + result.stderr }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || ('pnpm store path exited ' + result.status)).trim()
    return { error: detail }
  }
  const printed = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop()
  if (!printed) return { error: 'pnpm store path printed nothing' }
  const resolvedPath = resolve(printed)
  if (!isUnder(root, resolvedPath)) {
    return { error: 'pnpm resolved store ' + resolvedPath + ' outside requested root ' + root }
  }
  return { resolved: resolvedPath }
}

/**
 * Probe whether `storeRoot` can be written and hardlinked to from `workspaceRoot`.
 * Creates the store root if needed, performs one temporary hardlink, then removes
 * every probe artifact. Never writes into files/ or index.db.
 */
export function probeStore(storeRoot, workspaceRoot) {
  const root = resolve(storeRoot)
  const workspace = resolve(workspaceRoot)
  let createdRoot = false
  const cleanup = []
  try {
    let st = safeLstat(root)
    if (st === undefined) {
      mkdirSync(root, { recursive: true })
      createdRoot = true
      st = lstatSync(root)
    }
    if (st.isSymbolicLink()) return { ok: false, reason: 'symlink' }
    if (!st.isDirectory()) return { ok: false, reason: 'not-directory' }
    if (realpathSync(root) !== root) return { ok: false, reason: 'symlink-path' }
    const control = join(workspace, '.pnpm')
    if (safeLstat(control) === undefined) mkdirSync(control, { recursive: true })
    const controlStat = lstatSync(control)
    if (controlStat.isSymbolicLink()) return { ok: false, reason: 'workspace-pnpm-symlink' }
    if (!controlStat.isDirectory()) return { ok: false, reason: 'workspace-pnpm-not-directory' }
    if (realpathSync(control) !== control) return { ok: false, reason: 'workspace-pnpm-symlink-path' }
    const name = 'probe-' + process.pid + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
    const source = join(control, name)
    const target = join(root, name)
    cleanup.push(target, source)
    writeFileSync(source, 'probe\n', { flag: 'wx' })
    linkSync(source, target)
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: probeFailureReason(error) }
  } finally {
    for (const path of cleanup) {
      try {
        unlinkSync(path)
      } catch {}
    }
    if (createdRoot) {
      try {
        rmdirSync(root)
      } catch {}
    }
  }
}

export function parseStoreDir(text) {
  const match = /(?:"storeDir"|storeDir)\s*:\s*(?:"((?:\\.|[^"\\])*)"|'((?:''|[^'])*)'|([^,\s}]+))/.exec(text)
  if (!match) return undefined
  if (match[1] !== undefined) {
    try {
      return JSON.parse('"' + match[1] + '"')
    } catch {
      return match[1]
    }
  }
  if (match[2] !== undefined) return match[2].replace(/''/g, "'")
  return match[3] || undefined
}

export function inspectNodeModules(root) {
  const nm = join(root, 'node_modules')
  const st = safeLstat(nm)
  if (st === undefined) return { path: nm, kind: 'missing' }
  if (st.isSymbolicLink()) {
    let target
    try {
      target = readlinkSync(nm)
    } catch {}
    return { path: nm, kind: 'symlink', target }
  }
  if (!st.isDirectory()) return { path: nm, kind: 'other' }
  let storeDir
  try {
    storeDir = parseStoreDir(readFileSync(join(nm, MODULES_YAML), 'utf8'))
  } catch {}
  if (storeDir === undefined) return { path: nm, kind: 'unmanaged' }
  return { path: nm, kind: 'managed', storeDir }
}

function deriveLocalResolved(localRoot, canonicalRoot, canonicalResolved) {
  if (!canonicalResolved) return undefined
  if (samePath(localRoot, canonicalRoot)) return canonicalResolved
  const rel = relative(resolve(canonicalRoot), resolve(canonicalResolved))
  if (rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)) {
    return resolve(join(localRoot, rel))
  }
  return undefined
}

/** Pure judgment over a collected store state; self-test drives this with synthetic inputs. */
export function judgeInspection(state) {
  const violations = []
  const warnings = []
  const canonicalKey = state.canonical.resolved ? normalizeKey(state.canonical.resolved) : undefined
  for (const worktree of state.worktrees) {
    const nm = worktree.nodeModules
    if (nm.kind === 'symlink') {
      const target = nm.target ? ' -> ' + nm.target : ''
      violations.push({ code: 'linked-node-modules', worktree: worktree.path, message: 'node_modules is a symlink' + target + '; each worktree needs its own node_modules' })
    } else if (nm.kind === 'managed') {
      const ownLocalKey = worktree.local.resolved ? normalizeKey(worktree.local.resolved) : undefined
      const canonicalMatch = canonicalKey !== undefined && normalizeKey(nm.storeDir) === canonicalKey
      const ownLocalMatch = ownLocalKey !== undefined && normalizeKey(nm.storeDir) === ownLocalKey
      if (!canonicalMatch && !ownLocalMatch) {
        const owner = state.worktrees.find((other) => !samePath(other.path, worktree.path) && other.local.resolved && normalizeKey(other.local.resolved) === normalizeKey(nm.storeDir))
        if (owner) {
          violations.push({ code: 'cross-worktree-store', worktree: worktree.path, message: 'storeDir ' + nm.storeDir + ' belongs to worktree ' + owner.path })
        } else {
          violations.push({ code: 'foreign-store', worktree: worktree.path, message: 'storeDir ' + nm.storeDir + ' is outside the allowed stores (' + state.canonical.root + ' or this worktree\'s own ' + worktree.local.root + ')' })
        }
      } else if (samePath(worktree.path, state.currentRoot) && ownLocalMatch && !canonicalMatch && state.canonical.probe.ok) {
        violations.push({ code: 'fallback-despite-main-store', worktree: worktree.path, message: 'node_modules uses fallback store ' + nm.storeDir + ' while the main store is writable; run sync --relink' })
      }
      if (canonicalMatch && state.canonical.exists === false) {
        warnings.push({ code: 'canonical-store-missing', worktree: worktree.path, message: 'canonical store directory is missing: ' + state.canonical.root })
      }
    }
    if (worktree.legacyStoreExists) {
      warnings.push({ code: 'legacy-store-present', worktree: worktree.path, message: 'legacy store present: ' + join(worktree.path, LEGACY_STORE_REL) })
    }
    if (!worktree.isMain && worktree.localStoreExists) {
      warnings.push({ code: 'local-store-present', worktree: worktree.path, message: 'local fallback store present: ' + worktree.local.root })
    }
  }
  if (!state.canonical.probe.ok) {
    warnings.push({ code: 'main-store-not-writable', worktree: state.currentRoot, message: 'main store unavailable in this session (' + state.canonical.probe.reason + '); local fallback applies' })
  }
  return { violations, warnings }
}

export function inspectWorkspace({ cwd = process.cwd(), root } = {}) {
  const currentRoot = root !== undefined ? resolveTargetRoot(root) : gitToplevel(cwd)
  if (!currentRoot) throw new CliError('not inside a git worktree: ' + cwd)
  if (!gitToplevel(currentRoot)) throw new CliError('not inside a git worktree: ' + currentRoot)
  const mainRoot = resolveMainRoot(currentRoot)
  const records = listWorktrees(currentRoot).filter((record) => record.exists && !record.bare)
  if (!records.some((record) => samePath(record.path, mainRoot))) {
    const st = safeLstat(mainRoot)
    if (st && st.isDirectory()) records.unshift({ path: mainRoot, exists: true, bare: false, detached: false })
  }
  const canonicalRoot = resolve(join(mainRoot, STORE_REL))
  const localRoot = resolve(join(currentRoot, STORE_REL))
  const canonicalProbe = probeStore(canonicalRoot, currentRoot)
  const localProbe = samePath(localRoot, canonicalRoot) ? canonicalProbe : probeStore(localRoot, currentRoot)
  const canonicalExists = safeLstat(canonicalRoot) !== undefined
  const resolved = resolveStorePath(canonicalRoot, currentRoot)
  if (resolved.error) throw new CliError('cannot resolve pnpm store path for ' + canonicalRoot + ': ' + resolved.error)
  const canonicalResolved = resolved.resolved
  const worktrees = records.map((record) => {
    const isMain = samePath(record.path, mainRoot)
    const recordLocalRoot = resolve(join(record.path, STORE_REL))
    let recordLocalResolved = deriveLocalResolved(recordLocalRoot, canonicalRoot, canonicalResolved)
    if (recordLocalResolved === undefined) {
      const localResolved = resolveStorePath(recordLocalRoot, record.path)
      recordLocalResolved = localResolved.resolved
    }
    return {
      path: record.path,
      isMain,
      branch: record.branch,
      local: { root: recordLocalRoot, resolved: recordLocalResolved },
      localStoreExists: safeLstat(recordLocalRoot) !== undefined,
      legacyStoreExists: safeLstat(join(record.path, LEGACY_STORE_REL)) !== undefined,
      nodeModules: inspectNodeModules(record.path),
    }
  })
  const currentWorktree = worktrees.find((worktree) => samePath(worktree.path, currentRoot))
  if (!currentWorktree) throw new CliError('current worktree is not registered: ' + currentRoot)
  let currentLocalResolved = deriveLocalResolved(localRoot, canonicalRoot, canonicalResolved)
  if (currentLocalResolved === undefined) currentLocalResolved = currentWorktree.local.resolved
  const state = {
    currentRoot,
    mainRoot,
    canonical: { root: canonicalRoot, resolved: canonicalResolved, exists: canonicalExists, probe: canonicalProbe },
    currentLocal: { root: localRoot, resolved: currentLocalResolved, probe: localProbe },
    worktrees,
  }
  const judged = judgeInspection(state)
  state.violations = judged.violations
  state.warnings = judged.warnings
  return state
}

function buildStoreContext(targetRoot) {
  const mainRoot = resolveMainRoot(targetRoot)
  const canonicalRoot = resolve(join(mainRoot, STORE_REL))
  const localRoot = resolve(join(targetRoot, STORE_REL))
  const canonicalProbe = probeStore(canonicalRoot, targetRoot)
  const localProbe = samePath(localRoot, canonicalRoot) ? canonicalProbe : probeStore(localRoot, targetRoot)
  const canonicalResolvedResult = resolveStorePath(canonicalRoot, targetRoot)
  if (canonicalResolvedResult.error) throw new CliError('cannot resolve pnpm store path for ' + canonicalRoot + ': ' + canonicalResolvedResult.error)
  const canonicalResolved = canonicalResolvedResult.resolved
  let localResolved = deriveLocalResolved(localRoot, canonicalRoot, canonicalResolved)
  if (localResolved === undefined) {
    const localResult = resolveStorePath(localRoot, targetRoot)
    if (localResult.error) throw new CliError('cannot resolve local pnpm store path for ' + localRoot + ': ' + localResult.error)
    localResolved = localResult.resolved
  }
  return { targetRoot, mainRoot, canonicalRoot, canonicalResolved, localRoot, localResolved, canonicalProbe, localProbe }
}

function chooseStore(ctx, { requireMainStore = false } = {}) {
  if (ctx.canonicalProbe.ok) {
    return { kind: 'main', root: ctx.canonicalRoot, resolved: ctx.canonicalResolved }
  }
  if (requireMainStore) {
    throw new CliError('main store is not usable in this session (' + ctx.canonicalProbe.reason + '); grant write access to ' + join(ctx.mainRoot, '.pnpm') + ' through DSH additionalWritableRoots or a Host plugin using registerWritableRoot, or run from the main workspace', 1)
  }
  if (ctx.localProbe.ok) {
    return { kind: 'local', root: ctx.localRoot, resolved: ctx.localResolved, fallbackReason: ctx.canonicalProbe.reason }
  }
  throw new CliError('no writable pnpm store: main store unavailable (' + ctx.canonicalProbe.reason + '), local store unavailable (' + ctx.localProbe.reason + ')', 1)
}

function withLock(lockPath, body) {
  ensureControlDir(dirname(lockPath))
  try {
    mkdirSync(lockPath)
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw new CliError('another pnpm-worktree run holds the lock ' + lockPath + '; remove it if no process is running', 1)
    }
    throw error
  }
  try {
    try {
      writeFileSync(join(lockPath, 'owner'), String(process.pid) + '\n')
    } catch {}
    return body()
  } finally {
    rmSync(lockPath, { recursive: true, force: true })
  }
}

function rollbackNodeModules(targetRoot, backupPath, symlinkTarget, backupParent, attemptedInstall, unlinkedLink) {
  const nm = join(targetRoot, 'node_modules')
  const leftover = safeLstat(nm)
  if (leftover) {
    if (leftover.isSymbolicLink()) unlinkSync(nm)
    else rmSync(nm, { recursive: true, force: true })
  }
  if (backupPath && safeLstat(backupPath)) {
    renameSync(backupPath, nm)
  } else if (symlinkTarget !== undefined) {
    symlinkSync(symlinkTarget, nm, 'dir')
  }
  if (backupParent) {
    try {
      rmdirSync(backupParent)
    } catch {}
  }
}

/** Create the ignored control directory; a nested .gitignore keeps old-branch worktrees clean. */
function ensureControlDir(controlDir) {
  mkdirSync(controlDir, { recursive: true })
  const ignorePath = join(controlDir, '.gitignore')
  if (!existsSync(ignorePath)) {
    try {
      writeFileSync(ignorePath, '*\n')
    } catch {}
  }
}

function installWithStore({ targetRoot, store, state, offline, frozenLockfile }) {
  const nm = join(targetRoot, 'node_modules')
  const lockPath = join(targetRoot, WORKTREE_LOCK_REL)
  return withLock(lockPath, () => {
    let backupPath
    let backupParent
    let symlinkTarget
    let unlinkedLink = false
    let moved = false
    let attemptedInstall = false
    try {
      if (state.kind === 'symlink') {
        symlinkTarget = state.target
        unlinkSync(nm)
        unlinkedLink = true
      } else if (state.kind !== 'missing') {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid
        backupParent = join(targetRoot, '.pnpm', 'backup', stamp)
        mkdirSync(backupParent, { recursive: true })
        backupPath = join(backupParent, 'node_modules')
        if (safeLstat(nm)) {
          renameSync(nm, backupPath)
          moved = true
        }
      }
      const args = ['install', '--store-dir', store.root]
      args.push(frozenLockfile ? '--frozen-lockfile' : '--no-frozen-lockfile')
      if (offline) args.push('--offline')
      attemptedInstall = true
      const result = spawnPnpm(args, { cwd: targetRoot, storeRoot: store.root })
      if (result.status !== 0) {
        const suffix = result.status === null ? '' : ' (exit ' + result.status + ')'
        throw new InstallFailure('pnpm install failed' + suffix, result.stdout, result.stderr)
      }
      const after = inspectNodeModules(targetRoot)
      if (after.kind !== 'managed' || !samePath(after.storeDir, store.resolved)) {
        throw new InstallFailure('installed node_modules does not record storeDir ' + store.resolved + ' (got ' + (after.storeDir || after.kind) + ')', '', '')
      }
      if (backupParent) {
        try {
          rmSync(backupParent, { recursive: true, force: true })
        } catch {}
      }
      return { ok: true, changed: true, store, previousStoreDir: state.storeDir, action: state.kind === 'missing' ? 'install' : 'relink' }
    } catch (error) {
      let rollbackError
      if (moved || unlinkedLink || attemptedInstall) {
        try {
          rollbackNodeModules(targetRoot, backupPath, symlinkTarget, backupParent, attemptedInstall, unlinkedLink)
        } catch (failure) {
          rollbackError = failure
        }
      }
      const details = []
      if (error instanceof InstallFailure) {
        if (error.stdout && error.stdout.trim()) details.push(error.stdout.trim())
        if (error.stderr && error.stderr.trim()) details.push(error.stderr.trim())
      }
      let message = error && error.message ? error.message : String(error)
      if (details.length > 0) message += '\n' + details.join('\n')
      if (rollbackError) {
        message += '\nROLLBACK FAILED for ' + targetRoot + ': ' + (rollbackError.message || String(rollbackError)) + (backupPath ? ' (backup kept at ' + backupPath + ')' : '')
      } else if (moved || unlinkedLink || attemptedInstall) {
        message += '\nrolled back node_modules in ' + targetRoot
      }
      throw new CliError(message, 1)
    }
  })
}

function syncWorktree({ rootArg, dryRun = false, relink = false, offline = false, requireMainStore = false, frozenLockfile = true, quiet = false }) {
  const targetRoot = resolveTargetRoot(rootArg)
  const ctx = buildStoreContext(targetRoot)
  const chosen = chooseStore(ctx, { requireMainStore })
  const state = inspectNodeModules(targetRoot)
  const allowed = state.kind === 'managed' && (samePath(state.storeDir, ctx.canonicalResolved) || samePath(state.storeDir, ctx.localResolved))
  const preferred = normalizeKey(chosen.resolved)
  const current = state.kind === 'managed' ? normalizeKey(state.storeDir) : undefined
  const needsWork = relink || !allowed || state.kind === 'missing' || state.kind === 'symlink' || (requireMainStore && current !== preferred)
  const storeNote = 'store ' + chosen.kind + ' -> ' + chosen.resolved + (chosen.fallbackReason ? ' (fallback: main store ' + chosen.fallbackReason + ')' : '')
  if (!needsWork) {
    if (!quiet) console.log('pnpm-worktree: ' + targetRoot + ': no-op (' + storeNote + '; node_modules uses ' + state.storeDir + ')')
    return { ok: true, changed: false, store: chosen, state }
  }
  const action = state.kind === 'missing' ? 'install' : 'relink'
  if (!quiet) console.log('pnpm-worktree: ' + targetRoot + ': ' + action + ' node_modules (' + storeNote + ')')
  if (dryRun) {
    if (!quiet) console.log('pnpm-worktree: [dry-run] would ' + action + ' node_modules at ' + targetRoot + ' using ' + chosen.resolved)
    return { ok: true, changed: false, dryRun: true, store: chosen, state }
  }
  const result = installWithStore({ targetRoot, store: chosen, state, offline, frozenLockfile })
  if (!quiet && result.ok) console.log('pnpm-worktree: ' + targetRoot + ': ' + result.action + ' complete (store ' + chosen.resolved + ')')
  return result
}

function inspectAdoptSource(pathValue, expectedVersion) {
  const abs = resolve(pathValue)
  const st = safeLstat(abs)
  if (!st) throw new CliError('adopt store does not exist: ' + abs)
  if (st.isSymbolicLink() || !st.isDirectory()) throw new CliError('adopt store must be a real directory: ' + abs)
  if (realpathSync(abs) !== abs) throw new CliError('adopt store path must be physical (no symlink components): ' + abs)
  if (existsSync(join(abs, 'files')) && existsSync(join(abs, 'index.db')) && /^v\d+$/.test(basename(abs))) {
    if (basename(abs) !== expectedVersion) throw new CliError('adopt store version ' + basename(abs) + ' does not match pnpm store version ' + expectedVersion)
    return { mode: 'version', sourceRoot: abs, versionDir: abs, versionName: basename(abs) }
  }
  const versions = readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^v\d+$/.test(entry.name))
    .map((entry) => entry.name)
  if (!versions.includes(expectedVersion)) {
    throw new CliError('adopt store ' + abs + ' has no ' + expectedVersion + ' directory (found: ' + (versions.join(', ') || 'none') + ')')
  }
  return { mode: 'root', sourceRoot: abs, versionName: expectedVersion }
}

function adoptStore(adopt, canonicalRoot, canonicalResolved) {
  const targetVersion = basename(canonicalResolved)
  const destRoot = resolve(canonicalRoot)
  const existing = safeLstat(destRoot)
  if (existing) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) throw new CliError('canonical store path is not a real directory: ' + destRoot)
    if (realpathSync(destRoot) !== destRoot) throw new CliError('canonical store path must be physical: ' + destRoot)
    if (readdirSync(destRoot).length > 0) throw new CliError('canonical store already exists and is not empty: ' + destRoot)
  }
  if (adopt.mode === 'root') {
    if (samePath(adopt.sourceRoot, destRoot)) return { moved: false, already: true, path: destRoot }
    if (existing) rmdirSync(destRoot)
    mkdirSync(dirname(destRoot), { recursive: true })
    renameSync(adopt.sourceRoot, destRoot)
    return { moved: true, from: adopt.sourceRoot, to: destRoot }
  }
  if (adopt.versionName !== targetVersion) throw new CliError('adopt store version ' + adopt.versionName + ' does not match expected ' + targetVersion)
  if (!existing) mkdirSync(destRoot, { recursive: true })
  const destVersion = join(destRoot, adopt.versionName)
  if (safeLstat(destVersion)) throw new CliError('canonical store version directory already exists: ' + destVersion)
  renameSync(adopt.versionDir, destVersion)
  return { moved: true, from: adopt.versionDir, to: destVersion }
}

function findLegacyCandidates(inspection) {
  const seen = new Set()
  const items = []
  const add = (path, kind, worktree) => {
    const abs = resolve(path)
    const key = normalizeKey(abs)
    if (seen.has(key)) return
    seen.add(key)
    if (safeLstat(abs) === undefined) return
    items.push({ path: abs, kind, worktree })
  }
  for (const worktree of inspection.worktrees) {
    if (worktree.legacyStoreExists) add(join(worktree.path, LEGACY_STORE_REL), 'legacy', worktree.path)
    if (!worktree.isMain && worktree.localStoreExists) add(worktree.local.root, 'local', worktree.path)
  }
  return items
}

function pruneLegacyStores(inspection, items) {
  const canonicalRoot = resolve(inspection.canonical.root)
  const recorded = inspection.worktrees
    .map((worktree) => worktree.nodeModules.kind === 'managed' ? worktree.nodeModules.storeDir : undefined)
    .filter(Boolean)
  const removed = []
  const skipped = []
  for (const item of items) {
    const abs = resolve(item.path)
    if (isUnder(canonicalRoot, abs) || samePath(canonicalRoot, abs)) {
      skipped.push({ path: abs, reason: 'inside canonical store' })
      continue
    }
    const referenced = recorded.some((storeDir) => isUnder(abs, storeDir) || samePath(abs, storeDir))
    if (referenced) {
      skipped.push({ path: abs, reason: 'still referenced by a node_modules/.modules.yaml' })
      continue
    }
    const st = safeLstat(abs)
    if (!st) continue
    if (st.isSymbolicLink()) unlinkSync(abs)
    else rmSync(abs, { recursive: true, force: true })
    removed.push(abs)
  }
  return { removed, skipped }
}

function printPlan(actions, adopt, legacyCandidates) {
  console.log('pnpm-worktree: migration plan')
  if (adopt) console.log('  adopt store: ' + adopt.display)
  for (const item of actions) {
    const nm = item.state
    const current = nm.kind === 'managed' ? nm.storeDir : nm.kind === 'symlink' ? ('symlink -> ' + (nm.target || '?')) : nm.kind
    console.log('  ' + item.action.padEnd(11) + ' ' + item.worktree.path + '  [' + current + ']')
  }
  for (const item of legacyCandidates) {
    console.log('  legacy      ' + item.path + '  (' + item.kind + ')')
  }
}

function commandStatus(flags) {
  const state = inspectWorkspace({ cwd: process.cwd(), root: flags.root })
  if (flags.json) {
    console.log(JSON.stringify({
      currentRoot: state.currentRoot,
      mainRoot: state.mainRoot,
      canonical: state.canonical,
      currentLocal: state.currentLocal,
      worktrees: state.worktrees,
      violations: state.violations,
      warnings: state.warnings,
    }, null, 2))
    return state.violations.length > 0 ? 1 : 0
  }
  const scope = flags.all ? state.worktrees : state.worktrees.filter((worktree) => samePath(worktree.path, state.currentRoot))
  console.log('pnpm-worktree: main root ' + state.mainRoot)
  console.log('  main store  ' + state.canonical.root + ' -> ' + state.canonical.resolved + ' (' + (state.canonical.probe.ok ? 'writable in this session' : 'unavailable: ' + state.canonical.probe.reason) + ')')
  console.log('  local store ' + state.currentLocal.root + ' -> ' + state.currentLocal.resolved + ' (' + (state.currentLocal.probe.ok ? 'writable in this session' : 'unavailable: ' + state.currentLocal.probe.reason) + ')')
  for (const worktree of scope) {
    const nm = worktree.nodeModules
    const described = nm.kind === 'managed'
      ? 'dir (storeDir=' + nm.storeDir + ')'
      : nm.kind === 'symlink' ? 'symlink -> ' + (nm.target || '?') : nm.kind
    console.log('  ' + (worktree.isMain ? '[main] ' : '[linked] ') + worktree.path)
    console.log('    node_modules: ' + described)
  }
  for (const warning of state.warnings) console.log('  warn: [' + warning.code + '] ' + warning.message)
  for (const violation of state.violations) console.log('  issue: [' + violation.code + '] ' + violation.worktree + ': ' + violation.message)
  console.log(state.violations.length > 0 ? 'pnpm-worktree: ' + state.violations.length + ' issue(s)' : 'pnpm-worktree: ok')
  return state.violations.length > 0 ? 1 : 0
}

function commandSync(flags) {
  try {
    const result = syncWorktree({
      rootArg: flags.root,
      dryRun: flags.dryRun,
      relink: flags.relink,
      offline: flags.offline,
      requireMainStore: flags.requireMainStore,
      frozenLockfile: !flags.noFrozenLockfile,
    })
    return result.ok ? 0 : 1
  } catch (error) {
    if (error instanceof CliError) throw error
    throw new CliError(error && error.message ? error.message : String(error), 1)
  }
}

function commandMigrate(flags) {
  const dryRun = !flags.apply
  const currentRoot = resolveTargetRoot()
  const inspection = inspectWorkspace({ cwd: currentRoot })
  const mainRoot = inspection.mainRoot
  const canonicalRoot = inspection.canonical.root
  const canonicalResolved = inspection.canonical.resolved
  const adopt = flags.adoptStore
    ? (() => {
        const source = inspectAdoptSource(flags.adoptStore, basename(canonicalResolved))
        const resolved = resolve(flags.adoptStore)
        return { ...source, display: resolved + ' -> ' + canonicalRoot }
      })()
    : undefined
  const actions = inspection.worktrees.map((worktree) => {
    const nm = worktree.nodeModules
    let action
    if (nm.kind === 'missing') action = flags.installMissing ? 'install' : 'skip-missing'
    else if (nm.kind === 'symlink') action = 'relink'
    else if (nm.kind === 'managed' && samePath(nm.storeDir, canonicalResolved)) action = 'ok'
    else action = 'relink'
    return { worktree, action, state: nm }
  })
  const legacyCandidates = findLegacyCandidates(inspection)
  printPlan(actions, adopt, legacyCandidates)
  if (!inspection.canonical.probe.ok) {
    throw new CliError('main store is not writable from this session (' + inspection.canonical.probe.reason + '); run migrate from the main workspace or grant write access to ' + join(mainRoot, '.pnpm'), 1)
  }
  if (adopt && samePath(adopt.sourceRoot, canonicalRoot) === false) {
    const existing = safeLstat(canonicalRoot)
    if (existing && existing.isDirectory() && readdirSync(canonicalRoot).length > 0) {
      throw new CliError('canonical store already exists and is not empty: ' + canonicalRoot, 1)
    }
  }
  if (dryRun) {
    if (adopt) console.log('pnpm-worktree: [dry-run] would move ' + adopt.sourceRoot + ' -> ' + canonicalRoot)
    if (flags.pruneLegacy) {
      const remaining = legacyCandidates.filter((item) => !adopt || !samePath(item.path, adopt.sourceRoot))
      if (remaining.length === 0) console.log('pnpm-worktree: [dry-run] no legacy stores to prune')
      for (const item of remaining) console.log('pnpm-worktree: [dry-run] would prune ' + item.path)
    }
    return 0
  }
  const failures = []
  if (adopt) {
    try {
      const moved = adoptStore(adopt, canonicalRoot, canonicalResolved)
      if (moved.moved) console.log('pnpm-worktree: adopted store ' + moved.from + ' -> ' + moved.to)
      else if (moved.already) console.log('pnpm-worktree: adopt store is already at ' + canonicalRoot)
    } catch (error) {
      throw new CliError('could not adopt store: ' + (error && error.message ? error.message : String(error)), 1)
    }
  }
  for (const item of actions) {
    if (item.action === 'ok' || item.action === 'skip-missing') continue
    try {
      syncWorktree({
        rootArg: item.worktree.path,
        dryRun: false,
        relink: true,
        offline: flags.offline,
        requireMainStore: true,
        frozenLockfile: !flags.noFrozenLockfile,
      })
    } catch (error) {
      const message = error && error.message ? error.message : String(error)
      failures.push({ worktree: item.worktree.path, message })
      console.error('pnpm-worktree: failed ' + item.worktree.path + ': ' + message)
    }
  }
  let after = inspection
  try {
    after = inspectWorkspace({ cwd: currentRoot })
    for (const violation of after.violations) {
      failures.push({ worktree: violation.worktree, message: '[' + violation.code + '] ' + violation.message })
    }
  } catch (error) {
    failures.push({ worktree: currentRoot, message: 'post-migration inspection failed: ' + (error && error.message ? error.message : String(error)) })
  }
  if (failures.length > 0) {
    console.error('pnpm-worktree: migration finished with ' + failures.length + ' failure(s); legacy stores were not pruned')
    return 1
  }
  if (flags.pruneLegacy) {
    const candidates = findLegacyCandidates(after)
    const result = pruneLegacyStores(after, candidates)
    for (const path of result.removed) console.log('pnpm-worktree: pruned ' + path)
    for (const item of result.skipped) console.log('pnpm-worktree: kept ' + item.path + ' (' + item.reason + ')')
  }
  console.log('pnpm-worktree: migration ok')
  return 0
}

function commandRun(args) {
  let rootArg
  let requireMainStore = false
  let commandArgs = []
  let i = 0
  while (i < args.length) {
    const arg = args[i]
    if (arg === '--') {
      commandArgs = args.slice(i + 1)
      break
    }
    if (arg === '--root') {
      if (args[i + 1] === undefined || args[i + 1].startsWith('--')) throw new CliError('--root requires a value', 2)
      rootArg = args[i + 1]
      i += 2
      continue
    }
    if (arg === '--require-main-store') {
      requireMainStore = true
      i += 1
      continue
    }
    if (arg === '--help' || arg === '-h') {
      printUsage()
      return 0
    }
    commandArgs = args.slice(i)
    break
  }
  if (commandArgs.length > 0 && commandArgs[0] === 'pnpm') commandArgs = commandArgs.slice(1)
  if (commandArgs.length === 0) throw new CliError('run requires pnpm arguments after --', 2)
  const targetRoot = resolveTargetRoot(rootArg)
  const ctx = buildStoreContext(targetRoot)
  const chosen = chooseStore(ctx, { requireMainStore })
  console.log('pnpm-worktree: store ' + chosen.kind + ' -> ' + chosen.resolved + (chosen.fallbackReason ? ' (fallback: main store ' + chosen.fallbackReason + ')' : ''))
  if (chosen.kind === 'local') {
    try {
      ensureControlDir(join(targetRoot, '.pnpm'))
    } catch {}
  }
  const result = spawnPnpm(commandArgs, { cwd: targetRoot, storeRoot: chosen.root, inherit: true })
  if (result.error) throw new CliError('cannot run pnpm: ' + result.stderr, 1)
  if (result.signal) return 1
  return result.status === null ? 1 : result.status
}

function readValue(argv, index, flag) {
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) throw new CliError(flag + ' requires a value', 2)
  return value
}

function printUsage() {
  console.log('Usage:')
  console.log('  node scripts/pnpm-worktree.mjs status  [--root <wt>] [--all] [--json]')
  console.log('  node scripts/pnpm-worktree.mjs sync    [--root <wt>] [--dry-run] [--relink] [--offline] [--require-main-store] [--no-frozen-lockfile]')
  console.log('  node scripts/pnpm-worktree.mjs migrate [--dry-run|--apply] [--adopt-store <legacy-root>] [--prune-legacy] [--install-missing] [--offline] [--no-frozen-lockfile]')
  console.log('  node scripts/pnpm-worktree.mjs run [--root <wt>] [--require-main-store] -- <pnpm args...>')
}

function main(argv) {
  const command = argv[0]
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    printUsage()
    return command === undefined ? 2 : 0
  }
  const rest = argv.slice(1)
  if (command === 'status') {
    const flags = { root: undefined, all: false, json: false }
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i]
      if (arg === '--root') { flags.root = readValue(rest, i, arg); i += 1 }
      else if (arg === '--all') flags.all = true
      else if (arg === '--json') flags.json = true
      else if (arg === '--help' || arg === '-h') { printUsage(); return 0 }
      else throw new CliError('unknown status option: ' + arg, 2)
    }
    return commandStatus(flags)
  }
  if (command === 'sync') {
    const flags = { root: undefined, dryRun: false, relink: false, offline: false, requireMainStore: false, noFrozenLockfile: false }
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i]
      if (arg === '--root') { flags.root = readValue(rest, i, arg); i += 1 }
      else if (arg === '--dry-run') flags.dryRun = true
      else if (arg === '--relink') flags.relink = true
      else if (arg === '--offline') flags.offline = true
      else if (arg === '--require-main-store') flags.requireMainStore = true
      else if (arg === '--no-frozen-lockfile') flags.noFrozenLockfile = true
      else if (arg === '--help' || arg === '-h') { printUsage(); return 0 }
      else throw new CliError('unknown sync option: ' + arg, 2)
    }
    return commandSync(flags)
  }
  if (command === 'migrate') {
    const flags = { dryRun: false, apply: false, adoptStore: undefined, pruneLegacy: false, installMissing: false, offline: false, noFrozenLockfile: false }
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i]
      if (arg === '--dry-run') flags.dryRun = true
      else if (arg === '--apply') flags.apply = true
      else if (arg === '--adopt-store') { flags.adoptStore = readValue(rest, i, arg); i += 1 }
      else if (arg === '--prune-legacy') flags.pruneLegacy = true
      else if (arg === '--install-missing') flags.installMissing = true
      else if (arg === '--offline') flags.offline = true
      else if (arg === '--no-frozen-lockfile') flags.noFrozenLockfile = true
      else if (arg === '--help' || arg === '-h') { printUsage(); return 0 }
      else throw new CliError('unknown migrate option: ' + arg, 2)
    }
    if (flags.dryRun && flags.apply) throw new CliError('--dry-run and --apply are mutually exclusive', 2)
    return commandMigrate(flags)
  }
  if (command === 'run') return commandRun(rest)
  if (command === '--help' || command === '-h') { printUsage(); return 0 }
  throw new CliError('unknown command: ' + command, 2)
}

const invoked = process.argv[1] ? physical(process.argv[1]) : undefined
const self = physical(fileURLToPath(import.meta.url))
if (invoked !== undefined && samePath(invoked, self)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    if (error instanceof CliError) {
      console.error('pnpm-worktree: ' + error.message)
      process.exitCode = error.exitCode
    } else {
      console.error('pnpm-worktree: unexpected error: ' + (error && error.stack ? error.stack : String(error)))
      process.exitCode = 1
    }
  }
}
