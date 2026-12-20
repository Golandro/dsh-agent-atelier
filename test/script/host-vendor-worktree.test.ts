/**
 * Tests for `scripts/vendor-worktree.mjs`.
 *
 * The `test/script/` directory keeps this out of `tsconfig.json` and out of the
 * default vitest run: the module under test is plain `.mjs` with no type
 * declarations, and these suites spawn git/node fixtures that depend on the
 * caller's environment. Run them explicitly with `pnpm run test:script`.
 */
import { spawnSync } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { HELP_TEXT, isAncestor, isDowngrade, parseArgs, resolveCommit } from '../../scripts/vendor-worktree.mjs'

const SCRIPT = fileURLToPath(new URL('../../scripts/vendor-worktree.mjs', import.meta.url))

let tempRoot: string
let emptyConfig: string

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'dsh-vendor-wt-'))
  emptyConfig = join(tempRoot, 'empty.gitconfig')
  writeFileSync(emptyConfig, '')
})

afterEach(() => {
  rmSync(tempRoot, { recursive: true, force: true })
})

function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_CONFIG_GLOBAL = emptyConfig
  return env
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv() }).trim()
}

function initRepo(path: string): void {
  mkdirSync(path, { recursive: true })
  git(path, ['init', '-b', 'main'])
  git(path, ['config', 'user.name', 'Test'])
  git(path, ['config', 'user.email', 'test@example.com'])
}

function commitFile(repo: string, file: string, content: string, message: string): string {
  const destination = join(repo, file)
  mkdirSync(dirname(destination), { recursive: true })
  writeFileSync(destination, content)
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-m', message])
  return git(repo, ['rev-parse', 'HEAD'])
}

function createFixture() {
  const source = join(tempRoot, 'source')
  initRepo(source)
  const older = commitFile(source, 'packages/example/index.js', 'export const v = 1\n', 'rc.1')
  git(source, ['tag', 'dsh-v0.3.0-rc.1'])
  const newer = commitFile(source, 'packages/example/index.js', 'export const v = 2\n', 'rc.2')
  git(source, ['tag', 'dsh-v0.3.0-rc.2'])

  const workspace = join(tempRoot, 'workspace')
  initRepo(workspace)
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({ name: 'vendor-switch-fixture', private: true }))
  writeFileSync(join(workspace, '.gitignore'), '.vendor/*\n!.vendor/deepseek-harness\n')
  writeFileSync(
    join(workspace, '.gitmodules'),
    '[submodule \".vendor/deepseek-harness\"]\n\tpath = .vendor/deepseek-harness\n\turl = https://example.invalid/dsh.git\n\tupdate = none\n\tignore = untracked\n',
  )
  git(workspace, ['add', 'package.json', '.gitignore', '.gitmodules'])
  git(workspace, ['commit', '-m', 'init'])
  mkdirSync(join(workspace, '.vendor', 'deepseek-harness'), { recursive: true })
  git(workspace, ['update-index', '--add', '--cacheinfo', `160000,${older},.vendor/deepseek-harness`])
  git(workspace, ['commit', '-m', 'pin rc.1'])
  return { source, workspace, older, newer }
}

function runCli(root: string, source: string, args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, '--root', root, '--source', source, ...args], {
    encoding: 'utf8',
    env: gitEnv(),
  })
}

function pinOf(workspace: string): string {
  const stage = git(workspace, ['ls-files', '--stage', '--', '.vendor/deepseek-harness'])
  const match = /^160000 ([0-9a-f]{40}) /.exec(stage)
  if (match === null) throw new Error(`no gitlink pin in: ${stage}`)
  return match[1]!
}

function markerOf(workspace: string): string {
  return readFileSync(join(workspace, '.vendor', 'deepseek-harness', '.dsh-vendor-pin'), 'utf8').trim()
}

function vendorHead(workspace: string): string {
  return git(join(workspace, '.vendor', 'deepseek-harness'), ['rev-parse', 'HEAD'])
}

describe('parseArgs', () => {
  it('parses --switch with space and equals forms', () => {
    expect(parseArgs(['--switch', 'dsh-v0.3.0-rc.4'])).toMatchObject({
      switchRef: 'dsh-v0.3.0-rc.4',
      force: false,
      help: false,
    })
    expect(parseArgs(['--switch=abc123', '--force', '--dry-run'])).toMatchObject({
      switchRef: 'abc123',
      force: true,
      dryRun: true,
    })
  })

  it('parses the pre-existing flags unchanged', () => {
    expect(parseArgs(['--root', 'w', '--source', 's', '--ref', 'HEAD', '--copy', '--rebuild', '--clone', '--worktree'])).toMatchObject({
      root: 'w',
      source: 's',
      ref: 'HEAD',
      copy: true,
      rebuild: true,
      clone: true,
      worktree: true,
    })
  })

  it('returns help for --help and -h', () => {
    expect(parseArgs(['--help']).help).toBe(true)
    expect(parseArgs(['-h']).help).toBe(true)
  })

  it('rejects unknown flags, missing values and contradictory combinations', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(/unknown argument/)
    expect(() => parseArgs(['--switch'])).toThrow(/requires a value/)
    expect(() => parseArgs(['--force'])).toThrow(/only valid with --switch/)
    expect(() => parseArgs(['--switch', 'a', '--ref', 'b'])).toThrow(/cannot be combined/)
    expect(() => parseArgs(['--dry-run=yes'])).toThrow(/does not take a value/)
  })
})

