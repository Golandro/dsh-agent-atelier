import { join } from 'node:path'

import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'

import { createGenericPolicyManager, createPolicyManagement, resolveGroupSelection } from '../src/control/model-group/index.ts'
import { createPolicyManagers, resolveResourceOwnership, resolveResourceOwnerships } from '../src/control/policy-management/index.ts'
import { applyCore } from '../src/dsh/host/core.ts'
import { createMemoryFileSystem } from './support/memory.ts'
import {
  GENERIC_MANAGER_ID,
  GROUP_SELECTION_MODES,
  MANAGEMENT_API_VERSION,
  POLICY_MANAGERS_SERVICE,
  RESOURCE_KINDS,
} from '../src/contract/index.ts'
import type {
  GroupSelectionState,
  GroupSelectionWriteResult,
  PolicyManager,
  PolicyManagerCapabilities,
  PolicyManagerControl,
  PolicyManagerResult,
  PolicyManagers,
  ResourceDeclaration,
} from '../src/contract/index.ts'

function fakeManager(overrides: Partial<PolicyManager> & { readonly id?: string } = {}): { manager: PolicyManager; calls: string[] } {
  const calls: string[] = []
  const id = overrides.id ?? 'external'
  const base: PolicyManager = {
    id,
    apiVersion: overrides.apiVersion ?? MANAGEMENT_API_VERSION,
    capabilities: overrides.capabilities ?? { manageConfig: true, atomicApply: true, revision: false, unlink: true, stream: false },
    resources: overrides.resources ?? [...RESOURCE_KINDS],
    scopes: overrides.scopes ?? ['project', 'user'],
    defaultSelectionMode: overrides.defaultSelectionMode ?? 'all',
    listLayers: overrides.listLayers ?? (() => []),
    readGroupSelection: overrides.readGroupSelection ?? (async () => {
      calls.push('read')
      return { outcome: 'ok', value: { kind: 'missing' } }
    }),
    listGroupSelections: overrides.listGroupSelections ?? (async () => ({ outcome: 'ok', value: [] })),
    applyGroupSelection: overrides.applyGroupSelection ?? (async () => {
      calls.push('apply')
      return { outcome: 'ok', value: { groupKey: '', layer: '', changed: true } }
    }),
    deleteGroupSelection: overrides.deleteGroupSelection ?? (async () => {
      calls.push('delete')
      return { outcome: 'ok', value: { groupKey: '', layer: '', changed: true } }
    }),
    unlinkGroupSelection: overrides.unlinkGroupSelection ?? (async () => {
      calls.push('unlink')
      return { outcome: 'ok', value: { groupKey: '', layer: '', changed: true } }
    }),
  }
  return { manager: base, calls }
}

function genericManager(overrides: Partial<PolicyManager> = {}): { manager: PolicyManager; calls: string[] } {
  return fakeManager({ id: GENERIC_MANAGER_ID, ...overrides })
}

function caps(overrides: Partial<PolicyManagerCapabilities>): PolicyManagerCapabilities {
  return { manageConfig: true, atomicApply: true, revision: false, unlink: true, stream: false, ...overrides }
}

const RESOURCE = { kind: 'model-prompt-group-selection' as const, key: 'team', scope: 'project' as const }
const CONTEXT = { projectRoot: '/proj', dshHome: '/home' }

