# Agent Atelier

**Agent Atelier**（智能体工坊）is an installable Cordis bundle that gives
DeepSeek Harness a user-facing **Agent layer**: `agent.md` documents defining an
expert's persona, model order, required tools and preset skills — discovered,
served as registry services, and edited through a sidebar panel. The bundle owns
session-start parameters (persona / model chain / tool filter / prompt assembly /
first message) and deliberately delegates runtime orchestration to native DSH.

## Start here

| Use Agent Atelier… | Quick start |
| --- | --- |
| as an installable DSH bundle | [DSH bundle](docs/guides/quick-starts/dsh-bundle.md) |
| as Cordis plugin rows in your own profile | [Cordis rows](docs/guides/quick-starts/cordis-rows.md) |
| from a Node.js ≥ 24 program | [Library API](docs/guides/quick-starts/library-api.md) |

New to the concepts? Read [Learn](docs/learn/README.md) in order. Task recipes live in [Guides](docs/guides/README.md); the full document index is [docs/README.md](docs/README.md).

## What it provides

| Item | Value |
| --- | --- |
| Package | `dsh-agent-atelier` |
| Bundle rows | `agent-atelier-core`, `agent-atelier-provider-fs`, `agent-atelier-assembly`, `agent-atelier-summon`, `agent-atelier-ui` (`cordis.patch.yml`) |
| Services | `agentRegistry` · `aliasRegistry` · `agentProviders` · `agentControl` · `agentAssembly` |
| Control routes | 17 条：读面 / 资源 `state` · `registry-view` · `prompt-lineage` · `aliases` · `findings` · `assemblies` · `registry-layers` · `agents`（prefix：集合 / 详情 / `document` / `chain-report` / `prompt-previews` / `chunks/<slot>`）· `models`（prefix）· `DELETE cache`；旧动作路由 `compose` · `chain` · `plan` · `commit` · `registry` · `invalidate` · `prompt-preview` 保留为兼容 alias（完整清单见 `CONTROL_ROUTE_PATHS`） |
| GUI panel | sidebar 「智能体工坊」, id `agent-atelier`, order 5 |
| Agent document | `<root>/<agent-name>/<agent-name>.agent.md` (ADR-0002) |
| Discovery roots | `.dsh/agents`, `.agents/agents` (project) · `$DSH_HOME/agents`, `$DSH_AGENTS_HOME/agents` (user) · bundled — low rank wins |
| Model registry | `registry.yaml`, workspace layer over global: `models:` real entries (`provider`/`model`/`sysPrompt`/`available`), `aliases:` pure pointers, built-in `dsh-default` |

`agentRegistry` is deliberately **not** named `agents`: the host already owns
`ctx.agents`, and a bundle must not shadow a native service.

### Row config compatibility

The package root (`main` → `apply`) is a supported entry, not an internal one.
Only a **bare-name** row reaches it: the subpath entries (`/core`, `/assembly`,
`/summon`, `/providers/fs`) each resolve to their own module and call that
module's `apply`, so the row config never selects between them.

| Loader row | `config` | Mounts |
| --- | --- | --- |
| bare package name | `{ role: 'ui-host' }` | only the `/agent-atelier/*` control routes (the client module scanner only treats a bare-name row as a client source, so this row must stay bare) |
| bare package name | omitted / `{}` | the all-in-one entry: core + assembly + summon + providers |

Omitting the config is the compatibility promise: a single-row consumer that
mounts this package by name keeps working. Nothing in this repo's own
`cordis.patch.yml` relies on it — that patch uses the subpath rows plus a
`role: 'ui-host'` bare row — so the promise is to external consumers, not to a
consumer you can grep for here. `role` accepts **only** `'ui-host'`; any other
value is not a mode. (Until 簇 M the type also listed `'all'`, which nothing
ever passed and which behaved exactly like omitting the field.)

## Commands

