#!/usr/bin/env node
/**
 * Materialize the external DSH source tree so LSP can query it.
 *
 * Why this exists: the LSP host gates every query on `fs.contains`, which
 * compares **realpath** (`fs-local/src/fsio.ts`). A `.vendor/deepseek-harness`
 * SYMLINK pointing outside the workspace therefore fails every call with
 * `source "<path>" resolves outside the workspace`. The canonical checkout must
 * stay OUTSIDE the workspace (shared by several working directories, read-only
 * by default, reusable for secondary development), so this script materializes
 * a `git worktree` INSIDE the workspace. A worktree shares the outside
 * repository's object store: it is a checkout, not a second clone.
 *
 * A SYMLINK at that path is rejected twice over, by two unrelated gates:
 * `git status` exits 128 ("expected submodule path … not to be a symbolic link",
 * git >= 2.46 hardening with no config switch) and `fs.contains` fails every LSP
 * query. Neither accepts a link, wherever it points, so the path must be a real
 * directory in every workspace that runs either.
 *
 * Four tiers, cheapest first:
 *
 *   1. **hardlink farm** (default in a linked worktree) — link every file of the
 *      main worktree's checkout to the same inode, omitting its `.git` entry.
 *      It costs no disk; `.git` is omitted because two checkouts must not
 *      share one git directory and index. Writes through the farm reach the
 *      canonical checkout, which is acceptable for read-only reference source.
 *      Usable ONLY when that checkout is already at the pinned commit: a farm
 *      reproduces its source byte for byte, so farming a stale source would
 *      materialize the wrong tree while the index claims the pin.
 *   2. **no checkout** — static guards fall back to `$DSH_SOURCE`, so a
 *      worktree that only reads the API contract needs no `.vendor` at all.
 *   3. **shared clone** — `git clone --shared` into the workspace, then check
 *      the pin out there. It needs no write access to the source repository at
 *      all, which is the only tier that works when that repository is read-only:
 *      `git worktree add` must create `.git/worktrees/<name>` and an in-place
 *      `checkout` must take `index.lock`, so both die on a read-only mount.
 *      Objects are borrowed through `objects/info/alternates`, so the git
 *      directory costs a few MB instead of the full history.
 *   4. **independent copy** (`--copy`) — correct but costs the full tree.
 *
 * The script is idempotent and probes before it acts:
 *
 *   1. an existing checkout is reused — `--source`, `$DSH_SOURCE`, this
 *      project's managed clone, then the historical `~/repo/deepseek-harness`;
 *   2. an already-correct worktree or farm is reported and left untouched;
 *   3. a legacy symlink is replaced by a real directory (only the link is removed);
 *   4. a directory holding unrelated files is never touched;
 *   5. nothing is deleted without `--rebuild`, and `--dry-run` reports it first;
 *   6. `--clone` is the only path that reaches the network, and it clones the
 *      canonical copy OUTSIDE the workspace under `$DSH_HOME`.
 *
 * Usage:
 *   node scripts/vendor-worktree.mjs [--help]
 *   node scripts/vendor-worktree.mjs [--root <worktree>] [--source <path>] [--ref <ref>]
 *                                    [--dry-run] [--copy] [--rebuild] [--clone] [--worktree]
 *   node scripts/vendor-worktree.mjs --switch <tag|commit> [--force] [--dry-run]
 *
 * `--worktree` asks for a registered `git worktree` instead of the default shared
 * clone. It is the older behaviour and needs a writable source repository.
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Where this script lives: two levels above it, so callers cannot skew the default. */
const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** Upstream used only when `--clone` is requested and no checkout exists. */
const REPO_URL = 'https://github.com/deepseek-ai/deepseek-harness.git'

