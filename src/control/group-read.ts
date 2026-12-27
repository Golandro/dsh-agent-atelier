/**
 * Same-generation group selection / management reads (#264).
 *
 * Core consumes the #262 pure group-selection core and the policy-manager
 * registry here once per `registryView` read and hands the resulting facts to
 * the pure relation projection. This module is the only place that reads
 * manager state, resolves effective selection / ownership and enumerates stored
 * records for orphan diagnostics; the relation projection itself stays pure.
 */
import { GENERIC_MANAGER_ID } from '../contract/index.ts'
import { resolveGroupSelection } from './group-selection.ts'
import { createPolicyManagement, resolveResourceOwnership } from './policy-managers.ts'
import type {
  GroupSelectionListEntry,
  GroupSelectionRecord,
  GroupSelectionResolution,
  GroupSelectionState,
  ManagementDiagnostic,
  PolicyManager,
  PolicyManagerContext,
  PolicyManagerOutcome,
  PolicyManagers,
  PolicyManagerResult,
  ResourceIdentity,
  ResourceOwner,
  ResourceOwnershipResolution,
  ResourceScope,
  UnlinkedCause,
} from '../contract/index.ts'
import type { GroupManagementFacts, GroupReadFacts, RegistryGroupReads } from './registry-relation.ts'

/** One model group key and its effective members E (in member order). */
export interface GroupReadTarget {
  readonly groupKey: string
  readonly effectiveMembers: readonly string[]
}

/** Same-generation inputs for one model-view group read. */
export interface GroupReadInput {
  readonly groups: readonly GroupReadTarget[]
  readonly managers?: PolicyManagers | undefined
  /** Optional provider/host owner declaration for a group selection resource; absent means the generic manager. */
  readonly ownerOf?: ((groupKey: string) => ResourceOwner | undefined) | undefined
  readonly scope: ResourceScope
  readonly context: PolicyManagerContext
}

interface StoredGroupSelection extends GroupSelectionListEntry {
  readonly managerId: string
}

function resourceOf(groupKey: string, scope: ResourceScope): ResourceIdentity {
  return { kind: 'model-prompt-group-selection', key: groupKey, scope }
}

function declarationOf(groupKey: string, scope: ResourceScope, owner: ResourceOwner | undefined): {
  readonly resource: ResourceIdentity
  readonly owner?: ResourceOwner | undefined
} {
  return {
    resource: resourceOf(groupKey, scope),
    ...(owner === undefined ? {} : { owner }),
  }
}

function managementOf(
  ownership: ResourceOwnershipResolution,
  owner: ResourceOwner | undefined,
  resolution: GroupSelectionResolution,
): GroupManagementFacts {
  if (ownership.state === 'host') {
    return { kind: 'host', status: ownership.hostState ?? 'host-owned' }
  }
  const unlinkedCause: UnlinkedCause | undefined = ownership.unlinkedCause
    ?? resolution.unlinkedCause
    ?? (resolution.status === 'unlinked' || ownership.state === 'unlinked' ? 'registry-unavailable' : undefined)
  if (owner?.ownerKind === 'provider') {
    if (ownership.state === 'unlinked' || resolution.status === 'unlinked') {
      return {
        kind: 'provider',
        status: 'unlinked',
        reference: owner.ref,
        ...(unlinkedCause === undefined ? {} : { unlinkedCause }),
      }
    }
    return { kind: 'provider', status: 'linked', reference: owner.ref }
  }
  if (ownership.state === 'unlinked' || resolution.status === 'unlinked') {
    return {
      kind: 'generic',
      status: 'unlinked',
      ...(unlinkedCause === undefined ? {} : { unlinkedCause }),
    }
  }
  return { kind: 'generic', status: 'linked' }
}

function outcomeDiagnostic(outcome: PolicyManagerOutcome, managerId: string): ManagementDiagnostic {
  switch (outcome) {
    case 'capability-missing':
      return { code: 'capability-missing', managerId, operation: 'read' }
    case 'read-only':
      return { code: 'read-only-layer', managerId, operation: 'read' }
    case 'unavailable':
      return { code: 'unavailable-layer', managerId, operation: 'read' }
    case 'corrupt':
      return { code: 'corrupt-group-state', managerId }
    case 'unlinked':
      return { code: 'unlinked-owner', managerId }
    case 'host-owned':
      return { code: 'host-resource', managerId }
    case 'unknown':
      return { code: 'unknown-result', managerId, operation: 'read' }
    default:
      return { code: 'manager-failure', managerId, operation: 'read' }
  }
}