describe('policy manager registry service', () => {
  it('is a plain-object service with the implicit generic manager and explicit ALL IN switch', () => {
    const generic = genericManager().manager
    const managers = createPolicyManagers(generic)
    expect(managers.apiVersion).toBe(MANAGEMENT_API_VERSION)
    expect(POLICY_MANAGERS_SERVICE).toBe('policyManagers')
    expect(managers.genericManager).toBe(generic)
    expect(managers.allIn).toBe(false)
    expect(managers.listPolicyManagers()).toEqual([])
    expect(createPolicyManagers(generic, { allIn: true }).allIn).toBe(true)
    expect(GROUP_SELECTION_MODES).toEqual(['all', 'none', 'custom'])
    expect(RESOURCE_KINDS).toContain('model-prompt-group-selection')
  })

  it('registers effect-scoped managers, aborts on unregister and rejects duplicate / reserved / empty ids without partial registration', () => {
    const managers = createPolicyManagers(genericManager().manager)
    const events: string[] = []
    const stop = managers.onChange(() => events.push('change'))
    let control: PolicyManagerControl | undefined
    const created = fakeManager({ id: 'one' })
    const dispose = managers.registerPolicyManager((value) => {
      control = value
      return created.manager
    })
    expect(events).toEqual(['change'])
    expect(managers.listPolicyManagers().map((manager) => manager.id)).toEqual(['one'])
    expect(control?.signal.aborted).toBe(false)
    control?.invalidate()
    expect(events).toEqual(['change', 'change'])
    dispose()
    expect(managers.listPolicyManagers()).toEqual([])
    expect(control?.signal.aborted).toBe(true)
    expect(() => dispose()).not.toThrow()

    managers.registerPolicyManager(() => fakeManager({ id: 'one' }).manager)
    const rejectedControl: { current?: PolicyManagerControl } = {}
    expect(() => managers.registerPolicyManager((value) => {
      rejectedControl.current = value
      return fakeManager({ id: 'one' }).manager
    })).toThrow(/one/)
    expect(rejectedControl.current?.signal.aborted).toBe(true)
    expect(managers.listPolicyManagers().map((manager) => manager.id)).toEqual(['one'])
    expect(() => managers.registerPolicyManager(() => fakeManager({ id: GENERIC_MANAGER_ID }).manager)).toThrow(/generic/)
    expect(() => managers.registerPolicyManager(() => fakeManager({ id: '' }).manager)).toThrow(/id/)
    expect(managers.listPolicyManagers().map((manager) => manager.id)).toEqual(['one'])

    stop()
    const before = events.length
    managers.registerPolicyManager(() => fakeManager({ id: 'two' }).manager)
    expect(events.length).toBe(before)
    const lateStop = managers.onChange(() => events.push('late'))
    managers.registerPolicyManager(() => fakeManager({ id: 'three' }).manager)
    expect(events.length).toBe(before + 1)
    expect(events[events.length - 1]).toBe('late')
    lateStop()
  })
})