export const HELP_TEXT = [
  'Usage:',
  '  node scripts/vendor-worktree.mjs [options]',
  '',
  'Materialize the pinned DSH source checkout at .vendor/deepseek-harness and keep',
  'node_modules resolvable. With no options, create or repair this workspace at the',
  'commit recorded in the index gitlink.',
  '',
  'Options:',
  '  --switch <tag|commit>  Pin .vendor/deepseek-harness to <tag|commit>, update the',
  '                         index gitlink, and re-materialize the checkout.',
  '  --force                Allow --switch to move to an ancestor of the current pin',
  '                         (a downgrade). Refused otherwise.',
  '  --ref <ref>            Materialize <ref> without changing the tracked pin.',
  '  --root <worktree>      Act on another workspace/worktree (default: this checkout).',
  '  --source <path>        Canonical DSH checkout to materialize from.',
  '  --dry-run              Print the plan; do not change the pin or files.',
  '  --rebuild              Replace an existing checkout/farm even if already at the pin.',
  '  --copy                 Make an independent editable copy instead of a shared clone.',
  '  --worktree             Use a registered git worktree; needs a writable source repo.',
  '  --clone                Clone the canonical repo outside the workspace if none exists.',
  '  -h, --help             Show this help and exit.',
  '',
  'Source lookup: --source, $DSH_SOURCE, $DSH_HOME/.<project>/vendor/deepseek-harness,',
  'then ~/repo/deepseek-harness. --clone reaches the network only when no source exists.',
  '',
  'Examples:',
  '  node scripts/vendor-worktree.mjs --dry-run',
  '  node scripts/vendor-worktree.mjs --switch dsh-v0.3.0-rc.4',
  '  node scripts/vendor-worktree.mjs --switch <commit> --dry-run',
  '  node scripts/vendor-worktree.mjs --switch <older-tag> --force',
  '  node scripts/vendor-worktree.mjs --root ../worktree --switch dsh-v0.3.0-rc.4',
].join('\n')

const DEFAULT_FLAGS = Object.freeze({
  help: false,
  dryRun: false,
  clone: false,
  copy: false,
  rebuild: false,
  worktree: false,
  force: false,
  root: undefined,
  source: undefined,
  ref: undefined,
  switchRef: undefined,
})

const VALUE_FLAGS = new Map([
  ['--root', 'root'],
  ['--source', 'source'],
  ['--ref', 'ref'],
  ['--switch', 'switchRef'],
])

const BOOLEAN_FLAGS = new Map([
  ['--dry-run', 'dryRun'],
  ['--clone', 'clone'],
  ['--copy', 'copy'],
  ['--rebuild', 'rebuild'],
  ['--worktree', 'worktree'],
  ['--force', 'force'],
])

/** A user-facing CLI failure; reported with the script's prefix and exit code 1. */
export class CliError extends Error {
  constructor(message) {
    super(message)
    this.name = 'CliError'
  }
}

/**
 * Parse CLI flags. Throws CliError for unknown flags, missing values, and
 * contradictory combinations instead of silently ignoring them.
 */
export function parseArgs(argv) {
  const flags = { ...DEFAULT_FLAGS }
  if (argv.includes('--help') || argv.includes('-h')) return { ...flags, help: true }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1
    const name = equals === -1 ? arg : arg.slice(0, equals)
    if (VALUE_FLAGS.has(name)) {
      let value
      if (equals === -1) {
        value = argv[index + 1]
        if (value === undefined || value.startsWith('--')) throw new CliError(`${name} requires a value`)
        index += 1
      } else {
        value = arg.slice(equals + 1)
        if (value === '') throw new CliError(`${name} requires a value`)
      }
      flags[VALUE_FLAGS.get(name)] = value
      continue
    }
    if (BOOLEAN_FLAGS.has(name)) {
      if (equals !== -1) throw new CliError(`${name} does not take a value`)
      flags[BOOLEAN_FLAGS.get(name)] = true
      continue
    }
    throw new CliError(`unknown argument: ${arg} (run with --help for usage)`)
  }
  if (flags.force && flags.switchRef === undefined) throw new CliError('--force is only valid with --switch')
  if (flags.switchRef !== undefined && flags.ref !== undefined) {
    throw new CliError('--switch and --ref cannot be combined')
  }
  return flags
}

let dryRun = false
let wantClone = false
let wantCopy = false
let wantRebuild = false
let wantWorktree = false
let force = false
let switchRef
let explicitSource
let explicitRef
let explicitRoot
/**
 * The workspace this run acts on. Defaults to the tree holding this script; a
 * linked worktree carries its own older copy of the script, so repairing one
 * from the main checkout passes `--root` instead of shipping the fix first.
 */
let ROOT = SCRIPT_ROOT
/** This package's name, used for the per-project harness directory. */
let PROJECT
/** Where the LSP-visible checkout must appear. */
let TARGET = join(SCRIPT_ROOT, '.vendor', 'deepseek-harness')
let ref = 'HEAD'

function configure(flags) {
  dryRun = flags.dryRun
  wantClone = flags.clone
  wantCopy = flags.copy
  wantRebuild = flags.rebuild
  wantWorktree = flags.worktree
  force = flags.force
  switchRef = flags.switchRef
  explicitSource = flags.source
  explicitRef = flags.ref
  explicitRoot = flags.root
  ROOT = explicitRoot === undefined ? SCRIPT_ROOT : resolve(explicitRoot)
  PROJECT = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).name
  TARGET = join(ROOT, '.vendor', 'deepseek-harness')
  ref = explicitRef ?? pinnedRef() ?? 'HEAD'
}