```bash not-code
pnpm run build      # tsc + client bundles -> lib/ (must exist before install)
pnpm test           # vitest run (minimal reporter; skips test/script)
pnpm run test:hook  # vitest run --reporter=minimal (what the pre-commit hook runs; skips test/script)
pnpm run test:summary # vitest run with a one-line success summary (what pnpm run check runs; skips test/script)
pnpm run test:script # vitest run --config vitest.script.config.ts (script suites only; CI/explicit runs)
pnpm run check      # static guardrail + typecheck + tests (also the pre-commit hook)
pnpm run bench:digest # independent prompt-digest benchmark (not part of check)
node scripts/check.mjs --scratch             # also look for leftover probe dirs (.probe/)
node scripts/vendor-worktree.mjs --help      # usage, --switch and tiers
node scripts/vendor-worktree.mjs --dry-run   # show what the DSH source checkout would do
node scripts/pnpm-worktree.mjs status        # inspect pnpm store ownership across worktrees
node scripts/pnpm-worktree.mjs sync          # ensure node_modules uses the allowed store (A or local fallback)
node scripts/backup-workspace.mjs --dry-run  # recursive backup plan; excludes node_modules, pnpm stores, temp dirs, .vendor
```

`pnpm run check` is the whole verification: it runs the static guard, `tsc --noEmit`,
and vitest in one pass. The static guard prints one counts line (`node scripts/check.mjs`
shows per-step detail), and passing tests collapse to one `vitest: Test Files ... · Tests ...`
summary line; failures print the full captured log. The pre-commit hook runs the
same three, so a green `check` needs no hand re-run and no extra pass before
committing.

`test/script/` holds the suites for `scripts/*.mjs`. They spawn git/node fixtures
and inherit the caller's Git environment, so `pnpm test`, `test:hook`,
`test:summary`, `pnpm run check`, and the pre-commit hook all skip them. Run them
explicitly with `pnpm run test:script` — intended for CI or a clean shell, never
for a git hook.

The static guard runs `self-test` plus the steps defined in
`scripts/checklist/steps.mjs` (including the doc guards and anchors).
Guard baselines live in `scripts/checklist/<guard>-baseline.json`; rewrite one
only with its `node scripts/check.mjs --write-<guard>-baseline` command and
commit it with the change that moved it (SOP: [`docs/README.md`](docs/README.md)).
The probe-directory
sweep (`.probe/`, hidden by `.gitignore`) is **opt-in**: `node scripts/check.mjs --scratch`, or
`node scripts/check.mjs --hook --scratch` inside the hook. It is off by default —
including under `--hook` — because keeping a probe directory locally is normal
working state, and the main-branch series' guardrail must not go red over it.
That is a scoping choice, not a downgrade: the sweep is still the only thing that
sees those directories, and it runs whenever you ask. Skipped, the guard says so
(`scratch 未启用…`) rather than reporting a pass for a check it never ran.

Commit messages are checked by `.githooks/commit-msg`: no AI-brand attribution
trailers (`Co-Authored-By` / `Generated with`); AI models and tools are not
responsible parties.

The installed plugin loads `lib/`, so **re-run `pnpm run build` after any change
under `src/`** — the profile links this directory, it does not rebuild it. Wire
the hook once per clone: `git config core.hooksPath .githooks`. The test stage
buffers vitest: one line on success, the full log on failure.

## Reading the DSH source (vendor checkout)

The LSP host resolves every queried path through `realpath` and rejects anything
outside the session workspace. Separately, git >= 2.46 refuses to run `status` at
all when a submodule path is a **symlink**, wherever it points, and upstream ships
no switch for it. So `.vendor/deepseek-harness` must be a **real directory in every
workspace** that runs either one. It does not have to be a git checkout: git only
inspects the path type, not the contents.

Keep the canonical checkout outside the workspace — several working directories
can share it, it stays read-only by default, and it is reusable for secondary
development. Materialize the in-workspace copy with the script:

```bash not-code
node scripts/vendor-worktree.mjs --help              # usage, flags and examples
node scripts/vendor-worktree.mjs --dry-run           # probe only; touches nothing
node scripts/vendor-worktree.mjs                     # create or repair this workspace
node scripts/vendor-worktree.mjs --root <worktree>   # repair another worktree
node scripts/vendor-worktree.mjs --switch <tag|commit> # move the pin and re-materialize (downgrade needs --force)
```

### Four tiers, cheapest first

| Tier | Command | Disk | When |
|---|---|---|---|
| Hardlink farm | *(default)* | **0** — shared inodes, ~2 s | Reading DSH source, LSP — **only when the source is already at the pin** |
| No checkout | *(do nothing)* | 0 | Only `check` / API contract — anchors fall back to `$DSH_SOURCE` |
| Shared clone | *(automatic fallback)* | ~232 MB, gitdir a few MB | Source repo is read-only, or sits on another commit |
| Independent copy | `--copy` | ~232 MB | Editing DSH source (disk cost) |

