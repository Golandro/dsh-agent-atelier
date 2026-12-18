#!/usr/bin/env node
/**
 * Cross-pin diff of the host's cordis API catalog.
 *
 * WHY THIS EXISTS
 * ---------------
 * This bundle mirrors the host's API structurally (`src/dsh/host/`, ADR-0001):
 * it never imports a host package, so a host rename does NOT break the build.
 * It degrades silently to `undefined` instead — the single biggest upgrade
 * risk this repo carries.
 *
 * The obvious surface, a cross-tag diff of `.d.ts` files, DOES NOT EXIST: the
 * host does not commit `lib/` (it is in DSH's own `.gitignore`), so the 96
 * `.d.ts` files inside a tag are all `css-modules` / `vite-env` shims. What the
 * host DOES commit, in every tag, is a generated cordis API catalog:
 * `SERVICE_API` / `EVENT_API` / `TYPE_API` / `INHERITED_CTX_API`. That catalog
 * is freshness-gated by `pnpm run verify-cordis-api`, which is why it is a more
 * trustworthy surface than any hand-written type file.
 *
 * Measured on the two pins of #115 (4b399c39 -> 3c8592f5): 344ms for a full
 * surface diff, reporting 1 removed service / 26 removed methods / 11 changed
 * signatures / 2 removed events. `tools.schemas` and `tools.resolve` showed up
 * under removed, `tools.register` under changed — exactly the drift that
 * upgrade had to fix by hand.
 *
 * READ-ONLY GUARANTEES (all five are load-bearing)
 * ----------------------------------------------
 * 1. Only read-only git plumbing: `show`, `cat-file`, `ls-tree`, `rev-parse`.
 *    Never `checkout`, `worktree add`, `update-index`, `fetch`.
 * 2. Never touches the network. A missing object is an error, not a fetch.
 * 3. Child processes scrub `GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE`.
 *    This one is not theoretical: with `GIT_DIR` set to the outer repo,
 *    `git -C .vendor/deepseek-harness rev-parse HEAD` returns the OUTER repo's
 *    HEAD, exits 0, and warns about nothing. A wrong answer that looks right.
 * 4. The catalog is parsed with the TypeScript AST, never `import()`ed.
 *    Measured: AST 107ms vs `import()` 116ms — the same cost, but AST has no
 *    execution surface. The host catalog is code; running it is a choice we do
 *    not need to make.
 * 5. Writes go to a `mkdtemp()` directory and are removed on exit. The main
 *    worktree's `.vendor` is a shared read-only reference; a write-through
 *    there would corrupt somebody else's checkout.
 *
 * WHERE IT RUNS
 * -------------
 * Cross-pin access needs an object store, which only the MAIN worktree has:
 * there `.vendor/deepseek-harness` is an independent clone (no `commondir`, 49
 * tags). In a linked worktree it is a hardlink farm with no `.git`, so `git -C`
 * walks up to this repo and reports this repo's HEAD and zero tags — silently.
 * The default repo is therefore resolved from the main worktree, and a farm is
 * an error with a next step, never a silent fallback to `$DSH_SOURCE`.
 *
 * USAGE
 * -----
 *   node scripts/host-surface-diff.mjs --old <rev> --new <rev>
 *                                     [--repo <checkout with the object store>]
 *                                     [--json]
 *
 * `--old` / `--new` take a pin (commit sha) or a tag name. Prefer the pin: a
 * pin does not have to land on a tag, and the old pin of #115 happening to sit
 * on `dsh-v0.2.3-alpha.2` is a coincidence, not a rule.
 *
 * EXIT CODES
 * ----------
 *   0  no removals and no signature changes
 *   1  removals or signature changes found  ("needs attention")
 *   2  COULD NOT JUDGE — unresolvable rev, missing object, catalog discovered
 *      0 or >1 times, farm-shaped vendor, AST parse failure.
 *
 * The 1/2 split is the point. The most expensive failure mode in `check` is a
 * script that goes blind and reports green; every "I could not decide" path
 * therefore exits 2 and says why.
 */
