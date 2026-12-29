/**
 * #308 public contract of the policy-management subpackage: registry service,
 * read-time ownership derivation, explicit capability prevalidation and the
 * generic call router. Only the public entry is imported.
 */
import { describe, expect, it } from 'vitest'

import {
  callPolicyManager,
  createPolicyManagers,
  isPolicyManagerOutcome,
  missingPolicyCapabilities,
  resolveResourceOwnership,
  resolveResourceOwnerships,
} from '../src/control/policy-management/index.ts'
import {
  GENERIC_MANAGER_ID,
  MANAGEMENT_API_VERSION,
  RESOURCE_KINDS,
} from '../src/contract/index.ts'

import type {
  PolicyManager,
  PolicyManagerCapabilities,
} from '../src/contract/index.ts'

function manager(overrides: Partial<PolicyManager> & { readonly id?: string } = {}): PolicyManager {
  const id = overrides.id ?? 'external'
  return {
    id,
    apiVersion: overrides.apiVersion ?? MANAGEMENT_API_VERSION,
    capabilities: overrides.capabilities ?? {
      manageConfig: true,
      atomicApply: true,
      revision: false,
      unlink: true,
      stream: false,
    },
    resources: overrides.resources ?? [...RESOURCE_KINDS],
    scopes: overrides.scopes ?? ['project', 'user'],
    defaultSelectionMode: overrides.defaultSelectionMode ?? 'all',
    listLayers: overrides.listLayers ?? (() => []),
    readGroupSelection: overrides.readGroupSelection ?? (async () => ({ outcome: 'ok', value: { kind: 'missing' } })),
    listGroupSelections: overrides.listGroupSelections ?? (async () => ({ outcome: 'ok', value: [] })),
    applyGroupSelection: overrides.applyGroupSelection ?? (async () => ({ outcome: 'ok', value: { groupKey: '', layer: '', changed: true } })),
    deleteGroupSelection: overrides.deleteGroupSelection ?? (async () => ({ outcome: 'ok', value: { groupKey: '', layer: '', changed: true } })),
    unlinkGroupSelection: overrides.unlinkGroupSelection ?? (async () => ({ outcome: 'ok', value: { groupKey: '', layer: '', changed: true } })),
  }
}

function caps(overrides: Partial<PolicyManagerCapabilities>): PolicyManagerCapabilities {
  return { manageConfig: true, atomicApply: true, revision: false, unlink: true, stream: false, ...overrides }
}

describe('policy-management public entry', () => {
  it('keeps the registry lifecycle, reserved generic id and ALL IN switch', () => {
    const generic = manager({ id: GENERIC_MANAGER_ID })
    const managers = createPolicyManagers(generic, { allIn: true })
    expect(managers.genericManager).toBe(generic)
    expect(managers.allIn).toBe(true)
    let notifications = 0
    const off = managers.onChange(() => { notifications += 1 })
    const dispose = managers.registerPolicyManager(() => manager({ id: 'provider-a' }))
    expect(managers.listPolicyManagers().map((item) => item.id)).toEqual(['provider-a'])
    expect(() => managers.registerPolicyManager(() => manager({ id: 'provider-a' }))).toThrow()
    expect(() => managers.registerPolicyManager(() => manager({ id: GENERIC_MANAGER_ID }))).toThrow()
    dispose()
    expect(managers.listPolicyManagers()).toEqual([])
    off()
    expect(notifications).toBeGreaterThan(0)
  })

  it('derives linked / unlinked / host ownership on read and rejects duplicate or conflicting declarations', () => {
    const managers = createPolicyManagers(manager({ id: GENERIC_MANAGER_ID }))
    const provider = manager({ id: 'provider-a' })
    managers.registerPolicyManager(() => provider)
    const providerOwner = { ownerKind: 'provider' as const, ref: { id: 'provider-a', apiVersion: MANAGEMENT_API_VERSION } }
    const resource = { kind: 'model-prompt-group-selection' as const, key: 'team', scope: 'project' as const }

    expect(resolveResourceOwnership({ resource, owner: { ownerKind: 'host', state: 'host-readonly' } }, managers)).toMatchObject({
      state: 'host',
      hostState: 'host-readonly',
    })
    expect(resolveResourceOwnership({ resource }, managers)).toMatchObject({ state: 'linked', managerId: GENERIC_MANAGER_ID })
    expect(resolveResourceOwnership({ resource, owner: providerOwner }, managers)).toMatchObject({ state: 'linked', managerId: 'provider-a' })
    expect(resolveResourceOwnership({ resource, owner: { ownerKind: 'provider', ref: { id: 'gone', apiVersion: MANAGEMENT_API_VERSION } } }, managers)).toMatchObject({
      state: 'unlinked',
      unlinkedCause: 'manager-unregistered',
    })
    expect(resolveResourceOwnership({ resource: { ...resource, kind: 'model-entry' }, owner: providerOwner }, createPolicyManagers(manager({ id: GENERIC_MANAGER_ID, resources: ['model-prompt-group-selection'] })))).toMatchObject({
      state: 'unlinked',
      unlinkedCause: 'manager-unregistered',
    })

    const duplicate = resolveResourceOwnerships([
      { resource },
      { resource },
    ], managers)
    expect(duplicate.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['duplicate-resource-key'])
    expect(duplicate.entries.every((entry) => !entry.accepted)).toBe(true)

    const conflict = resolveResourceOwnerships([
      { resource },
      { resource, owner: providerOwner },
    ], managers)
    expect(conflict.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['owner-conflict', 'owner-conflict'])
    expect(conflict.entries.every((entry) => !entry.accepted)).toBe(true)
  })

  it('prevalidates explicit capabilities and routes manager calls as data without probing methods', async () => {
    const restricted = manager({ id: 'restricted', capabilities: caps({ manageConfig: false }) })
    expect(missingPolicyCapabilities(restricted, 'read')).toEqual(['manageConfig'])
    expect(missingPolicyCapabilities(manager(), 'apply')).toEqual([])
    expect(isPolicyManagerOutcome('ok')).toBe(true)
    expect(isPolicyManagerOutcome('not-an-outcome')).toBe(false)

    const ok = await callPolicyManager(manager(), (item) => item.readGroupSelection({ groupKey: 'g', context: { dshHome: '/h' } }))
    expect(ok.kind).toBe('result')
    const failed = await callPolicyManager(manager(), () => { throw new Error('boom') })
    expect(failed.kind).toBe('failure')
    const malformed = await callPolicyManager(manager(), async () => null as never)
    expect(malformed.kind).toBe('unknown')
  })
})