A linked worktree usually needs the farm, not its own clone. The farm drops the
`.git` pointer: two checkouts sharing one git directory would share one index and
fight over lock files, and nothing here reads the vendor git dir. Writes through a
farm reach the canonical checkout (hardlinks share content until rewritten), so
treat vendor as read-only source — use `--copy` to modify it.

**A farm is only valid at the pin.** It reproduces its source byte for byte, so
farming a source that sits on another commit materializes the wrong tree while the
index claims the pin. The script therefore records the checked-out commit in
`.dsh-vendor-pin` inside the materialized tree (a farm inherits it through the
hardlink) and re-materializes when it no longer matches.

**The shared clone is the only tier that works against a read-only source.** When
the canonical checkout lives on a read-only mount, `git worktree add` cannot create
`.git/worktrees/<name>` and an in-place `checkout` cannot take `index.lock` — both
fail. `git clone --shared` writes only inside the workspace and borrows the source's
objects through `objects/info/alternates`, so the gitdir costs a few MB instead of
the full history. The trade-off is a real dependency: if the source repository is
pruned or deleted, this checkout loses the objects it does not own. Pass
`--worktree` to force a registered `git worktree` instead (needs a writable source).

The script probes before it acts and is safe to re-run:

- an existing checkout is **reused**, never cloned again — `--source`, `$DSH_SOURCE`,
  this project's managed clone under `$DSH_HOME/.$ProjectName/vendor/`, then the
  historical default checkout outside the workspace;
- an already-correct farm or checkout (at the pin) is reported and left untouched,
  while a stale one is re-materialized;
- a legacy symlink is replaced by a real directory (only the link is removed);
- the empty directory git creates for a fresh clone is filled in place;
- a directory holding unrelated files is refused, not overwritten;
- a stale tree is replaced without `--rebuild` (that is the point of the pin), and
  `--dry-run` reports every deletion first;
- only `--clone` reaches the network, and it clones **outside** the workspace.

It also links the source's `node_modules` into the worktree, because a worktree
holds only version-controlled files. LSP needs the checkout to be a project root
(the directory holding `tsconfig.json`), not an ancestor of one.

On Windows the farm is built from per-file links, because NTFS has no directory
hardlinks; a reparse point is symlink-shaped and still fails both gates.
Cross-volume links fail with `EXDEV` — use `--copy` there.

### The pin is tracked; the content is not

`.vendor/deepseek-harness` is a **submodule gitlink** in this repository's index,
so a clone knows exactly which commit the LSP is supposed to see:

```text not-code
160000 22a53e17f6... .vendor/deepseek-harness   # dsh-v0.3.0-rc.4
```

`.gitmodules` pairs it with `update = none`, which makes `git submodule
update --init` a no-op — nobody silently clones 200 MB, and the working tree is
never rewritten under a running session. `ignore = untracked` keeps `git status`
clean despite the `node_modules` link inside.

A fresh clone therefore gets an **empty** `.vendor/deepseek-harness` directory.
Run the script: it reads the pinned commit from the index and materializes it from
whatever local checkout it finds — hardlinked from the main worktree's copy when
that copy is already at the pin, otherwise a shared clone. `--ref` overrides the
pin. If the local checkout does not contain the pinned commit (a newer pin than
your checkout), the script says so and falls back to that checkout's `HEAD` rather
than failing.

Because `.gitignore` ignores `.vendor/*` and un-ignores this one path, bumping
the pin is an ordinary `git add .vendor/deepseek-harness` — no `-f` required. The
content never needs to be checked out first: record the new commit in the index
and let the script materialize it.

**Switching the pin.** `--switch <tag|commit>` resolves the ref in the canonical
checkout, verifies it carries the DSH `packages/` tree, refuses to move to an
ancestor of the current pin (a downgrade) unless `--force` is passed, updates the
index gitlink, and re-materializes the checkout; if materialization fails, the
index pin is restored. `--dry-run` reports the switch without touching the pin or
files. `--help` prints the full option list and examples.

**Bumping the pin against a read-only source.** When the canonical checkout is on
a read-only mount, nothing can be checked out *in* it and no worktree can be
registered from it, so use `--switch`, or perform the equivalent manual steps:

```sh not-code
# preferred: move the pin and re-materialize (downgrades need --force)
node scripts/vendor-worktree.mjs --switch <tag|commit>
# manual equivalent: point the index at the new commit (this IS the pin —
# content is not tracked), then re-materialize this worktree from that pin
git update-index --cacheinfo 160000,<new-commit>,.vendor/deepseek-harness
node scripts/vendor-worktree.mjs
# verify
git submodule status          # should print the new commit, no leading '-' or '+'
cat .vendor/deepseek-harness/.dsh-vendor-pin
```