function diagnosticKey(diagnostic: ManagementDiagnostic): string {
  return JSON.stringify([
    diagnostic.code,
    diagnostic.resource?.kind,
    diagnostic.resource?.key,
    diagnostic.resource?.scope,
    diagnostic.groupKey,
    diagnostic.entry,
    diagnostic.entries,
    diagnostic.managerId,
    diagnostic.layer,
    diagnostic.path,
    diagnostic.operation,
    diagnostic.unlinkedCause,
    diagnostic.conflictOwner?.ownerKind,
    diagnostic.conflictOwner?.ownerKind === 'provider' ? diagnostic.conflictOwner.ref.id : diagnostic.conflictOwner?.state,
  ])
}

function dedupeDiagnostics(diagnostics: readonly ManagementDiagnostic[]): readonly ManagementDiagnostic[] {
  const seen = new Set<string>()
  const result: ManagementDiagnostic[] = []
  for (const diagnostic of diagnostics) {
    const key = diagnosticKey(diagnostic)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(diagnostic)
  }
  return result
}

function groupDiagnostics(
  diagnostics: readonly ManagementDiagnostic[],
  groupKey: string,
): readonly ManagementDiagnostic[] {
  return dedupeDiagnostics(diagnostics.map((diagnostic) => (
    diagnostic.groupKey === undefined ? { ...diagnostic, groupKey } : diagnostic
  )))
}

function validRecord(value: unknown): value is GroupSelectionRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  if (record['mode'] !== 'all' && record['mode'] !== 'none' && record['mode'] !== 'custom') return false
  if (record['active'] === undefined) return true
  return Array.isArray(record['active']) && record['active'].every((name) => typeof name === 'string')
}

function validListEntry(value: unknown): value is GroupSelectionListEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const entry = value as Record<string, unknown>
  if (typeof entry['groupKey'] !== 'string' || typeof entry['layer'] !== 'string') return false
  if (entry['path'] !== undefined && typeof entry['path'] !== 'string') return false
  return validRecord(entry['record'])
}

async function listStoredGroupSelections(
  managers: PolicyManagers,
  context: PolicyManagerContext,
  diagnostics: ManagementDiagnostic[],
): Promise<readonly StoredGroupSelection[]> {
  const all: PolicyManager[] = []
  if (managers.genericManager !== undefined) all.push(managers.genericManager)
  try {
    all.push(...managers.listPolicyManagers())
  } catch {
    diagnostics.push({ code: 'manager-failure', managerId: GENERIC_MANAGER_ID, operation: 'read' })
  }
  const stored: StoredGroupSelection[] = []
  for (const manager of all) {
    let result: PolicyManagerResult<readonly GroupSelectionListEntry[]>
    try {
      result = await manager.listGroupSelections({ context })
    } catch {
      diagnostics.push({ code: 'manager-failure', managerId: manager.id, operation: 'read' })
      continue
    }
    if (result === null || typeof result !== 'object' || typeof result.outcome !== 'string') {
      diagnostics.push({ code: 'unknown-result', managerId: manager.id, operation: 'read' })
      continue
    }
    if (result.outcome === 'ok') {
      for (const diagnostic of result.diagnostics ?? []) diagnostics.push(diagnostic)
      if (!Array.isArray(result.value)) {
        diagnostics.push({ code: 'unknown-result', managerId: manager.id, operation: 'read' })
        continue
      }
      for (const entry of result.value) {
        if (!validListEntry(entry)) {
          diagnostics.push({ code: 'unknown-result', managerId: manager.id, operation: 'read' })
          continue
        }
        stored.push({ ...entry, managerId: manager.id })
      }
      continue
    }
    if (result.diagnostics !== undefined && result.diagnostics.length > 0) {
      diagnostics.push(...result.diagnostics)
    } else {
      diagnostics.push(outcomeDiagnostic(result.outcome, manager.id))
    }
  }
  return stored
}

