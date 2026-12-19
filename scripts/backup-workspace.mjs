#!/usr/bin/env node
/**
 * Recursive workspace backup with regenerable/temporary path exclusions.
 *
 * Default exclusions: node_modules, .pnpm-store, .pnpm/store, .pnpm/backup,
 * .pnpm/worktree.lock, .npm-cache, .vendor, .tmp*, .probe, .dsh-mattskillsdeck-cache.
 * The tracked .pnpm/README.md is kept; .git is included (it is the VCS state).
 * Symlinks are copied as symlinks; permissions and timestamps are preserved.
 *
 * Usage:
 *   node scripts/backup-workspace.mjs [--source <dir>] [--dest <dir>] [--dry-run]
 *                                     [--exclude <pattern>]...
 *
 * Default destination: <parent-of-source>/<source-name>-backup-<timestamp>.
 * Destination must not exist and must be outside the source tree.
 */
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_EXCLUDES = [
  'node_modules',
  '.pnpm-store',
  '.pnpm/store',
  '.pnpm/backup',
  '.pnpm/worktree.lock',
  '.npm-cache',
  '.vendor',
  '.tmp*',
  '.probe',
  '.dsh-mattskillsdeck-cache',
]

function toPosix(path) {
  return path.split(sep).join('/')
}

function escapeRegex(text) {
  return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
}

/** Compile a segment sequence pattern ('*' matches within one path segment). */
export function compileExclude(pattern) {
  const clean = toPosix(pattern).replace(/^\.\//, '').replace(/\/+$/, '')
  if (clean === '') return undefined
  const body = clean
    .split('*')
    .map((part) => escapeRegex(part))
    .join('[^/]*')
  return new RegExp('(^|/)' + body + '(/|$)')
}

export function createExcluder(patterns = DEFAULT_EXCLUDES) {
  const matchers = patterns.map(compileExclude).filter(Boolean)
  return (relPath) => matchers.some((matcher) => matcher.test(toPosix(relPath)))
}

function isWithin(parent, child) {
  const rel = relative(parent, child)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

function safeLstat(path) {
  try {
    return lstatSync(path)
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined
    throw error
  }
}

function timestamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return (
    String(now.getFullYear()) +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    '-' +
    pad(now.getHours()) +
    pad(now.getMinutes()) +
    pad(now.getSeconds())
  )
}

function defaultDestination(sourceRoot) {
  const parent = dirname(sourceRoot)
  const name = basename(sourceRoot)
  const base = join(parent, name + '-backup-' + timestamp())
  if (!existsSync(base)) return base
  for (let index = 2; index < 1000; index += 1) {
    const candidate = base + '-' + String(index)
    if (!existsSync(candidate)) return candidate
  }
  throw new Error('could not pick a unique backup destination under ' + parent)
}

function copyTree(sourceRoot, destination, excluder, stats, dryRun) {
  const walk = (sourcePath, destinationPath, relPath) => {
    if (relPath !== '' && excluder(relPath)) {
      stats.skipped += 1
      if (stats.skippedPaths.length < 12) stats.skippedPaths.push(toPosix(relPath))
      return
    }
    const entry = lstatSync(sourcePath)
    if (entry.isSymbolicLink()) {
      stats.symlinks += 1
      if (!dryRun) symlinkSync(readlinkSync(sourcePath), destinationPath)
      return
    }
    if (entry.isDirectory()) {
      stats.dirs += 1
      if (!dryRun) mkdirSync(destinationPath, { recursive: true })
      for (const child of readdirSync(sourcePath, { withFileTypes: true })) {
        const childRel = relPath === '' ? child.name : relPath + '/' + child.name
        walk(join(sourcePath, child.name), join(destinationPath, child.name), childRel)
      }
      if (!dryRun) {
        try {
          chmodSync(destinationPath, entry.mode & 0o7777)
          utimesSync(destinationPath, entry.atime, entry.mtime)
        } catch {}
      }
      return
    }
    if (entry.isFile()) {
      stats.files += 1
      if (!dryRun) {
        copyFileSync(sourcePath, destinationPath)
        try {
          chmodSync(destinationPath, entry.mode & 0o7777)
          utimesSync(destinationPath, entry.atime, entry.mtime)
        } catch {}
      }
      return
    }
    stats.special += 1
  }
  walk(sourceRoot, destination, '')
}

function parseArgs(argv) {
  const options = {
    source: process.cwd(),
    dest: undefined,
    dryRun: false,
    excludes: [...DEFAULT_EXCLUDES],
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--source') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error('--source requires a value')
      options.source = value
      index += 1
    } else if (arg === '--dest') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error('--dest requires a value')
      options.dest = value
      index += 1
    } else if (arg === '--exclude') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error('--exclude requires a value')
      options.excludes.push(value)
      index += 1
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--help' || arg === '-h') {
      options.help = true
    } else {
      throw new Error('unknown option: ' + arg)
    }
  }
  return options
}

function printUsage() {
  console.log('Usage: node scripts/backup-workspace.mjs [--source <dir>] [--dest <dir>] [--dry-run] [--exclude <pattern>]...')
  console.log('Default exclusions: ' + DEFAULT_EXCLUDES.join(', '))
  console.log('Default destination: <parent-of-source>/<source-name>-backup-<timestamp>')
}

function main(argv) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    console.error('backup-workspace: ' + error.message)
    printUsage()
    return 2
  }
  if (options.help) {
    printUsage()
    return 0
  }
  try {
    const sourceRoot = realpathSync(resolve(options.source))
    if (!statSync(sourceRoot).isDirectory()) throw new Error('source is not a directory: ' + sourceRoot)
    const destination = resolve(options.dest === undefined ? defaultDestination(sourceRoot) : options.dest)
    if (isWithin(sourceRoot, destination) || isWithin(destination, sourceRoot)) {
      throw new Error('destination must be outside the source tree (and not contain it): ' + destination)
    }
    if (safeLstat(destination) !== undefined) {
      throw new Error('destination already exists: ' + destination)
    }
    const excluder = createExcluder(options.excludes)
    const stats = { files: 0, dirs: 0, symlinks: 0, skipped: 0, special: 0, skippedPaths: [] }
    console.log('backup-workspace: source ' + sourceRoot)
    console.log('backup-workspace: dest   ' + destination)
    console.log('backup-workspace: exclude ' + options.excludes.join(', '))
    let created = false
    try {
      if (!options.dryRun) {
        mkdirSync(destination, { recursive: true })
        created = true
      }
      copyTree(sourceRoot, destination, excluder, stats, options.dryRun)
    } catch (error) {
      if (created) {
        try {
          rmSync(destination, { recursive: true, force: true })
        } catch {}
      }
      throw error
    }
    const mode = options.dryRun ? 'dry-run: ' : ''
    console.log(
      'backup-workspace: ' +
        mode +
        'done (files=' + stats.files + ', dirs=' + stats.dirs + ', symlinks=' + stats.symlinks +
        ', skipped=' + stats.skipped + (stats.special ? ', special-skipped=' + stats.special : '') + ')'
    )
    if (stats.skippedPaths.length > 0) {
      console.log('backup-workspace: skipped examples: ' + stats.skippedPaths.join(', '))
    }
    return 0
  } catch (error) {
    console.error('backup-workspace: ' + (error && error.message ? error.message : String(error)))
    return 1
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : undefined
const self = fileURLToPath(import.meta.url)
if (invoked !== undefined && resolve(self) === invoked) {
  process.exitCode = main(process.argv.slice(2))
}