Materialization detects that the existing tree (or the farm source it would copy)
is not at the pin and falls back to a shared clone. Every other worktree refreshes
itself the same way on its next `node scripts/vendor-worktree.mjs`; until it does,
its `.vendor` keeps the commit it was built from, which the marker makes explicit.

## pnpm store in linked worktrees

`pnpm-workspace.yaml` sets `storeDir: ${DSH_PNPM_STORE_DIR:-.pnpm/store}`. The canonical store is
`<main>/.pnpm/store` (pnpm resolves it to `.../v11`); when the main store is not writable from the
current session, `scripts/pnpm-worktree.mjs` falls back to `<worktree>/.pnpm/store` inside that
worktree's workspace and never to the global `~` store. `.pnpm/README.md` is tracked so the `.pnpm`
directory exists in every checkout; its other contents are ignored. Do not use the retired
`--store-dir "$PWD/.pnpm-store"` workaround.

```bash not-code
node scripts/pnpm-worktree.mjs status [--all] [--json]
node scripts/pnpm-worktree.mjs sync [--root <worktree>] [--relink] [--require-main-store]
node scripts/pnpm-worktree.mjs migrate --dry-run
node scripts/pnpm-worktree.mjs migrate --apply [--adopt-store <legacy-store-root>] [--prune-legacy]
node scripts/pnpm-worktree.mjs run -- install --no-frozen-lockfile
```

- `sync` probes a real write + hardlink from the target worktree, chooses the main store when
  that probe passes and the local fallback otherwise, backs up `node_modules` (or unlinks a
  `node_modules` symlink only), runs `pnpm install --frozen-lockfile`, verifies the recorded
  `storeDir`, and rolls back on failure. A valid state is left untouched; `--relink` forces a
  rebuild with the chosen store, and `--require-main-store` refuses fallback.
- `migrate` defaults to a dry run. `--apply` repairs the current mess: store ownership and
  cross-worktree references, `node_modules` symlinks, and legacy `.pnpm-store` directories.
  `--adopt-store <legacy-store-root>` moves an existing populated store into `<main>/.pnpm/store`
  (refuses a non-empty canonical store); `--prune-legacy` deletes only confirmed unreferenced
  legacy/local store directories after every worktree passes. `--install-missing` also installs
  worktrees with no `node_modules`.
- Host extension point: to make the main store writable in linked-worktree sessions, grant
  `<main>/.pnpm` as an extra writable root in DSH (`additionalWritableRoots` or a Host plugin
  calling `ctx.sandboxPolicy.registerWritableRoot`). The script only probes and falls back; it
  never grants itself permission. Windows process confinement ignores extra roots, so local
  fallback applies there.

## Installing into the profile

Never edit the profile's `package.json` or `cordis.patch.yml` by hand, and never
run a package manager inside the profile directory. Build first, then go through
the harness tool:

```text not-code
plugin_manager { action: "install_bundle", target: "<absolute path of this repo>" }
plugin_manager { action: "remove_bundle",  target: "dsh-agent-atelier" }
```

## Status & pointers

Delivered: agent discovery + `agentRegistry` (01), alias/model registry (02),
provider sub-plugin (18), control core + HTTP wiring + sidebar editor
(11/12/05), model resolution (03), prompt assembly planner + compat
registration (04), catalog injection (06), and the `summon_agent` entry +
native-entry replacement (07 — unit, fake-host, and in-process real-host
acceptance: persona/order/shadowing, tool masking, keepNative restore,
disposer reload, chain-exhausted isError, real local child composition).
The failure ledger (07b — in-memory recorder, both runtime legs, and session-path
consumption: terminal-request vs attempt semantics, request-level rate-limit
streak, UNKNOWN not accounted) is in; a profile install is now only a release
smoke. Issues and specs live in GitHub Issues
([Golandro/dsh-agent-atelier](https://github.com/Golandro/dsh-agent-atelier/issues);
overview map: [#1](https://github.com/Golandro/dsh-agent-atelier/issues/1)).
`.scratch/agents-manager/` is the pre-migration archive — historical context
only, not tracked. Domain terms in `GLOSSARY.md`, decisions in `docs/adr/`.
