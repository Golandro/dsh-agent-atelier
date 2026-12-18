# Agent Atelier

`dsh-agent-atelier` — an installable Cordis bundle that gives DeepSeek Harness a
user-facing **Agent layer**: `agent.md` documents defining an expert's persona,
model order, required tools and preset skills. The bundle discovers them (four
roots + bundled), serves them (`agentRegistry`, `aliasRegistry`, `agentProviders`,
`agentControl`, `agentAssembly`), and edits them through the sidebar panel 「智能体工坊」. It owns
session-start parameters — persona / model chain / tool filter / prompt assembly /
first message — and leaves runtime orchestration to native DSH: the atelier
prepares the summon, DSH runs it.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`Golandro/dsh-agent-atelier`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles, label strings equal to their names (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

multi-context layout: root `GLOSSARY.md` exists; `GLOSSARY-MAP.md` and per-context `GLOSSARY.md` files are created lazily on first need (see `docs/agents/domain.md`).

## Working rules

- **Symbols before text**: locate the symbol first (`list_symbols` /
  `find_symbol`), read content second. If no LSP tool is available, say so
  instead of silently falling back to prose search. A symbol that cannot be
  found is a semantic problem (name, scope, build, or index), not a cue to grep.
  Details: `.agents/rules/lsp-userguide.md`.
- **Interfaces live in source**: interface signatures and inline docs land in the
  contract layer; specs and tickets carry the decision summary and a module
  pointer, never a second copy of the signatures.
- **Docs move with code**: changing a capability domain's boundary, public entry,
  invariant, or document layout updates the matching README / module `AGENTS.md` /
  `docs/README.md` / ADR in the same commit. `docs/README.md` is the single explicit
  index of current normative docs and project skills; register new, moved, retired,
  and archived pages there. Module-level development guides live at
  `src/<domain>/AGENTS.md` and are created on demand — when the module is exposed by
  `package.json` exports or sees high-frequency development work — never
  batch-created for all domains. Project skills live at
  `.agents/skills/<name>/SKILL.md`; directory name equals frontmatter `name`, and
  `description` is required. Conventions:
  `docs/adr/0011-document-organization-and-reader-split.md`.
- **Fact-check primary sources first**: consult `docs/agents/harness-facts.md`
  before host-API, patch, or subagent fact-checks. It is a reference: grep the
  heading and read that section, never the whole file. A full read is reserved
  for deep-debugging a harness failure. Delegate with exact paths and a report
  template; an Explore snippet list is not a fact report, and repeating the
  dispatch is not progress.
- **Verify once**: `pnpm run check` runs the static guard, `tsc --noEmit`, and
  `vitest` in one pass; the pre-commit hook repeats the same three on commit.
  Do not re-run any of them by hand after a green `check` or before committing.
- **External sources stay external**: host source such as DSH lives under
  `$ProjectRoot/.vendor/` as a **real directory, never a symlink**, and is not
  committed. In a linked worktree, hardlink the main worktree's checkout, or
  omit `.vendor` when only the API contract matters. The path is a submodule
  gitlink (`update = none`: never run `submodule update`); materialize it with
  `node scripts/vendor-worktree.mjs [--root <worktree>]`. Constraints and
  platform differences: `docs/agents/harness-facts.md`.
- **Explicit waivers win**: when the user says not to re-check state, skip
  `git status` / `git log`; stage the named paths and proceed.
- **Attribution**: AI models and tools are not the responsible party. Commits
  carry project-style authorship only; no AI-brand attribution trailer
  (`Co-Authored-By` / `Generated with`). `.githooks/commit-msg` enforces this.

## Pointers

- **LSP rules** → `.agents/rules/lsp-userguide.md` — reach when using the
  agent-lsp skill family.
- **Domain terms** → `GLOSSARY.md` — reach when naming or challenging vocabulary
  (Agent vs subagent/teammate, alias, channel).
- **Decisions** → `docs/adr/` — reach before re-litigating structure (discovery
  shape, directory layout, layering).
- **Docs index & conventions** → `docs/README.md` — reach before adding or moving
  docs, or when changing module boundaries, public entries, or invariants.
- **Project skills** → `.agents/skills/` — reach when adding, editing, renaming, or
  removing a project skill; layout, frontmatter, index, links, and URL baselines are
  guarded, while the skill's knowledge content is not reviewed.
- **Spec & ticket archive** → `.scratch/agents-manager/` — `spec.md` holds the
  product consensus; new issues are tracked on GitHub.
- **Harness facts** → `docs/agents/harness-facts.md` — reach before host-API
  fact-checks, patch mechanics, subagent dispatch, or external DSH source reads.
  Select the section; do not read the file end to end.
- **Working agreements** → `README.md` — commands, the `pnpm run check`
  guardrail, install via `plugin_manager install_bundle` only.