function unmanagedFacts(
  target: GroupReadTarget,
  scope: ResourceScope,
  owner: ResourceOwner | undefined,
): GroupReadFacts {
  const declaration = declarationOf(target.groupKey, scope, owner)
  const ownership = resolveResourceOwnership(declaration, undefined)
  const ref = owner?.ownerKind === 'provider' ? owner.ref : undefined
  const state: GroupSelectionState = ownership.state === 'host'
    ? { kind: 'host' }
    : {
        kind: 'unlinked',
        ...(ref === undefined ? {} : { owner: ref }),
        unlinkedCause: ownership.unlinkedCause ?? 'registry-unavailable',
      }
  const selection = resolveGroupSelection({
    groupKey: target.groupKey,
    effectiveMembers: target.effectiveMembers,
    state,
    defaultMode: 'all',
    ...(ref === undefined ? {} : { managerId: ref.id }),
  })
  const normalized: GroupSelectionResolution = {
    ...selection,
    diagnostics: groupDiagnostics(selection.diagnostics, target.groupKey),
  }
  return { selection: normalized, management: managementOf(ownership, owner, normalized) }
}

/**
 * Read all group selection / management facts for one registry view generation.
 * Known groups resolve through the policy-manager route (ownership, default
 * mode, failure / corruption / unused-owner diagnostics); stored records whose
 * group has no effective members never become fake empty groups and are
 * reported as view-level orphan diagnostics instead.
 */
export async function readGroupFacts(input: GroupReadInput): Promise<RegistryGroupReads> {
  const facts: Record<string, GroupReadFacts> = {}
  const diagnostics: ManagementDiagnostic[] = []
  const managers = input.managers
  if (managers === undefined) {
    for (const target of input.groups) {
      facts[target.groupKey] = unmanagedFacts(target, input.scope, input.ownerOf?.(target.groupKey))
    }
    return { facts, diagnostics }
  }
  const management = createPolicyManagement(managers)
  for (const target of input.groups) {
    const owner = input.ownerOf?.(target.groupKey)
    const resolution = await management.readGroupSelection({
      groupKey: target.groupKey,
      scope: input.scope,
      ...(owner === undefined ? {} : { owner }),
      context: input.context,
      effectiveMembers: target.effectiveMembers,
    })
    const normalized: GroupSelectionResolution = {
      ...resolution,
      diagnostics: groupDiagnostics(resolution.diagnostics, target.groupKey),
    }
    const ownership = resolveResourceOwnership(declarationOf(target.groupKey, input.scope, owner), managers)
    facts[target.groupKey] = {
      selection: normalized,
      management: managementOf(ownership, owner, normalized),
    }
  }

  const known = new Set(input.groups.map((target) => target.groupKey))
  const stored = await listStoredGroupSelections(managers, input.context, diagnostics)
  const orphans = new Map<string, StoredGroupSelection>()
  for (const entry of stored) {
    if (known.has(entry.groupKey) || orphans.has(entry.groupKey)) continue
    orphans.set(entry.groupKey, entry)
  }
  for (const [groupKey, entry] of orphans) {
    const owner = input.ownerOf?.(groupKey)
    const resolution = await management.readGroupSelection({
      groupKey,
      scope: input.scope,
      ...(owner === undefined ? {} : { owner }),
      context: input.context,
      effectiveMembers: [],
    })
    const orphanDiagnostics = [...groupDiagnostics(resolution.diagnostics, groupKey)]
    if (!orphanDiagnostics.some((diagnostic) => diagnostic.code === 'orphan-group-record')) {
      orphanDiagnostics.push({
        code: 'orphan-group-record',
        groupKey,
        managerId: entry.managerId,
        layer: entry.layer,
        ...(entry.path === undefined ? {} : { path: entry.path }),
      })
    }
    if (resolution.status === 'resolved' && !orphanDiagnostics.some((diagnostic) => diagnostic.code === 'empty-group')) {
      orphanDiagnostics.push({ code: 'empty-group', groupKey })
    }
    if (entry.record.mode === 'custom') {
      for (const name of entry.record.active) {
        if (orphanDiagnostics.some((diagnostic) => diagnostic.code === 'stale-active-entry' && diagnostic.entry === name)) continue
        orphanDiagnostics.push({ code: 'stale-active-entry', groupKey, entry: name })
      }
    }
    diagnostics.push(...orphanDiagnostics)
  }
  return { facts, diagnostics: dedupeDiagnostics(diagnostics) }
}