/**
 * The commit this repository pins for `TARGET`, read from the index gitlink.
 * A clone that tracks the path as a submodule records the exact commit to check
 * out, so honouring it by default reproduces the pinned tree instead of whatever
 * `HEAD` happens to be — and it needs no network.
 */
function pinnedRef() {
  try {
    const staged = execFileSync('git', ['-C', ROOT, 'ls-files', '--stage', '--', relTarget()], {
      encoding: 'utf8',
    }).trim()
    const match = /^160000 ([0-9a-f]{40}) /.exec(staged)
    return match === null ? undefined : match[1]
  } catch {
    return undefined
  }
}

/** `TARGET` relative to the repository root, for git pathspecs. */
function relTarget() {
  return relative(ROOT, TARGET)
}

/** Report a fatal condition; thrown, reported by `main`, and turned into exit 1. */
function fail(message) {
  throw new CliError(message)
}

/** Print one status line. */
function say(message) {
  console.log(`vendor-worktree: ${message}`)
}

/** Run git in `cwd` and return trimmed stdout. */
function git(cwd, gitArgs) {
  return execFileSync('git', ['-C', cwd, ...gitArgs], { encoding: 'utf8' }).trim()
}

/**
 * Whether `path` is itself the root of a git working tree (worktrees included).
 * `--is-inside-work-tree` alone is wrong here: it is true for any directory
 * NESTED inside a worktree, which would misclassify an unrelated directory as
 * a checkout. Compare the reported toplevel against the directory instead.
 */
function isGitCheckout(path) {
  try {
    return realpathSync(git(path, ['rev-parse', '--show-toplevel'])) === realpathSync(path)
  } catch {
    return false
  }
}

/** Whether `path` carries the DSH monorepo layout. */
function isDshCheckout(path) {
  return existsSync(join(path, '.git')) && existsSync(join(path, 'packages'))
}

/** The harness home, mirroring the host's explicit > `$DSH_HOME` > `~/.dsh` order. */
function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (fromEnv !== undefined && fromEnv.trim() !== '') return resolve(fromEnv)
  return join(homedir(), '.dsh')
}

/** This project's managed clone location, outside the workspace. */
function managedClone() {
  return join(dshHome(), `.${PROJECT}`, 'vendor', 'deepseek-harness')
}

/** The historical default, kept so existing machines are reused rather than re-cloned. */
function legacyDefault() {
  return join(homedir(), 'repo', 'deepseek-harness')
}

/**
 * Every place an existing checkout may already live, highest precedence first.
 * `--source` wins so a caller who knows the path never triggers a clone.
 */
function sourceCandidates() {
  const list = [explicitSource, process.env.DSH_SOURCE, managedClone(), legacyDefault()]
  return [...new Set(list.filter((entry) => entry !== undefined && entry.trim() !== '').map((entry) => resolve(entry)))]
}

/** The first candidate that is a real DSH checkout. */
function findExistingSource() {
  for (const candidate of sourceCandidates()) {
    if (isDshCheckout(candidate)) return candidate
  }
  return undefined
}

/** Whether `source` already registers `TARGET` as one of its worktrees. */
function isRegisteredWorktree(source) {
  try {
    return git(source, ['worktree', 'list', '--porcelain'])
      .split('\n')
      .filter((line) => line.startsWith('worktree '))
      .map((line) => resolve(line.slice('worktree '.length)))
      .includes(resolve(TARGET))
  } catch {
    return false
  }
}

/**
 * Whether `path` holds the DSH tree without its own `.git` pointer, i.e. a
 * materialization that git only sees as a plain directory.
 */
function isBareDshTree(path) {
  return !isLink(path) && existsSync(join(path, 'packages')) && !existsSync(join(path, '.git'))
}

/**
 * The marker recording which commit a materialized tree was checked out at.
 *
 * A farm and a copy carry no `.git` pointer, so they cannot be asked what they
 * contain — and a farm reproduces its source byte for byte, which means it goes
 * stale the moment the source is refreshed. The marker makes the pin explicit on
 * disk, so every tier can answer "am I still the right tree?" without git.
 *
 * It is written INTO the materialized tree, so a farm inherits it through the
 * hardlink from its source and stays consistent for free.
 */
function pinMarkerPath(path = TARGET) {
  return join(path, '.dsh-vendor-pin')
}

