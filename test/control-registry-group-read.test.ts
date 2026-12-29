import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createGenericPolicyManager } from '../src/control/model-group/index.ts'
import { createPolicyManagers } from '../src/control/policy-management/index.ts'
import { MANAGEMENT_API_VERSION } from '../src/contract/index.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { ManagementDiagnostic, PolicyManager, ResourceOwner } from '../src/contract/index.ts'

const PROJECT = '/gr-proj'
const HOME = '/gr-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const USER_AGENTS = join(HOME, 'agents')
const PROJECT_REGISTRY = join(AGENTS, 'registry.yaml')
const USER_REGISTRY = join(USER_AGENTS, 'registry.yaml')
const PROJECT_STATE = join(AGENTS, 'model-groups.yaml')
const USER_STATE = join(USER_AGENTS, 'model-groups.yaml')

const PROJECT_REGISTRY_TEXT = [
  'models:',
  '  chat: { provider: openai, model: gpt-5, modelGroup: family }',
  '  fallback: { provider: openai, model: gpt-4o-mini, modelGroup: family }',
  '  single: { provider: openai, model: solo }',
  '  off: { provider: p, model: m, modelGroup: team, available: false }',
  '  member: { provider: p, model: m2, modelGroup: team }',
].join('\n')

const USER_REGISTRY_TEXT = [
  'models:',
  '  user-only: { provider: u, model: um, modelGroup: user-group }',
].join('\n')

const PROJECT_STATE_TEXT = [
  'groups:',
  '  "family": {"mode":"custom","active":["fallback","ghost"]}',
  '  "team": {"mode":"none"}',
  '  "orphan": {"mode":"custom","active":["chat","ghost"]}',
  '',
].join('\n')

const USER_STATE_TEXT = [
  'groups:',
  '  "user-group": {"mode":"none"}',
  '',
].join('\n')

function baseFiles(): Record<string, string> {
  return {
    [join(PROJECT, '.git')]: '',
    [PROJECT_REGISTRY]: PROJECT_REGISTRY_TEXT,
    [USER_REGISTRY]: USER_REGISTRY_TEXT,
    [PROJECT_STATE]: PROJECT_STATE_TEXT,
    [USER_STATE]: USER_STATE_TEXT,
  }
}

function createCore(overrides: Parameters<typeof createInMemoryControlCore>[0] = {}) {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: baseFiles(),
    readDefaultPair: () => ({ provider: 'default-vendor', model: 'default-model' }),
    ...overrides,
  })
}

function codes(diagnostics: readonly ManagementDiagnostic[]): readonly string[] {
  return diagnostics.map((diagnostic) => diagnostic.code)
}