describe('resource ownership derivation', () => {
  it('assigns unowned non-host resources to the implicit generic manager and never auto-claims them for a provider', () => {
    const generic = genericManager().manager
    const managers = createPolicyManagers(generic)
    managers.registerPolicyManager(() => fakeManager({ id: 'provider-a' }).manager)
    const resolved = resolveResourceOwnership({ resource: RESOURCE }, managers)
    expect(resolved).toMatchObject({ state: 'linked', managerId: GENERIC_MANAGER_ID, manager: generic })
    expect(resolved.owner).toBeUndefined()
    expect(resolved.diagnostics).toEqual([])
  })

  it('links a provider reference only when the manager is registered, version-matched, capable and covers kind and scope', () => {
    const managers = createPolicyManagers(genericManager().manager)
    const external = fakeManager({ id: 'provider-a' }).manager
    managers.registerPolicyManager(() => external)
    const linked = resolveResourceOwnership({
      resource: RESOURCE,
      owner: { ownerKind: 'provider', ref: { id: 'provider-a', apiVersion: MANAGEMENT_API_VERSION } },
    }, managers)
    expect(linked).toMatchObject({ state: 'linked', managerId: 'provider-a', manager: external })
    expect(linked.owner).toEqual({ ownerKind: 'provider', ref: { id: 'provider-a', apiVersion: MANAGEMENT_API_VERSION } })
    expect(linked.diagnostics).toEqual([])
  })

  it('derives unlinked with precise causes for unregistered, version, capability, resource and scope failures', () => {
    const generic = genericManager().manager
    const managers = createPolicyManagers(generic)
    const ref = { id: 'provider-a', apiVersion: MANAGEMENT_API_VERSION }
    const missing = resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'provider', ref } }, managers)
    expect(missing).toMatchObject({ state: 'unlinked', unlinkedCause: 'manager-unregistered', managerId: 'provider-a' })
    expect(missing.manager).toBeUndefined()
    expect(missing.owner).toEqual({ ownerKind: 'provider', ref })
    expect(missing.diagnostics).toContainEqual({
      code: 'unlinked-owner',
      resource: RESOURCE,
      managerId: 'provider-a',
      unlinkedCause: 'manager-unregistered',
    })

    const oldRef = resolveResourceOwnership({
      resource: RESOURCE,
      owner: { ownerKind: 'provider', ref: { id: 'provider-a', apiVersion: 0 } },
    }, managers)
    expect(oldRef).toMatchObject({ state: 'unlinked', unlinkedCause: 'api-version-mismatch' })

    const oldManager = createPolicyManagers(generic)
    oldManager.registerPolicyManager(() => fakeManager({ id: 'provider-a', apiVersion: 99 }).manager)
    expect(resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'provider', ref } }, oldManager))
      .toMatchObject({ state: 'unlinked', unlinkedCause: 'api-version-mismatch' })

    const noGate = createPolicyManagers(generic)
    noGate.registerPolicyManager(() => fakeManager({ id: 'provider-a', capabilities: caps({ manageConfig: false }) }).manager)
    expect(resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'provider', ref } }, noGate))
      .toMatchObject({ state: 'unlinked', unlinkedCause: 'capability-missing' })

    const noKind = createPolicyManagers(generic)
    noKind.registerPolicyManager(() => fakeManager({ id: 'provider-a', resources: ['model-entry'] }).manager)
    expect(resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'provider', ref } }, noKind))
      .toMatchObject({ state: 'unlinked', unlinkedCause: 'resource-not-declared' })

    const noScope = createPolicyManagers(generic)
    noScope.registerPolicyManager(() => fakeManager({ id: 'provider-a', scopes: ['user'] }).manager)
    expect(resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'provider', ref } }, noScope))
      .toMatchObject({ state: 'unlinked', unlinkedCause: 'scope-not-declared' })
  })

  it('treats an unavailable registry as unlinked with cause registry-unavailable without touching manager methods', () => {
    const ref = { id: 'provider-a', apiVersion: MANAGEMENT_API_VERSION }
    expect(resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'provider', ref } }, undefined))
      .toMatchObject({ state: 'unlinked', unlinkedCause: 'registry-unavailable' })
    expect(resolveResourceOwnership({ resource: RESOURCE }, undefined))
      .toMatchObject({ state: 'unlinked', unlinkedCause: 'registry-unavailable' })
    const throwing = createPolicyManagers(genericManager().manager)
    throwing.listPolicyManagers = () => { throw new Error('registry down') }
    expect(resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'provider', ref } }, throwing))
      .toMatchObject({ state: 'unlinked', unlinkedCause: 'registry-unavailable' })
  })

  it('keeps host-owned resources distinct and never hands them to the generic manager', () => {
    const generic = genericManager().manager
    const managers = createPolicyManagers(generic)
    const host = resolveResourceOwnership({ resource: RESOURCE, owner: { ownerKind: 'host' } }, managers)
    expect(host).toMatchObject({ state: 'host', hostState: 'host-owned' })
    expect(host.manager).toBeUndefined()
    const readOnlyHost = resolveResourceOwnership({
      resource: { kind: 'agent-definition', key: 'default', scope: 'host' },
      owner: { ownerKind: 'host', state: 'host-readonly' },
    }, managers)
    expect(readOnlyHost).toMatchObject({ state: 'host', hostState: 'host-readonly' })
    const hostScopeUnowned = resolveResourceOwnership({
      resource: { kind: 'agent-definition', key: 'default', scope: 'host' },
    }, managers)
    expect(hostScopeUnowned).toMatchObject({ state: 'host', hostState: 'host-owned' })
    expect(hostScopeUnowned.managerId).toBeUndefined()
  })

  it('rejects duplicate resource keys and conflicting owners instead of picking a winner', () => {
    const managers = createPolicyManagers(genericManager().manager)
    const duplicate = resolveResourceOwnerships([
      { resource: RESOURCE },
      { resource: RESOURCE },
    ], managers)
    expect(duplicate.entries.every((entry) => entry.accepted === false && entry.resolution === undefined)).toBe(true)
    expect(duplicate.diagnostics).toEqual([{ code: 'duplicate-resource-key', resource: RESOURCE }])

    const conflicting: ResourceDeclaration[] = [
      { resource: RESOURCE },
      { resource: RESOURCE, owner: { ownerKind: 'host' } },
    ]
    const conflict = resolveResourceOwnerships(conflicting, managers)
    expect(conflict.entries.every((entry) => entry.accepted === false)).toBe(true)
    expect(conflict.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['owner-conflict', 'owner-conflict'])
    expect(conflict.diagnostics.some((diagnostic) => diagnostic.conflictOwner?.ownerKind === 'host')).toBe(true)

    const distinct: ResourceDeclaration[] = [
      { resource: RESOURCE },
      { resource: { ...RESOURCE, key: 'other' } },
      { resource: { ...RESOURCE, kind: 'model-entry' } },
    ]
    const indexed = resolveResourceOwnerships(distinct, managers)
    expect(indexed.entries.map((entry) => entry.accepted)).toEqual([true, true, true])
    expect(indexed.entries.map((entry) => entry.resolution?.managerId)).toEqual([GENERIC_MANAGER_ID, GENERIC_MANAGER_ID, GENERIC_MANAGER_ID])
    expect(indexed.diagnostics).toEqual([])
  })
})