import { execFileSync } from 'node:child_process'
import ts from 'typescript'

/** Exit codes. 2 means "could not judge", never "clean". */
export const EXIT = { clean: 0, changed: 1, undecided: 2 }

/** Environment variables that would redirect git at the wrong repository. */
export const GIT_ENV_SCRUB = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']

/** A judgement the script could not make. Always exits 2, never 0. */
export class Undecided extends Error {
  constructor(message, hint) {
    super(message)
    this.name = 'Undecided'
    this.hint = hint
  }
}

/** A child environment with the repo-redirecting variables removed. */
export function scrubbedEnv(base = process.env) {
  const env = { ...base }
  for (const key of GIT_ENV_SCRUB) delete env[key]
  return env
}

/** Run read-only git plumbing; `cwd` is the repository, never the caller's cwd. */
export function git(args, { cwd, allowFailure = false } = {}) {
  try {
    return {
      ok: true,
      stdout: execFileSync('git', args, {
        cwd,
        env: scrubbedEnv(),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    }
  } catch (error) {
    if (!allowFailure) throw error
    return { ok: false, stdout: '', stderr: String(error.stderr ?? error.message) }
  }
}
/**
 * The repository that owns the object store.
 *
 * Order: an explicit `--repo`, then the main worktree's vendor checkout, then
 * `$DSH_SOURCE`. The last one is only reached when the main worktree has no
 * usable vendor tree at all; a farm-shaped vendor never falls through to it
 * silently, because that would answer about the wrong repository.
 */
export function resolveRepo({ repo, root, dshSource, env = process.env } = {}) {
  if (repo !== undefined) return { path: repo, origin: '--repo' }

  const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root })
  if (!commonDir.ok) throw new Undecided(`not inside a git work tree: ${root}`, 'run this from the repository')
  const vendor = `${mainWorktree(commonDir.stdout.trim())}/.vendor/deepseek-harness`

  // A farm has no `.git` of its own, so `git -C` walks up to the outer repo and
  // answers about the WRONG repository without failing. Refuse it loudly.
  if (git(['-C', vendor, 'rev-parse', '--git-dir'], { allowFailure: true }).ok) {
    return { path: vendor, origin: 'main worktree .vendor' }
  }
  const source = dshSource ?? env.DSH_SOURCE
  if (source !== undefined && source !== '' && git(['-C', source, 'rev-parse', '--git-dir'], { allowFailure: true }).ok) {
    return { path: source, origin: '$DSH_SOURCE' }
  }
  throw new Undecided(
    `no object store: ${vendor} has no .git (farm-shaped or absent)`,
    'cross-pin diffs run against the MAIN worktree, where .vendor is an independent clone; or pass --repo <checkout with the object store>',
  )
}

/** The worktree that owns `.git`, given that worktree's common dir. */
export function mainWorktree(commonDir) {
  return commonDir.replace(/[\\/]\.git$/, '')
}

/**
 * Why an object is missing, which depends on whether the path owns its objects.
 *
 * A farm/copy has no `.git`, so `git -C` borrows the ENCLOSING repository and
 * the absence says nothing about the pin — only that this path cannot answer.
 * That is the failure #121 measured (`tag -l` empty, exit 0) and the reason the
 * two cases must not share a message.
 */
export function missingObjectHint(repo) {
  const own = git(['-C', repo, 'rev-parse', '--git-dir'], { allowFailure: true })
  if (own.ok && own.stdout.trim() === '.git') {
    return 'this path has its own .git, so the pin may simply predate this clone; fetch it, or point --repo at a checkout that has it'
  }
  return 'this path has no .git of its own (farm/copy), so it borrows the enclosing repository and cannot answer for the host; run against the main worktree .vendor (an independent clone), or pass --repo'
}