describe('RegistryView model group selection read face', () => {
  it('returns members E, activeMembers A, selection, management, source pointers and diagnostics for model groups only', async () => {
    const core = createCore()
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const aliasView = await core.registryView({ space: 'merged', kind: 'alias' })
    expect('groups' in aliasView).toBe(false)
    expect('diagnostics' in aliasView).toBe(false)

    const groups = view.groups ?? {}
    expect(Object.keys(groups)).toEqual(['dsh-default', 'family', 'single', 'team', 'user-group'])

    const family = groups.family
    expect(family?.members.map((member) => member.name)).toEqual(['chat', 'fallback'])
    expect(family?.activeMembers).toEqual(['fallback'])
    expect(family?.members.map((member) => [member.name, member.active])).toEqual([
      ['chat', false],
      ['fallback', true],
    ])
    expect(family?.selection).toEqual({
      mode: 'custom',
      configured: true,
      active: ['fallback', 'ghost'],
    })
    expect(family?.management).toEqual({ kind: 'generic', status: 'linked' })
    expect(family?.selectionSource).toEqual({
      managerId: 'generic',
      layer: 'project-dsh',
      source: 'project-dsh',
      path: PROJECT_STATE,
    })
    expect(codes(family?.diagnostics ?? [])).toEqual(['stale-active-entry'])
    expect(family?.diagnostics[0]).toMatchObject({ code: 'stale-active-entry', groupKey: 'family', entry: 'ghost' })
    expect(JSON.stringify(family)).not.toMatch(/[\u4e00-\u9fff]/)

    const team = groups.team
    expect(team?.members.map((member) => member.name)).toEqual(['member', 'off'])
    expect(team?.activeMembers).toEqual([])
    expect(team?.selection).toEqual({ mode: 'none', configured: true })
    expect('active' in (team?.selection ?? {})).toBe(false)
    expect(team?.management).toEqual({ kind: 'generic', status: 'linked' })
    expect(team?.members.every((member) => member.active === false)).toBe(true)
    expect(team?.diagnostics).toEqual([])

    const single = groups.single
    expect(single?.activeMembers).toEqual(['single'])
    expect(single?.selection).toEqual({ mode: 'all', configured: false })
    expect(single?.selectionSource).toEqual({ managerId: 'generic' })
    expect(single?.management).toEqual({ kind: 'generic', status: 'linked' })
    expect(single?.diagnostics).toEqual([])

    const builtIn = groups['dsh-default']
    expect(builtIn?.members.map((member) => [member.name, member.readOnly, member.active])).toEqual([
      ['dsh-default', true, true],
    ])
    expect(builtIn?.activeMembers).toEqual(['dsh-default'])
    expect(builtIn?.selection).toEqual({ mode: 'all', configured: false })

    const orphanGroup = groups.orphan
    expect(orphanGroup).toBeUndefined()
    expect(Object.values(groups).every((group) => group.members.length > 0)).toBe(true)
    expect(view.diagnostics?.some((diagnostic) => diagnostic.code === 'orphan-group-record' && diagnostic.groupKey === 'orphan')).toBe(true)
    expect(view.diagnostics?.filter((diagnostic) => diagnostic.code === 'stale-active-entry' && diagnostic.groupKey === 'orphan').map((diagnostic) => diagnostic.entry)).toEqual(['chat', 'ghost'])
    expect(view.diagnostics?.some((diagnostic) => diagnostic.groupKey === 'orphan' && diagnostic.code === 'empty-group')).toBe(true)
  })

  it('keeps group facts whole across space narrowing and query filtering/sorting without changing counts', async () => {
    const core = createCore()
    const merged = await core.registryView({ space: 'merged', kind: 'model' })
    const project = await core.registryView({ space: 'project', kind: 'model' })
    const user = await core.registryView({ space: 'user', kind: 'model' })
    const filtered = await core.registryView({ space: 'merged', kind: 'model', text: 'chat', onlyIssues: true, sort: 'refs', direction: 'desc' })

    expect(project.groups?.family?.members.map((member) => [member.name, member.editable])).toEqual([
      ['chat', true],
      ['fallback', true],
    ])
    expect(user.groups?.family?.members.map((member) => [member.name, member.editable])).toEqual([
      ['chat', false],
      ['fallback', false],
    ])
    expect(project.groups?.['user-group']?.members.map((member) => [member.name, member.editable])).toEqual([['user-only', false]])
    expect(user.groups?.['user-group']?.members.map((member) => [member.name, member.editable])).toEqual([['user-only', true]])

    const factsSignature = (view: typeof merged) => Object.fromEntries(
      Object.entries(view.groups ?? {}).map(([key, group]) => [key, {
        members: group.members.map((member) => member.name),
        activeMembers: group.activeMembers,
        selection: group.selection,
        management: group.management,
        selectionSource: group.selectionSource,
        diagnostics: group.diagnostics,
      }]),
    )
    expect(factsSignature(project)).toEqual(factsSignature(merged))
    expect(factsSignature(user)).toEqual(factsSignature(merged))
    expect(user.groups?.['user-group']?.selection).toEqual({ mode: 'none', configured: true })
    expect(user.groups?.['user-group']?.activeMembers).toEqual([])
    expect(user.groups?.['user-group']?.selectionSource).toEqual({
      managerId: 'generic',
      layer: 'user-dsh',
      source: 'user-dsh',
      path: USER_STATE,
    })
    expect(filtered.groups).toEqual(merged.groups)
    expect(filtered.diagnostics).toEqual(merged.diagnostics)
    expect(filtered.counts.total).toBe(merged.counts.total)
    expect(filtered.counts.spaces).toEqual(merged.counts.spaces)
    expect(filtered.counts.visible).toBeLessThan(merged.counts.visible)
  })

  it('never silently falls back to the default when group state is corrupt', async () => {
    const files = baseFiles()
    delete files[PROJECT_STATE]
    files[USER_STATE] = 'groups:\n  "family": {"mode":"bogus"}\n'
    const core = createCore({ files })
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const family = view.groups?.family
    expect(family?.selection).toEqual({ configured: false })
    expect('mode' in (family?.selection ?? {})).toBe(false)
    expect('active' in (family?.selection ?? {})).toBe(false)
    expect(family?.activeMembers).toEqual([])
    expect(family?.members.every((member) => member.active === false)).toBe(true)
    expect(family?.management).toEqual({ kind: 'generic', status: 'linked' })
    expect(codes(family?.diagnostics ?? [])).toContain('corrupt-group-state')
    expect(codes(family?.diagnostics ?? [])).not.toContain('unlinked-owner')
    expect(view.diagnostics?.map((diagnostic) => diagnostic.code)).toContain('corrupt-group-state')
  })

  it('reports manager read failures distinctly from corrupt state and unlinked ownership', async () => {
    const core = createCore({
      policyManagers: (fileSystem) => {
        const base = createGenericPolicyManager({ fileSystem })
        const failing: PolicyManager = {
          ...base,
          readGroupSelection: async () => { throw new Error('read failed') },
        }
        return createPolicyManagers(failing)
      },
    })
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const family = view.groups?.family
    expect(family?.selection).toEqual({ configured: false })
    expect(family?.activeMembers).toEqual([])
    expect(codes(family?.diagnostics ?? [])).toContain('manager-failure')
    expect(codes(family?.diagnostics ?? [])).not.toContain('corrupt-group-state')
    expect(codes(family?.diagnostics ?? [])).not.toContain('unlinked-owner')
    expect(family?.management).toEqual({ kind: 'generic', status: 'linked' })
  })

  it('derives unlinked ownership from provider references without falling back to the generic manager or default', async () => {
    const owner: ResourceOwner = { ownerKind: 'provider', ref: { id: 'gone', apiVersion: MANAGEMENT_API_VERSION } }
    const core = createCore({
      groupSelectionOwner: (groupKey) => (groupKey === 'family' ? owner : undefined),
    })
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const family = view.groups?.family
    expect(family?.selection).toEqual({ configured: false })
    expect('mode' in (family?.selection ?? {})).toBe(false)
    expect(family?.activeMembers).toEqual([])
    expect(family?.members.every((member) => member.active === false)).toBe(true)
    expect(family?.management).toEqual({
      kind: 'provider',
      status: 'unlinked',
      reference: { id: 'gone', apiVersion: MANAGEMENT_API_VERSION },
      unlinkedCause: 'manager-unregistered',
    })
    expect(family?.diagnostics).toContainEqual(expect.objectContaining({
      code: 'unlinked-owner',
      groupKey: 'family',
      unlinkedCause: 'manager-unregistered',
    }))
    expect(family?.selectionSource).toBeUndefined()
    expect(view.groups?.single?.selection).toEqual({ mode: 'all', configured: false })
    expect(view.groups?.single?.activeMembers).toEqual(['single'])
  })

  it('keeps an unlinked historical selection for display while activeMembers stays empty', async () => {
    const core = createCore({
      policyManagers: (fileSystem) => {
        const base = createGenericPolicyManager({ fileSystem })
        const historical: PolicyManager = {
          ...base,
          readGroupSelection: async (input) => {
            if (input.groupKey !== 'family') return await base.readGroupSelection(input)
            return {
              outcome: 'ok',
              value: {
                kind: 'unlinked',
                record: { mode: 'custom', active: ['fallback', 'ghost'] },
                source: { managerId: 'generic', layer: 'project-dsh', source: 'project-dsh', path: PROJECT_STATE },
                owner: { id: 'gone', apiVersion: MANAGEMENT_API_VERSION },
                unlinkedCause: 'manager-unregistered',
              },
            }
          },
        }
        return createPolicyManagers(historical)
      },
    })
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const family = view.groups?.family
    expect(family?.selection).toEqual({ mode: 'custom', configured: true, active: ['fallback', 'ghost'] })
    expect(family?.activeMembers).toEqual([])
    expect(family?.members.every((member) => member.active === false)).toBe(true)
    expect(family?.selectionSource).toEqual({
      managerId: 'generic',
      layer: 'project-dsh',
      source: 'project-dsh',
      path: PROJECT_STATE,
    })
    expect(family?.management).toEqual({
      kind: 'generic',
      status: 'unlinked',
      unlinkedCause: 'manager-unregistered',
    })
    expect(codes(family?.diagnostics ?? [])).toContain('unlinked-owner')
    expect(codes(family?.diagnostics ?? [])).not.toContain('corrupt-group-state')
  })

  it('exposes host ownership state without unlinked or selection defaults', async () => {
    const core = createCore({
      groupSelectionOwner: (groupKey) => (
        groupKey === 'family' ? { ownerKind: 'host', state: 'host-readonly' } : undefined
      ),
    })
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const family = view.groups?.family
    expect(family?.management).toEqual({ kind: 'host', status: 'host-readonly' })
    expect(family?.selection).toEqual({ configured: false })
    expect('mode' in (family?.selection ?? {})).toBe(false)
    expect(family?.activeMembers).toEqual([])
    expect(codes(family?.diagnostics ?? [])).toContain('host-resource')
    expect(codes(family?.diagnostics ?? [])).not.toContain('unlinked-owner')
  })

  it('applies the registry-level ALL IN override while preserving persisted selection facts and host limits', async () => {
    const core = createCore({
      allIn: true,
      groupSelectionOwner: (groupKey) => (
        groupKey === 'family' ? { ownerKind: 'host', state: 'host-limited-write' } : undefined
      ),
    })
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const team = view.groups?.team
    expect(team?.selection).toEqual({ mode: 'none', configured: true })
    expect(team?.activeMembers).toEqual(['member', 'off'])
    expect(team?.members.every((member) => member.active)).toBe(true)
    const family = view.groups?.family
    expect(family?.management).toEqual({ kind: 'host', status: 'host-limited-write' })
    expect(family?.activeMembers).toEqual([])
    const single = view.groups?.single
    expect(single?.selection).toEqual({ mode: 'all', configured: false })
    expect(single?.activeMembers).toEqual(['single'])
  })
})