describe('managed group selection routing', () => {
  it('refuses writes for unlinked resources with no manager call and no local/generic fallback', async () => {
    const generic = genericManager()
    const managers = createPolicyManagers(generic.manager)
    const management = createPolicyManagement(managers)
    const owner = { ownerKind: 'provider' as const, ref: { id: 'gone', apiVersion: MANAGEMENT_API_VERSION } }
    const base = { groupKey: 'team', scope: 'project' as const, owner, context: CONTEXT }
    const applied = await management.applyGroupSelection({ ...base, layer: 'project-dsh', selection: { mode: 'all', active: [] } })
    expect(applied.outcome).toBe('unlinked')
    expect(applied.diagnostics).toContainEqual(expect.objectContaining({ code: 'unlinked-owner', unlinkedCause: 'manager-unregistered' }))
    const deleted = await management.deleteGroupSelection({ ...base, layer: 'project-dsh' })
    expect(deleted.outcome).toBe('unlinked')
    const unlinked = await management.unlinkGroupSelection({ ...base, layer: 'project-dsh', entry: 'a', effectiveMembers: ['a'] })
    expect(unlinked.outcome).toBe('unlinked')
    expect(generic.calls).toEqual([])
  })

  it('refuses host resources with a host-owned outcome and never calls a policy manager', async () => {
    const generic = genericManager()
    const management = createPolicyManagement(createPolicyManagers(generic.manager))
    const base = { groupKey: 'team', scope: 'project' as const, owner: { ownerKind: 'host' as const }, context: CONTEXT }
    const applied = await management.applyGroupSelection({ ...base, layer: 'project-dsh', selection: { mode: 'all', active: [] } })
    expect(applied).toMatchObject({ outcome: 'host-owned' })
    expect(applied.diagnostics).toContainEqual(expect.objectContaining({ code: 'host-resource' }))
    expect((await management.unlinkGroupSelection({ ...base, layer: 'project-dsh', entry: 'a', effectiveMembers: ['a'] })).outcome).toBe('host-owned')
    const read = await management.readGroupSelection({ ...base, effectiveMembers: ['a', 'b'] })
    expect(read).toMatchObject({ status: 'host', configured: false, activeMembers: [] })
    expect(generic.calls).toEqual([])
  })

  it('rejects operations whose required capability bit is absent before touching any method', async () => {
    const probed: string[] = []
    const manager = {
      id: 'external',
      apiVersion: MANAGEMENT_API_VERSION,
      capabilities: caps({ atomicApply: false, unlink: false }),
      resources: [...RESOURCE_KINDS],
      scopes: ['project', 'user'],
      defaultSelectionMode: 'all',
      listLayers: () => [],
      readGroupSelection: async (): Promise<PolicyManagerResult<GroupSelectionState>> => ({ outcome: 'ok', value: { kind: 'missing' } }),
      deleteGroupSelection: async (): Promise<PolicyManagerResult<GroupSelectionWriteResult>> => ({ outcome: 'ok', value: { groupKey: '', layer: '', changed: false } }),
      get applyGroupSelection(): never {
        probed.push('apply')
        throw new Error('method must not be probed')
      },
      get unlinkGroupSelection(): never {
        probed.push('unlink')
        throw new Error('method must not be probed')
      },
    } as unknown as PolicyManager
    const managers = createPolicyManagers(genericManager().manager)
    managers.registerPolicyManager(() => manager)
    const management = createPolicyManagement(managers)
    const owner = { ownerKind: 'provider' as const, ref: { id: 'external', apiVersion: MANAGEMENT_API_VERSION } }
    const base = { groupKey: 'team', scope: 'project' as const, owner, context: CONTEXT }
    const applied = await management.applyGroupSelection({ ...base, layer: 'project-dsh', selection: { mode: 'all', active: [] } })
    expect(applied.outcome).toBe('capability-missing')
    expect(applied.diagnostics).toContainEqual(expect.objectContaining({ code: 'capability-missing', managerId: 'external', operation: 'apply' }))
    const unlinked = await management.unlinkGroupSelection({ ...base, layer: 'project-dsh', entry: 'a', effectiveMembers: ['a'] })
    expect(unlinked.outcome).toBe('capability-missing')
    expect(probed).toEqual([])
    const deleted = await management.deleteGroupSelection({ ...base, layer: 'project-dsh' })
    expect(deleted.outcome).toBe('capability-missing')
    expect(probed).toEqual([])
  })

  it('does not infer manageConfig from method presence: a manager with the gate off is unlinked without probing reads', async () => {
    let probed = false
    const manager = {
      id: 'external',
      apiVersion: MANAGEMENT_API_VERSION,
      capabilities: caps({ manageConfig: false }),
      resources: [...RESOURCE_KINDS],
      scopes: ['project', 'user'],
      defaultSelectionMode: 'all',
      listLayers: () => [],
      get readGroupSelection(): never {
        probed = true
        throw new Error('read must not be probed')
      },
      applyGroupSelection: async (): Promise<PolicyManagerResult<GroupSelectionWriteResult>> => ({ outcome: 'ok', value: { groupKey: '', layer: '', changed: true } }),
      deleteGroupSelection: async (): Promise<PolicyManagerResult<GroupSelectionWriteResult>> => ({ outcome: 'ok', value: { groupKey: '', layer: '', changed: true } }),
      unlinkGroupSelection: async (): Promise<PolicyManagerResult<GroupSelectionWriteResult>> => ({ outcome: 'ok', value: { groupKey: '', layer: '', changed: true } }),
    } as unknown as PolicyManager
    const managers = createPolicyManagers(genericManager().manager)
    managers.registerPolicyManager(() => manager)
    const management = createPolicyManagement(managers)
    const owner = { ownerKind: 'provider' as const, ref: { id: 'external', apiVersion: MANAGEMENT_API_VERSION } }
    const read = await management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner,
      context: CONTEXT,
      effectiveMembers: ['a', 'b'],
    })
    expect(read).toMatchObject({ status: 'unlinked', configured: false, activeMembers: [] })
    expect(read.unlinkedCause).toBe('capability-missing')
    expect(read.diagnostics).toContainEqual(expect.objectContaining({ code: 'unlinked-owner', unlinkedCause: 'capability-missing' }))
    expect(probed).toBe(false)
  })

  it('returns manager failures and unknown results truthfully without local or generic fallback', async () => {
    const generic = genericManager()
    const managers = createPolicyManagers(generic.manager)
    const failing = fakeManager({
      id: 'failing',
      applyGroupSelection: async () => { throw new Error('io failed') },
      readGroupSelection: async () => { throw new Error('read failed') },
    })
    managers.registerPolicyManager(() => failing.manager)
    const management = createPolicyManagement(managers)
    const owner = { ownerKind: 'provider' as const, ref: { id: 'failing', apiVersion: MANAGEMENT_API_VERSION } }
    const base = { groupKey: 'team', scope: 'project' as const, owner, context: CONTEXT }
    const failed = await management.applyGroupSelection({ ...base, layer: 'project-dsh', selection: { mode: 'all', active: [] } })
    expect(failed.outcome).toBe('failure')
    expect(failed.diagnostics).toContainEqual(expect.objectContaining({ code: 'manager-failure', managerId: 'failing', operation: 'apply' }))
    expect(generic.calls).toEqual([])
    const failedRead = await management.readGroupSelection({ ...base, effectiveMembers: ['a'] })
    expect(failedRead).toMatchObject({ status: 'failed', configured: false, activeMembers: [] })
    expect(failedRead.diagnostics).toContainEqual(expect.objectContaining({ code: 'manager-failure', managerId: 'failing', operation: 'read' }))
    expect(failedRead.mode).toBeUndefined()

    const unknown = fakeManager({
      id: 'unknown',
      applyGroupSelection: async () => ({ outcome: 'unknown' }),
      readGroupSelection: async () => ({ outcome: 'unknown' }),
      deleteGroupSelection: async () => ({ outcome: 'failure' }),
    })
    managers.registerPolicyManager(() => unknown.manager)
    const unknownOwner = { ownerKind: 'provider' as const, ref: { id: 'unknown', apiVersion: MANAGEMENT_API_VERSION } }
    const unknownBase = { groupKey: 'team', scope: 'project' as const, owner: unknownOwner, context: CONTEXT }
    const result = await management.applyGroupSelection({ ...unknownBase, layer: 'project-dsh', selection: { mode: 'all', active: [] } })
    expect(result.outcome).toBe('unknown')
    expect(generic.calls).toEqual([])
    const deleted = await management.deleteGroupSelection({ ...unknownBase, layer: 'project-dsh' })
    expect(deleted.outcome).toBe('failure')
    const unknownRead = await management.readGroupSelection({ ...unknownBase, effectiveMembers: ['a'] })
    expect(unknownRead).toMatchObject({ status: 'failed', activeMembers: [] })
    expect(unknownRead.diagnostics).toContainEqual(expect.objectContaining({ code: 'unknown-result', managerId: 'unknown', operation: 'read' }))
  })

  it('uses the manager-declared default mode for missing records and resolves explicit states from manager reads', async () => {
    const managers = createPolicyManagers(genericManager().manager)
    const noneDefault = fakeManager({ id: 'none-default', defaultSelectionMode: 'none' })
    managers.registerPolicyManager(() => noneDefault.manager)
    const management = createPolicyManagement(managers)
    const read = await management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner: { ownerKind: 'provider', ref: { id: 'none-default', apiVersion: MANAGEMENT_API_VERSION } },
      context: CONTEXT,
      effectiveMembers: ['a', 'b'],
    })
    expect(read).toMatchObject({ status: 'resolved', configured: false, mode: 'none', activeMembers: [], managerId: 'none-default' })
    expect(noneDefault.calls).toEqual(['read'])

    const custom = fakeManager({
      id: 'custom',
      readGroupSelection: async () => ({
        outcome: 'ok',
        value: {
          kind: 'explicit',
          record: { mode: 'custom', active: ['b'] },
          source: { managerId: 'custom', layer: 'provider-layer' },
        },
      }),
    })
    managers.registerPolicyManager(() => custom.manager)
    const explicit = await management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner: { ownerKind: 'provider', ref: { id: 'custom', apiVersion: MANAGEMENT_API_VERSION } },
      context: CONTEXT,
      effectiveMembers: ['a', 'b', 'c'],
    })
    expect(explicit).toMatchObject({
      status: 'resolved',
      configured: true,
      mode: 'custom',
      activeMembers: ['b'],
      source: { managerId: 'custom', layer: 'provider-layer' },
      managerId: 'custom',
    })
  })

  it('reports corrupt manager state as corrupt without falling back to the default', async () => {
    const managers = createPolicyManagers(genericManager().manager)
    managers.registerPolicyManager(() => fakeManager({
      id: 'corrupt',
      readGroupSelection: async () => ({ outcome: 'corrupt' }),
    }).manager)
    const management = createPolicyManagement(managers)
    const read = await management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner: { ownerKind: 'provider', ref: { id: 'corrupt', apiVersion: MANAGEMENT_API_VERSION } },
      context: CONTEXT,
      effectiveMembers: ['a', 'b'],
    })
    expect(read).toMatchObject({ status: 'corrupt', configured: false, activeMembers: [] })
    expect(read.mode).toBeUndefined()
    expect(read.diagnostics).toContainEqual(expect.objectContaining({ code: 'corrupt-group-state' }))
  })
})