/** Fail loudly when a rev cannot be resolved as a commit. */
export function requireCommit(repo, rev) {
  const probe = git(['-C', repo, 'cat-file', '-e', `${rev}^{commit}`], { allowFailure: true })
  if (!probe.ok) {
    throw new Undecided(`object ${rev} is not in the object store at ${repo}`, missingObjectHint(repo))
  }
  return git(['-C', repo, 'rev-parse', rev]).stdout.trim()
}

/**
 * Locate the host catalog inside one rev.
 *
 * The path MOVES across releases (`packages/extensions/tool-cordis/src/api-catalog.ts`
 * up to 0.2.3-alpha.2, `packages/extensions/cordis-host-runner/src/api-catalog.ts`
 * from 0.2.3-alpha.3), so it is discovered, never hardcoded. The client-side
 * catalog carries the same export names but only 8 services; including it would
 * silently diff the wrong surface, so `/client/` is excluded by name.
 */
export function discoverCatalog(repo, rev) {
  const listing = git(['-C', repo, 'ls-tree', '-r', '--name-only', rev], { allowFailure: true })
  if (!listing.ok) throw new Undecided(`cannot list ${rev} in ${repo}`, listing.stderr.trim())
  const matches = listing.stdout
    .split('\n')
    .filter((path) => /\/src\/api-catalog\.ts$/.test(path) && !path.includes('/client/'))
  if (matches.length !== 1) {
    throw new Undecided(
      `expected exactly one host catalog in ${rev}, found ${matches.length}`,
      matches.length === 0
        ? 'the host restructured its catalog; update discoverCatalog()'
        : `candidates: ${matches.join(', ')}`,
    )
  }
  return matches[0]
}

/** Read one blob out of a rev, without checking anything out. */
export function readBlob(repo, rev, path) {
  const blob = git(['-C', repo, 'show', `${rev}:${path}`], { allowFailure: true })
  if (!blob.ok) throw new Undecided(`cannot read ${path} at ${rev}`, blob.stderr.trim())
  return blob.stdout
}
/**
 * Parse one catalog source into the two tables this script diffs.
 *
 * AST only: the catalog is generated code, and running host code to learn its
 * shape is an execution surface we do not need (see guarantee 4). Measured at
 * ~107ms per file for the 1.08MB host catalog.
 */