describe('resolveCommit and isDowngrade', () => {
  it('resolves tags and rejects unknown or option-like refs', () => {
    const { source, older, newer } = createFixture()
    expect(resolveCommit(source, 'dsh-v0.3.0-rc.1')).toBe(older)
    expect(resolveCommit(source, newer)).toBe(newer)
    expect(resolveCommit(source, 'missing-tag')).toBeUndefined()
    expect(resolveCommit(source, '--help')).toBeUndefined()
  })

  it('detects an ancestor as a downgrade but not an upgrade', () => {
    const { source, older, newer } = createFixture()
    expect(isAncestor(source, older, newer)).toBe(true)
    expect(isAncestor(source, newer, older)).toBe(false)
    expect(isDowngrade(source, newer, older)).toBe(true)
    expect(isDowngrade(source, older, newer)).toBe(false)
    expect(isDowngrade(source, older, older)).toBe(false)
  })
})

describe('CLI help', () => {
  it('prints help and exits 0 for --help and -h', () => {
    for (const flag of ['--help', '-h']) {
      const run = spawnSync(process.execPath, [SCRIPT, flag], { encoding: 'utf8', env: gitEnv() })
      expect(run.status).toBe(0)
      expect(run.stdout).toContain('--switch <tag|commit>')
      expect(run.stdout).toContain('--force')
      expect(run.stdout).toBe(HELP_TEXT + '\n')
    }
  })
})

describe('--switch', () => {
  it('updates the pin and materialized tree, refuses downgrades, and accepts --force', () => {
    const { source, workspace, older, newer } = createFixture()

    const initial = runCli(workspace, source, [])
    expect(initial.status, initial.stderr).toBe(0)
    expect(pinOf(workspace)).toBe(older)
    expect(markerOf(workspace)).toBe(older)
    expect(vendorHead(workspace)).toBe(older)

    const upgrade = runCli(workspace, source, ['--switch', 'dsh-v0.3.0-rc.2'])
    expect(upgrade.status, upgrade.stderr).toBe(0)
    expect(upgrade.stdout).toContain('switched pin')
    expect(pinOf(workspace)).toBe(newer)
    expect(markerOf(workspace)).toBe(newer)
    expect(vendorHead(workspace)).toBe(newer)

    const downgrade = runCli(workspace, source, ['--switch', 'dsh-v0.3.0-rc.1'])
    expect(downgrade.status).toBe(1)
    expect(downgrade.stderr).toMatch(/downgrade/)
    expect(downgrade.stderr).toMatch(/--force/)
    expect(pinOf(workspace)).toBe(newer)
    expect(markerOf(workspace)).toBe(newer)
    expect(vendorHead(workspace)).toBe(newer)

    const forced = runCli(workspace, source, ['--switch', 'dsh-v0.3.0-rc.1', '--force'])
    expect(forced.status, forced.stderr).toBe(0)
    expect(forced.stdout).toContain('allowing downgrade')
    expect(pinOf(workspace)).toBe(older)
    expect(markerOf(workspace)).toBe(older)
    expect(vendorHead(workspace)).toBe(older)
  })

  it('changes nothing on an unknown ref', () => {
    const { source, workspace, older } = createFixture()
    const initial = runCli(workspace, source, [])
    expect(initial.status, initial.stderr).toBe(0)

    const failed = runCli(workspace, source, ['--switch', 'no-such-tag'])
    expect(failed.status).toBe(1)
    expect(failed.stderr).toMatch(/cannot resolve --switch no-such-tag/)
    expect(pinOf(workspace)).toBe(older)
    expect(markerOf(workspace)).toBe(older)
    expect(vendorHead(workspace)).toBe(older)
  })

  it('honors --dry-run by leaving the pin and tree untouched', () => {
    const { source, workspace, older } = createFixture()
    const initial = runCli(workspace, source, [])
    expect(initial.status, initial.stderr).toBe(0)

    const planned = runCli(workspace, source, ['--switch', 'dsh-v0.3.0-rc.2', '--dry-run'])
    expect(planned.status, planned.stderr).toBe(0)
    expect(planned.stdout).toContain('[dry-run] would switch pin')
    expect(pinOf(workspace)).toBe(older)
    expect(markerOf(workspace)).toBe(older)
    expect(vendorHead(workspace)).toBe(older)
  })
})