describe('ALL IN and unlinked preservation across a real generic manager', () => {
  function realSetup(allIn: boolean) {
    const projectRoot = '/proj'
    const dshHome = '/home'
    const userDir = join(dshHome, 'agents')
    const userState = join(userDir, 'model-groups.yaml')
    const { files, fileSystem } = createMemoryFileSystem({
      [userState]: 'groups:\n  "team": {"mode":"none"}\n',
    })
    const generic = createGenericPolicyManager({ fileSystem })
    const managers = createPolicyManagers(generic, { allIn })
    const management = createPolicyManagement(managers)
    const context = { projectRoot, dshHome }
    return { files, managers, management, context, userState }
  }

  it('forces active members effective under ALL IN while preserving the persisted mode and never rewriting state', async () => {
    const base = realSetup(true)
    const firstFile = base.files.get(base.userState)
    const normal = await base.management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      context: base.context,
      effectiveMembers: ['a', 'b'],
    })
    expect(normal).toMatchObject({ status: 'resolved', configured: true, mode: 'none', activeMembers: ['a', 'b'], allIn: true })
    expect(base.managers.allIn).toBe(true)
    expect(base.files.get(base.userState)).toBe(firstFile)

    const off = realSetup(false)
    const offRead = await off.management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      context: off.context,
      effectiveMembers: ['a', 'b'],
    })
    expect(offRead).toMatchObject({ status: 'resolved', configured: true, mode: 'none', activeMembers: [], allIn: false })

    const written = await base.management.applyGroupSelection({
      groupKey: 'team',
      scope: 'project',
      context: base.context,
      layer: 'user-dsh',
      selection: { mode: 'custom', active: ['a'] },
    })
    expect(written.outcome).toBe('ok')
    const forced = await base.management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      context: base.context,
      effectiveMembers: ['a', 'b'],
    })
    expect(forced).toMatchObject({ mode: 'custom', active: ['a'], activeMembers: ['a', 'b'], allIn: true })
    expect(base.files.get(base.userState)).not.toBe(firstFile)
  })

  it('keeps an unlinked group inactive, preserves its old stored state untouched and refuses every write until the owner returns', async () => {
    const base = realSetup(false)
    const stored = base.files.get(base.userState)
    const owner = { ownerKind: 'provider' as const, ref: { id: 'gone', apiVersion: MANAGEMENT_API_VERSION } }
    const unlinked = await base.management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner,
      context: base.context,
      effectiveMembers: ['a', 'b'],
    })
    expect(unlinked).toMatchObject({
      status: 'unlinked',
      configured: false,
      activeMembers: [],
      managerId: 'gone',
      unlinkedCause: 'manager-unregistered',
      allIn: false,
    })
    expect(unlinked.mode).toBeUndefined()
    expect(unlinked.diagnostics).toContainEqual(expect.objectContaining({ code: 'unlinked-owner', unlinkedCause: 'manager-unregistered' }))
    const applied = await base.management.applyGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner,
      context: base.context,
      layer: 'user-dsh',
      selection: { mode: 'all', active: [] },
    })
    expect(applied.outcome).toBe('unlinked')
    const deleted = await base.management.deleteGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner,
      context: base.context,
      layer: 'user-dsh',
    })
    expect(deleted.outcome).toBe('unlinked')
    const unlinkedWrite = await base.management.unlinkGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner,
      context: base.context,
      layer: 'user-dsh',
      entry: 'a',
      effectiveMembers: ['a', 'b'],
    })
    expect(unlinkedWrite.outcome).toBe('unlinked')
    expect(base.files.get(base.userState)).toBe(stored)

    // Without an owner tag the same stored record still belongs to the generic manager.
    const genericRead = await base.management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      context: base.context,
      effectiveMembers: ['a', 'b'],
    })
    expect(genericRead).toMatchObject({ status: 'resolved', configured: true, mode: 'none', activeMembers: [] })
    expect(base.files.get(base.userState)).toBe(stored)
  })

  it('forces effective under ALL IN even when the owner is unlinked, while writes stay refused', async () => {
    const base = realSetup(true)
    const owner = { ownerKind: 'provider' as const, ref: { id: 'gone', apiVersion: MANAGEMENT_API_VERSION } }
    const unlinked = await base.management.readGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner,
      context: base.context,
      effectiveMembers: ['a', 'b'],
    })
    expect(unlinked).toMatchObject({ status: 'unlinked', activeMembers: ['a', 'b'], allIn: true })
    const applied = await base.management.applyGroupSelection({
      groupKey: 'team',
      scope: 'project',
      owner,
      context: base.context,
      layer: 'user-dsh',
      selection: { mode: 'all', active: [] },
    })
    expect(applied.outcome).toBe('unlinked')
  })
})

describe('host service wiring', () => {
  it('provides the plain-object policy manager service from the core row with the implicit generic manager', async () => {
    const ctx = new Context()
    await ctx.plugin({ apply: applyCore })
    const service = ctx.get(POLICY_MANAGERS_SERVICE) as PolicyManagers | undefined
    expect(service?.apiVersion).toBe(MANAGEMENT_API_VERSION)
    expect(service?.genericManager.id).toBe(GENERIC_MANAGER_ID)
    expect(service?.allIn).toBe(false)
    expect(service?.listPolicyManagers()).toEqual([])
  })
})

// Keep the pure resolver import meaningful in this suite as a smoke check that
// managers and the shared selection core agree on the record shape.
describe('shared selection core smoke', () => {
  it('resolves hidden missing defaults identically for the generic manager', () => {
    const resolved = resolveGroupSelection({
      groupKey: 'team',
      effectiveMembers: ['a'],
      state: { kind: 'missing' },
      defaultMode: 'all',
    })
    expect(resolved.activeMembers).toEqual(['a'])
  })
})