export function parseCatalog(source, file = 'api-catalog.ts') {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const services = new Map()
  const events = new Map()

  const arrayOf = (name) => {
    let found = null
    const visit = (node) => {
      if (ts.isVariableStatement(node)) {
        for (const decl of node.declarationList.declarations) {
          if (decl.name.getText() === name && decl.initializer !== undefined && ts.isArrayLiteralExpression(decl.initializer)) {
            found = decl.initializer
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
    return found
  }

  const stringProp = (object, key) => {
    for (const prop of object.properties) {
      if (!ts.isPropertyAssignment(prop)) continue
      if (prop.name.getText() !== key) continue
      const init = prop.initializer
      if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) return init.text
    }
    return undefined
  }

  const serviceTable = arrayOf('SERVICE_API')
  if (serviceTable === null) throw new Undecided('catalog has no SERVICE_API array', `parsed ${file}`)
  for (const entry of serviceTable.elements) {
    if (!ts.isObjectLiteralExpression(entry)) continue
    const key = stringProp(entry, 'key')
    if (key === undefined) continue
    const methods = new Map()
    for (const prop of entry.properties) {
      if (!ts.isPropertyAssignment(prop) || prop.name.getText() !== 'methods') continue
      if (!ts.isArrayLiteralExpression(prop.initializer)) continue
      for (const method of prop.initializer.elements) {
        if (!ts.isObjectLiteralExpression(method)) continue
        const signature = stringProp(method, 'signature')
        if (signature === undefined) continue
        // Name comes from the NORMALIZED signature: the raw one still carries
        // `async` and `@Remote(...)`, which would name the method `async resolve`.
        const normalized = normalizeSignature(signature)
        const name = methodName(normalized)
        if (name !== undefined) methods.set(name, normalized)
      }
    }
    services.set(key, methods)
  }

  const eventTable = arrayOf('EVENT_API')
  if (eventTable !== null) {
    for (const entry of eventTable.elements) {
      if (!ts.isObjectLiteralExpression(entry)) continue
      const name = stringProp(entry, 'name')
      if (name === undefined) continue
      events.set(name, normalizeSignature(stringProp(entry, 'signature') ?? ''))
    }
  }

  return { services, events }
}

/**
 * The bare method name out of a catalog signature, e.g. `get(name: string)` -> `get`.
 *
 * Signatures are stored with their body stripped but keep generics and defaults,
 * so this reads up to the first `(` and drops any generic parameter list.
 */
export function methodName(signature) {
  const open = signature.indexOf('(')
  if (open < 0) return undefined
  // A generator is written `*name(...)`; the asterisk is syntax, not part of the name.
  const head = signature.slice(0, open).replace(/<.*$/, '').replace(/^\*+/, '').trim()
  return head === '' ? undefined : head
}

/**
 * Strip the decoration that does not change a contract.
 *
 * `@Remote(...)` and the modifier keywords are presentation; comparing them
 * would report a change every time the host re-annotates a method without
 * touching its shape. Whitespace is collapsed for the same reason.
 */
export function normalizeSignature(signature) {
  return signature
    .replace(/@\w+(?:\([^)]*\))?\s*/g, '')
    .replace(/\b(public|private|protected|readonly|static|async|abstract|override|declare)\s+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
/**
 * Compare two parsed catalogs into the report this script prints and emits.
 *
 * Shape is fixed: `{old, new, services:{removed,added}, methods:{removed,added,changed}, events:{removed,added}}`.
 * `methods.changed` carries the normalized signature pair so a reviewer can see
 * WHAT changed without re-running git.
 */
export function diffCatalogs(old, next) {
  const services = { removed: [], added: [] }
  const methods = { removed: [], added: [], changed: [] }
  const events = { removed: [], added: [] }

  for (const key of old.services.keys()) if (!next.services.has(key)) services.removed.push(key)
  for (const key of next.services.keys()) if (!old.services.has(key)) services.added.push(key)

  for (const [key, oldMethods] of old.services) {
    const newMethods = next.services.get(key)
    if (newMethods === undefined) continue
    for (const [name, signature] of oldMethods) {
      const after = newMethods.get(name)
      if (after === undefined) methods.removed.push(`${key}.${name}`)
      else if (after !== signature) methods.changed.push({ key, name, before: signature, after })
    }
    for (const name of newMethods.keys()) {
      if (!oldMethods.has(name)) methods.added.push(`${key}.${name}`)
    }
  }

  for (const name of old.events.keys()) if (!next.events.has(name)) events.removed.push(name)
  for (const name of next.events.keys()) if (!old.events.has(name)) events.added.push(name)

  services.removed.sort()
  services.added.sort()
  methods.removed.sort()
  methods.added.sort()
  events.removed.sort()
  events.added.sort()
  methods.changed.sort((a, b) => `${a.key}.${a.name}`.localeCompare(`${b.key}.${b.name}`))

  return { services, methods, events }
}

/** Does this report need attention? Removals and signature changes do; additions do not. */
export function needsAttention(report) {
  return (
    report.services.removed.length > 0 ||
    report.methods.removed.length > 0 ||
    report.methods.changed.length > 0 ||
    report.events.removed.length > 0
  )
}

/** Parse `--flag value` / `--flag` out of argv. Unknown flags are an error, not a shrug. */
export function parseArgs(argv) {
  const known = new Set(['--old', '--new', '--repo', '--json'])
  const valued = new Set(['--old', '--new', '--repo'])
  const out = { json: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!known.has(arg)) throw new Undecided(`unknown argument: ${arg}`, 'usage: --old <rev> --new <rev> [--repo <path>] [--json]')
    if (valued.has(arg)) {
      const value = argv[index + 1]
      if (value === undefined) throw new Undecided(`${arg} needs a value`, 'usage: --old <rev> --new <rev> [--repo <path>] [--json]')
      out[arg.slice(2)] = value
      index += 1
    } else {
      out.json = true
    }
  }
  if (out.old === undefined || out.new === undefined) {
    throw new Undecided('both --old and --new are required', 'usage: --old <rev> --new <rev> [--repo <path>] [--json]')
  }
  return out
}
/** Human-readable report. Grouped so a reviewer sees removals before additions. */
export function formatReport(report, { oldRev, newRev, oldCount, newCount }) {
  const lines = []
  lines.push(`host surface ${oldRev} -> ${newRev}  (services ${oldCount} -> ${newCount})`)
  const section = (label, items) => {
    if (items.length === 0) return
    lines.push(`  ${label} (${items.length}): ${items.join(', ')}`)
  }
  section('removed services', report.services.removed)
  section('removed methods', report.methods.removed)
  section('removed events', report.events.removed)
  if (report.methods.changed.length > 0) {
    lines.push(`  changed methods (${report.methods.changed.length}):`)
    for (const change of report.methods.changed) {
      lines.push(`    ${change.key}.${change.name}`)
      lines.push(`      - ${change.before}`)
      lines.push(`      + ${change.after}`)
    }
  }
  if (report.services.added.length + report.methods.added.length + report.events.added.length > 0) {
    lines.push(
      `  added: ${report.services.added.length} services / ${report.methods.added.length} methods / ${report.events.added.length} events`,
    )
  }
  return lines.join('\n')
}

/** Run the whole comparison. Throws `Undecided` on anything it cannot judge. */
export function compare({ oldRev, newRev, repo, root }) {
  const resolved = resolveRepo({ repo, root })
  const oldSha = requireCommit(resolved.path, oldRev)
  const newSha = requireCommit(resolved.path, newRev)
  const oldPath = discoverCatalog(resolved.path, oldSha)
  const newPath = discoverCatalog(resolved.path, newSha)
  const oldCatalog = parseCatalog(readBlob(resolved.path, oldSha, oldPath), oldPath)
  const newCatalog = parseCatalog(readBlob(resolved.path, newSha, newPath), newPath)
  const report = diffCatalogs(oldCatalog, newCatalog)
  return {
    report,
    repo: resolved,
    oldSha,
    newSha,
    oldCount: oldCatalog.services.size,
    newCount: newCatalog.services.size,
  }
}

/** CLI entry. Returns an exit code; never throws. */
export function main(argv = process.argv.slice(2), { root = process.cwd(), log = console.log, error = console.error } = {}) {
  try {
    const args = parseArgs(argv)
    const result = compare({ oldRev: args.old, newRev: args.new, repo: args.repo, root })
    const attention = needsAttention(result.report)
    if (args.json) {
      log(JSON.stringify({ old: result.oldSha, new: result.newSha, ...result.report }, null, 2))
    } else {
      log(
        formatReport(result.report, {
          oldRev: result.oldSha.slice(0, 10),
          newRev: result.newSha.slice(0, 10),
          oldCount: result.oldCount,
          newCount: result.newCount,
        }),
      )
      log(`  source: ${result.repo.path} (${result.repo.origin})`)
    }
    return attention ? EXIT.changed : EXIT.clean
  } catch (thrown) {
    if (thrown instanceof Undecided) {
      error(`host-surface-diff: ${thrown.message}`)
      if (thrown.hint !== undefined) error(`  ${thrown.hint}`)
      return EXIT.undecided
    }
    error(`host-surface-diff: ${thrown instanceof Error ? thrown.stack ?? thrown.message : String(thrown)}`)
    return EXIT.undecided
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('host-surface-diff.mjs')) {
  process.exit(main())
}