/**
 * The repository used to resolve and compare pins. It must be the canonical
 * checkout, never `TARGET`: a farm/copy has no `.git`, so git run there walks up
 * into THIS repository and answers about the wrong tree.
 */
function sourceRepoForPin() {
  const found = findExistingSource()
  if (found !== undefined) return found
  // Nothing outside the workspace: fall back to whatever git can find, which is
  // correct for a real checkout and merely unhelpful for a farm.
  return TARGET
}

/** Whether the canonical repo's `rev` equals `recorded`. */
function isSameCommit(repo, recorded, rev) {
  try {
    return git(repo, ['rev-parse', `${rev}^{commit}`]) === recorded
  } catch {
    return false
  }
}

/** The commit a materialized tree records, or `undefined` when unmarked. */
function readPinMarker(path = TARGET) {
  try {
    return readFileSync(pinMarkerPath(path), 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}

/**
 * The commit `path` currently has checked out.
 *
 * Only meaningful for a real checkout. On a farm or copy (no `.git`) git walks
 * UP into the enclosing repository and answers about THAT tree, so callers must
 * prefer `readPinMarker` there.
 */
function revOf(path) {
  return git(path, ['rev-parse', 'HEAD'])
}

/** Record `rev` in the materialized tree so later runs can detect staleness. */
function writePinMarker(rev) {
  if (dryRun) {
    say(`[dry-run] would record pin ${rev} in ${pinMarkerPath()}`)
    return
  }
  const repo = sourceRepoForPin()
  let resolved = rev
  try {
    resolved = git(repo, ['rev-parse', `${rev}^{commit}`])
  } catch {
    /* keep the symbolic rev when the repo cannot resolve it */
  }
  writeFileSync(pinMarkerPath(), `${resolved}\n`)
}

/**
 * Whether `path`'s files share inodes with another copy. A hardlink farm keeps
 * `nlink > 1`; an independent copy was written through and has `nlink === 1`.
 * Probes a file that every DSH checkout has, so the answer does not depend on
 * which optional packages are present.
 */
function sharesInodes(path) {
  try {
    return statSync(join(path, 'package.json')).nlink > 1
  } catch {
    return false
  }
}

/**
 * The main worktree's materialized checkout: the cheapest source for a farm,
 * because it is the copy that gets refreshed when DSH is bumped.
 */
function mainWorktreeVendor() {
  try {
    const first = git(ROOT, ['worktree', 'list', '--porcelain'])
      .split('\n')
      .find((line) => line.startsWith('worktree '))
    if (first === undefined) return undefined
    const candidate = join(resolve(first.slice('worktree '.length)), '.vendor', 'deepseek-harness')
    return isDshCheckout(candidate) || isBareDshTree(candidate) ? candidate : undefined
  } catch {
    return undefined
  }
}

/**
 * Classify what currently occupies `TARGET`.
 *
 * `empty-directory` is not an accident: a fresh clone of a repository that
 * tracks this path as a gitlink gets an EMPTY directory created by git itself
 * (the submodule placeholder). Treating that as `unrelated-directory` would
 * refuse the very first run on every clean checkout, so it is filled in place.
 * `git worktree add` accepts an existing empty directory.
 *
 * `farm` and `copy` both lack a `.git` pointer; they differ only in whether the
 * bytes are shared, which decides whether a refresh is free or expensive.
 */
function targetState() {
  if (!existsSync(TARGET) && !isLink(TARGET)) return 'missing'
  if (isLink(TARGET)) return 'symlink'
  if (isGitCheckout(TARGET)) return 'checkout'
  if (isBareDshTree(TARGET)) return sharesInodes(TARGET) ? 'farm' : 'copy'
  if (isEmptyDirectory(TARGET)) return 'empty-directory'
  return 'unrelated-directory'
}

/** Whether `path` is a real directory with no entries at all. */
function isEmptyDirectory(path) {
  try {
    if (!lstatSync(path).isDirectory()) return false
    return readdirSync(path).length === 0
  } catch {
    return false
  }
}

/** `lstat` link check that tolerates a missing path. */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Link the source's `node_modules` so third-party imports resolve in the worktree.
 * @param source - the canonical checkout whose `node_modules` is shared.
 * @param targetIsReal - whether `TARGET` is already a real directory; a legacy
 *   symlink must not be followed, or its target's `node_modules` would be mistaken
 *   for one this script created.
 */
function linkNodeModules(source, targetIsReal = !dryRun) {
  const from = join(source, 'node_modules')
  const to = join(TARGET, 'node_modules')
  if (!existsSync(from)) {
    say('source has no node_modules; third-party imports will not resolve until it is installed')
    return
  }
  if (targetIsReal && (existsSync(to) || isLink(to))) {
    say('node_modules already present; left as-is')
    return
  }
  if (dryRun) {
    say(`[dry-run] would link ${to} -> ${from}`)
    return
  }
  symlinkSync(from, to)
  say(`linked node_modules -> ${from}`)
}

/** Whether `source` can resolve `rev` to a commit it actually has. */
function hasRef(source, rev) {
  try {
    execFileSync('git', ['-C', source, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`], {
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

/**
 * The revision to check out: the requested one when the source has it, else the
 * source's `HEAD`. A pin recorded by a newer clone is routinely absent from an
 * older local checkout, and refusing to run over that would be worse than
 * checking out the best commit available — so fall back loudly instead.
 */
function resolveRef(source) {
  if (hasRef(source, ref)) return ref
  const fallback = git(source, ['rev-parse', 'HEAD'])
  say(
    `source ${source} has no ${ref}; falling back to its HEAD ${fallback.slice(0, 10)}` +
      ' (the pinned commit is not in this checkout — fetch it there to reproduce the pin)',
  )
  return fallback
}

/**
 * Recreate `from` at `to` with every regular file hardlinked.
 *
 * Written as an explicit walk rather than `cp -al` because the shell tool is not
 * portable: NTFS has no directory hardlinks, so a farm there must be built from
 * per-file links (which `fs.linkSync` creates on both POSIX and NTFS). Symlinks
 * are recreated as symlinks; linking a link would hardlink the link inode itself.
 *
 * @param from - source tree that already exists.
 * @param to - destination path, created here.
 */
function linkTree(from, to) {
  const entry = lstatSync(from)
  if (entry.isSymbolicLink()) {
    symlinkSync(readlinkSync(from), to)
    return
  }
  if (entry.isDirectory()) {
    mkdirSync(to, { recursive: true })
    for (const child of readdirSync(from)) linkTree(join(from, child), join(to, child))
    return
  }
  try {
    linkSync(from, to)
  } catch (error) {
    const code = error.code
    if (code === 'EXDEV' || code === 'EPERM') {
      fail(`cannot hardlink ${from} -> ${to} (${code}): a hardlink needs one filesystem. Use --copy instead.`)
    }
    throw error
  }
}

/**
 * Materialize `TARGET` as a hardlink farm over `source`.
 *
 * Hardlinking shares every inode, so the tree costs directory entries and nothing
 * else, and it runs in about a second for a 200 MB checkout. The source's `.git`
 * entry is omitted from the walk: it may be a pointer file into an external
 * repository (a linked worktree, possibly of a bare repo), a real directory (a
 * normal or shared clone), or absent (a farm), and none of these may be shared —
 * two checkouts must not share one git directory and one index, or concurrent
 * git runs fight over the same lock files. Omitting it is also what keeps
 * `git status` working — git only refuses a SYMLINK at a gitlink path, and a
 * plain directory is accepted whatever it contains.
 */
function linkFarm(source) {
  if (dryRun) {
    say(`[dry-run] would hardlink ${source} -> ${TARGET}, omitting its .git entry`)
    return
  }
  // Read the source's pin BEFORE linking. Two reasons: the marker file is
  // hardlinked along with everything else, so writing it afterwards would write
  // THROUGH into the canonical checkout (that is the farm's documented hazard);
  // and `git -C <source>` on a farm-shaped source would walk UP into the
  // enclosing repository and report the wrong commit.
  const pinned = readPinMarker(source) ?? revOf(source)
  mkdirSync(TARGET, { recursive: true })
  for (const child of readdirSync(source)) {
    if (child === '.git') continue
    linkTree(join(source, child), join(TARGET, child))
  }
  // Unlink before writing so the farm owns its marker instead of sharing the
  // source's inode. Same bytes either way, but a farm must never write through.
  rmSync(pinMarkerPath(), { force: true })
  writePinMarker(pinned)
  say(`hardlinked ${source} -> ${TARGET} (shared inodes; .git omitted)`)
}

/**
 * Materialize `TARGET` as an independent copy. Correct and isolated, but it
 * duplicates the whole checkout, so it is opt-in rather than the default.
 */
function copyCheckout(source) {
  if (dryRun) {
    say(`[dry-run] would copy ${source} -> ${TARGET} and drop its .git pointer`)
    return
  }
  mkdirSync(dirname(TARGET), { recursive: true })
  try {
    execFileSync('cp', ['-a', source, TARGET], { stdio: 'inherit' })
  } catch {
    fail(`cp could not copy ${source} to ${TARGET}`)
  }
  rmSync(join(TARGET, '.git'), { force: true, recursive: true })
  // A copy owns its files outright, so writing the marker is safe; read the pin
  // before dropping .git so a farm-shaped source cannot walk up to the wrong repo.
  writePinMarker(readPinMarker(source) ?? revOf(source))
  say(`copied ${source} -> ${TARGET} (independent copy; .git pointer dropped)`)
}

/** Create the in-workspace worktree from `source`. */
function addWorktree(source) {
  const rev = resolveRef(source)
  if (dryRun) {
    say(`[dry-run] would run: git -C ${source} worktree add --detach ${TARGET} ${rev}`)
    return
  }
  mkdirSync(dirname(TARGET), { recursive: true })
  try {
    execFileSync('git', ['-C', source, 'worktree', 'add', '--detach', TARGET, rev], { stdio: 'inherit' })
  } catch {
    fail(`git could not create a worktree at ${TARGET} from ${source} (${rev})`)
  }
  writePinMarker(revOf(TARGET))
  say(`created worktree at ${TARGET} from ${source} (${rev})`)
}

/**
 * Whether the git repository behind `path` currently has `rev` checked out.
 * Used to decide whether a farm may be built from it: a farm is a byte-for-byte
 * copy, so farming a checkout that sits on another commit silently materializes
 * the wrong tree.
 */
function isAtRev(path, rev) {
  if (!hasRef(path, rev)) return false
  try {
    const head = git(path, ['rev-parse', 'HEAD'])
    const want = git(path, ['rev-parse', `${rev}^{commit}`])
    return head === want
  } catch {
    return false
  }
}

/**
 * Materialize `TARGET` as a shared clone of `source`, checked out at `rev`.
 *
 * This is the only tier that works when the source repository is READ-ONLY, which
 * is the normal case here: the canonical checkout sits on a read-only mount, so
 * `git worktree add` cannot create `.git/worktrees/<name>` and an in-place
 * `checkout` cannot take `index.lock`. A clone writes only inside the workspace.
 *
 * `--shared` borrows the source's objects through `objects/info/alternates`
 * instead of copying them, so the git directory costs a few MB rather than the
 * full history. The trade-off is a real dependency on the source repository: if
 * it is pruned or deleted, this checkout loses the objects it does not own.
 * That is acceptable for read-only reference source that must stay current.
 */
function cloneShared(source, rev) {
  if (dryRun) {
    say(`[dry-run] would git clone --shared ${source} -> ${TARGET} and check out ${rev}`)
    return
  }
  mkdirSync(dirname(TARGET), { recursive: true })
  try {
    execFileSync('git', ['clone', '--shared', '--no-checkout', source, TARGET], { stdio: 'inherit' })
  } catch {
    fail(`git could not create a shared clone at ${TARGET} from ${source}`)
  }
  try {
    execFileSync('git', ['-C', TARGET, 'checkout', '--detach', rev], { stdio: 'inherit' })
  } catch {
    fail(`shared clone at ${TARGET} could not check out ${rev}`)
  }
  writePinMarker(revOf(TARGET))
  say(`shared-cloned ${source} -> ${TARGET} at ${rev} (objects borrowed via alternates)`)
}

/** Clone the canonical copy outside the workspace, then worktree from it. */
function cloneCanonical() {
  const destination = managedClone()
  if (dryRun) {
    say(`[dry-run] would clone ${REPO_URL} into ${destination}`)
    return destination
  }
  mkdirSync(dirname(destination), { recursive: true })
  say(`cloning ${REPO_URL} into ${destination} (outside the workspace)`)
  execFileSync('git', ['clone', REPO_URL, destination], { stdio: 'inherit' })
  return destination
}

/** Probe, then reach the smallest state that makes LSP work. */
function materialize() {
  const state = targetState()
  say(`target ${TARGET} is ${state}`)

  if (state === 'unrelated-directory') {
    fail(
      `${TARGET} exists and is not a git checkout. Refusing to touch it; move it aside first.`,
    )
  }

  const existing = findExistingSource()
  if (existing !== undefined) {
    say(`reusing existing checkout ${existing}`)
  }

  // A farm or copy satisfies both gates only while it is still at the pin. A farm
  // in particular is a byte-for-byte copy of its source, so it silently goes stale
  // whenever that source is refreshed — and it carries no .git to be asked. The
  // pin marker is what makes staleness detectable; a missing marker means the tree
  // predates the marker, which is treated as stale so it gets re-materialized once.
  if (state === 'farm' || state === 'copy') {
    // Only the marker can answer this: a farm/copy has no .git of its own, so
    // asking git would walk UP into this repository and report ITS head instead.
    const recorded = readPinMarker()
    const atPin = recorded !== undefined && isSameCommit(sourceRepoForPin(), recorded, ref)
    if (wantRebuild || !atPin) {
      if (!wantRebuild) {
        say(
          recorded === undefined
            ? `existing ${state} carries no pin marker; re-materializing at ${ref}`
            : `existing ${state} is at ${recorded.slice(0, 10)}, not ${ref}; re-materializing`,
        )
      } else {
        say(`--rebuild: replacing the existing ${state} at ${TARGET}`)
      }
      if (!dryRun) rmSync(TARGET, { recursive: true, force: true })
    } else {
      linkNodeModules(existing ?? TARGET)
      say(`done (no-op: ${state} already materialized at ${ref})`)
      return
    }
  }

  // An existing real checkout is a valid end state ONLY when it is already at the
  // pin. A checkout sitting on another commit is the stale case this script exists
  // to correct: an in-place `checkout` needs a writable gitdir, so the checkout is
  // replaced wholesale instead. Refusing to touch the main worktree's own checkout
  // made a DSH bump impossible to apply at all — the pin could never move.
  if (state === 'checkout') {
    const atPin = isAtRev(TARGET, ref)
    if (atPin && !wantRebuild) {
      if (existing !== undefined && !isRegisteredWorktree(existing)) {
        say(`${TARGET} is a checkout but not a worktree of ${existing}; leaving it as-is`)
      }
      linkNodeModules(existing ?? TARGET)
      say(`done (no-op: checkout already at ${ref})`)
      return
    }
    if (atPin && wantRebuild) {
      say(`--rebuild: replacing the checkout (already at ${ref}) with a hardlink farm`)
    } else {
      say(
        `${TARGET} is a checkout at ${git(TARGET, ['rev-parse', '--short', 'HEAD'])}, not ${ref};` +
          ' refreshing it in place needs a writable gitdir, so it is replaced wholesale',
      )
    }
    if (!dryRun) rmSync(TARGET, { recursive: true, force: true })
  }

  const source = existing ?? (wantClone ? cloneCanonical() : undefined)
  if (source === undefined) {
    fail(
      'no existing DSH checkout found. Pass --source <path> with a checkout you already have, ' +
        'or --clone to create one outside the workspace.',
    )
  }

  if (state === 'symlink') {
    say('replacing the legacy symlink with a real directory (git and the LSP host both reject it)')
    if (!dryRun) rmSync(TARGET, { force: true })
  }

  if (state === 'empty-directory') {
    say('filling the empty submodule placeholder git created for a fresh clone')
  }

  // The main worktree's checkout is the copy that gets refreshed on a DSH bump,
  // so prefer it as the farm source; an outside checkout only has the objects.
  // A farm copies bytes, so it may only be built from a checkout that is ALREADY
  // at the pin: otherwise it would reproduce a stale tree under a fresh pin.
  const farmSource = mainWorktreeVendor()
  const farmIsAtPin = farmSource !== undefined && isAtRev(farmSource, ref)
  if (wantCopy) {
    copyCheckout(source)
  } else if (wantWorktree) {
    say('--worktree: using a registered git worktree (needs a writable source repository)')
    addWorktree(source)
  } else if (farmSource !== undefined && resolve(farmSource) !== resolve(TARGET)) {
    if (farmIsAtPin) {
      linkFarm(farmSource)
    } else {
      say(
        `in-workspace checkout is at ${git(farmSource, ['rev-parse', '--short', 'HEAD'])}, not ${ref};` +
          ' a hardlink farm would reproduce the wrong tree, so using a shared clone instead',
      )
      cloneShared(source, resolveRef(source))
    }
  } else if (farmSource !== undefined) {
    // TARGET is itself the in-workspace checkout: there is nothing to farm from,
    // and refreshing it in place needs a writable gitdir. Replace it wholesale.
    say('replacing the in-workspace checkout with a shared clone at the pin')
    if (!dryRun) rmSync(TARGET, { recursive: true, force: true })
    cloneShared(source, resolveRef(source))
  } else {
    say('no in-workspace checkout to hardlink from; using a shared clone')
    cloneShared(source, resolveRef(source))
  }
  linkNodeModules(source)
  say('done')
}

/** Resolve a tag/commit to its commit sha in `repo`, or undefined when it does not exist. */
export function resolveCommit(repo, rev) {
  if (typeof rev !== 'string' || rev.trim() === '' || rev.startsWith('-')) return undefined
  try {
    return git(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]) || undefined
  } catch {
    return undefined
  }
}

/** Whether `ancestor` is reachable from `descendant` (equal counts as ancestor). */
export function isAncestor(repo, ancestor, descendant) {
  if (ancestor === descendant) return true
  try {
    execFileSync('git', ['-C', repo, 'merge-base', '--is-ancestor', ancestor, descendant], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/**
 * Whether moving from `current` to `target` is a downgrade: `target` is a strict
 * ancestor of `current` in the source repository's history.
 */
export function isDowngrade(repo, current, target) {
  if (current === undefined || target === undefined || current === target) return false
  return isAncestor(repo, target, current)
}

/** Whether `commit` carries the DSH monorepo layout (`packages/`). */
function commitHasDshTree(repo, commit) {
  try {
    execFileSync('git', ['-C', repo, 'cat-file', '-e', `${commit}:packages`], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** Update the tracked gitlink pin in this workspace's index (undefined removes it). */
function writePin(commit) {
  const pathspec = relTarget().split(sep).join('/')
  try {
    if (commit === undefined) {
      execFileSync('git', ['-C', ROOT, 'update-index', '--force-remove', '--', pathspec], { stdio: 'ignore' })
    } else {
      execFileSync('git', ['-C', ROOT, 'update-index', '--add', '--cacheinfo', `160000,${commit},${pathspec}`], {
        stdio: 'ignore',
      })
    }
  } catch (error) {
    fail(`could not update the ${pathspec} gitlink pin in ${ROOT}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Handle `--switch <tag|commit>`: validate, guard downgrades, move the pin, re-materialize. */
function runSwitch() {
  let source = findExistingSource()
  if (source === undefined && wantClone) source = cloneCanonical()
  if (source === undefined) {
    fail(
      'no existing DSH checkout found. Pass --source <path> with a checkout you already have, ' +
        'or --clone to create one outside the workspace.',
    )
  }
  const targetCommit = resolveCommit(source, switchRef)
  if (targetCommit === undefined) {
    fail(`cannot resolve --switch ${switchRef} to a commit in ${source}`)
  }
  if (!commitHasDshTree(source, targetCommit)) {
    fail(`refusing to switch to ${switchRef}: ${targetCommit.slice(0, 10)} has no packages/ tree (not a DSH commit)`)
  }
  const oldPin = pinnedRef()
  const currentPin = oldPin ?? readPinMarker()
  if (isDowngrade(source, currentPin, targetCommit)) {
    if (!force) {
      fail(
        `refusing to switch to ${switchRef} (${targetCommit.slice(0, 10)}): it is an ancestor of the current pin ` +
          `${currentPin.slice(0, 10)} (a downgrade); pass --force to allow downgrades`,
      )
    }
    say(`--force: allowing downgrade ${currentPin.slice(0, 10)} -> ${targetCommit.slice(0, 10)}`)
  }
  const oldLabel = oldPin === undefined ? '(none)' : oldPin.slice(0, 10)
  if (dryRun) {
    say(`[dry-run] would switch pin ${oldLabel} -> ${targetCommit.slice(0, 10)} (${switchRef})`)
    ref = targetCommit
    materialize()
    return
  }
  writePin(targetCommit)
  ref = targetCommit
  try {
    materialize()
  } catch (error) {
    // Keep the index pin and the materialized tree from contradicting each other.
    try {
      writePin(oldPin)
    } catch {
      /* report the original materialization failure below */
    }
    throw error
  }
  say(`switched pin ${oldLabel} -> ${targetCommit.slice(0, 10)} (${switchRef})`)
}

/** CLI entry point. Returns an exit code; never throws. */
export function main(argv = process.argv.slice(2)) {
  try {
    const flags = parseArgs(argv)
    if (flags.help) {
      console.log(HELP_TEXT)
      return 0
    }
    configure(flags)
    if (switchRef !== undefined) {
      runSwitch()
    } else {
      materialize()
    }
    return 0
  } catch (error) {
    console.error(`vendor-worktree: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

const invokedPath = process.argv[1] === undefined ? undefined : resolve(process.argv[1])
const selfPath = fileURLToPath(import.meta.url)
if (invokedPath !== undefined && realpathSync(invokedPath) === realpathSync(selfPath)) {
  process.exitCode = main(process.argv.slice(2))
}
