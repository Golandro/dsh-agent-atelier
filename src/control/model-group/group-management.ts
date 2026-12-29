/**
 * Managed group-selection routing over one policy manager registry (#262 /
 * #295 / #308). This route belongs to the model-group subpackage; the generic
 * registry / ownership / capability prevalidation / call primitives stay in
 * `control/policy-management`. It never performs storage I/O itself, never
 * probes manager methods (explicit capability bits only) and reports failures /
 * unknown results as data without falling back to the generic manager.
 */
import {
  callPolicyManager,
  isPolicyManagerOutcome,
  missingPolicyCapabilities,
  resolveResourceOwnership,
  resolveResourceOwnerships,
} from '../policy-management/index.ts'
import { normalizeSelectionRecord, resolveGroupSelection } from './read.ts'

import type {
  GroupSelectionDefaultMode,
  GroupSelectionRecord,
  GroupSelectionResolution,
  GroupSelectionState,
  GroupSelectionWriteResult,
  ManagementDiagnostic,
  PolicyManager,
  PolicyManagerContext,
  PolicyManagerOperation,
  PolicyManagerOutcome,
  PolicyManagerResult,
  PolicyManagers,
  ResourceDeclaration,
  ResourceIdentity,
  ResourceOwner,
  ResourceOwnershipIndex,
  ResourceOwnershipResolution,
} from '../../contract/index.ts'

/** Input of {@link PolicyManagement.readGroupSelection}. */
export interface GroupSelectionRouteBase {
  readonly groupKey: string
  readonly scope: ResourceIdentity['scope']
  readonly owner?: ResourceOwner | undefined
  readonly context: PolicyManagerContext
}

/** Read route input: ownership plus the effective members E of the group. */
export interface GroupSelectionRouteReadInput extends GroupSelectionRouteBase {
  readonly effectiveMembers: readonly string[]
}

/** Apply route input: target manager layer and the canonical selection record. */
export interface GroupSelectionRouteApplyInput extends GroupSelectionRouteBase {
  readonly layer: string
  readonly selection: GroupSelectionRecord
}

/** Delete route input: explicit orphan-record cleanup target. */
export interface GroupSelectionRouteDeleteInput extends GroupSelectionRouteBase {
  readonly layer: string
}

/** Unlink route input: one target entry plus the effective members E. */
export interface GroupSelectionRouteUnlinkInput extends GroupSelectionRouteBase {
  readonly layer: string
  readonly entry: string
  readonly effectiveMembers: readonly string[]
}

/** Managed group selection routing over one policy manager registry. */
export interface PolicyManagement {
  readonly managers: PolicyManagers
  readonly genericManager: PolicyManager
  readonly allIn: boolean
  resolveOwnership(declaration: ResourceDeclaration): ResourceOwnershipResolution
  resolveOwnerships(declarations: readonly ResourceDeclaration[]): ResourceOwnershipIndex
  readGroupSelection(input: GroupSelectionRouteReadInput): Promise<GroupSelectionResolution>
  applyGroupSelection(input: GroupSelectionRouteApplyInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
  deleteGroupSelection(input: GroupSelectionRouteDeleteInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
  unlinkGroupSelection(input: GroupSelectionRouteUnlinkInput): Promise<PolicyManagerResult<GroupSelectionWriteResult>>
}

function managerDefaultMode(manager: PolicyManager): GroupSelectionDefaultMode {
  return manager.defaultSelectionMode === 'none' ? 'none' : 'all'
}

function diagnosticForOutcome(
  outcome: PolicyManagerOutcome,
  managerId: string,
  operation: PolicyManagerOperation,
  resource: ResourceIdentity,
): ManagementDiagnostic {
  const code = outcome === 'capability-missing'
    ? 'capability-missing'
    : outcome === 'read-only'
      ? 'read-only-layer'
      : outcome === 'unavailable'
        ? 'unavailable-layer'
        : outcome === 'unknown'
          ? 'unknown-result'
          : outcome === 'corrupt'
            ? 'corrupt-group-state'
            : 'manager-failure'
  return { code, managerId, operation, resource }
}

function failedResolution(
  groupKey: string,
  effectiveMembers: readonly string[],
  allIn: boolean,
  managerId: string | undefined,
  diagnostics: readonly ManagementDiagnostic[],
): GroupSelectionResolution {
  return {
    groupKey,
    status: 'failed',
    configured: false,
    active: [],
    effectiveMembers: [...effectiveMembers],
    activeMembers: allIn ? [...effectiveMembers] : [],
    staleActive: [],
    orphan: false,
    ...(managerId === undefined ? {} : { managerId }),
    allIn,
    diagnostics,
  }
}

/** Create the managed routing face over one policy manager registry. */
export function createPolicyManagement(managers: PolicyManagers): PolicyManagement {
  const allIn = managers.allIn === true

  function declarationOf(base: GroupSelectionRouteBase): ResourceDeclaration {
    return {
      resource: { kind: 'model-prompt-group-selection', key: base.groupKey, scope: base.scope },
      ...(base.owner === undefined ? {} : { owner: base.owner }),
    }
  }

  async function routeWrite(
    base: GroupSelectionRouteBase,
    operation: Exclude<PolicyManagerOperation, 'read'>,
    invoke: (manager: PolicyManager) => Promise<PolicyManagerResult<GroupSelectionWriteResult>>,
  ): Promise<PolicyManagerResult<GroupSelectionWriteResult>> {
    const declaration = declarationOf(base)
    const ownership = resolveResourceOwnership(declaration, managers)
    if (ownership.state === 'host') {
      return {
        outcome: 'host-owned',
        diagnostics: [{ code: 'host-resource', resource: declaration.resource }],
      }
    }
    if (ownership.state === 'unlinked') {
      return { outcome: 'unlinked', diagnostics: ownership.diagnostics }
    }
    const manager = ownership.manager
    if (manager === undefined) {
      return {
        outcome: 'unlinked',
        diagnostics: [{ code: 'unlinked-owner', resource: declaration.resource, unlinkedCause: 'registry-unavailable' }],
      }
    }
    const missing = missingPolicyCapabilities(manager, operation)
    if (missing.length > 0) {
      return {
        outcome: 'capability-missing',
        diagnostics: [{ code: 'capability-missing', resource: declaration.resource, managerId: manager.id, operation }],
      }
    }
    const call = await callPolicyManager(manager, invoke)
    if (call.kind === 'failure') {
      return {
        outcome: 'failure',
        diagnostics: [{ code: 'manager-failure', resource: declaration.resource, managerId: manager.id, operation }],
      }
    }
    if (call.kind === 'unknown') {
      return {
        outcome: 'unknown',
        diagnostics: [{ code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation }],
      }
    }
    const result = call.result
    if (!isPolicyManagerOutcome(result.outcome)) {
      return {
        outcome: 'unknown',
        diagnostics: [{ code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation }],
      }
    }
    return result
  }

  return {
    managers,
    genericManager: managers.genericManager,
    allIn,
    resolveOwnership: (declaration) => resolveResourceOwnership(declaration, managers),
    resolveOwnerships: (declarations) => resolveResourceOwnerships(declarations, managers),
    async readGroupSelection(input: GroupSelectionRouteReadInput): Promise<GroupSelectionResolution> {
      const declaration = declarationOf(input)
      const ownership = resolveResourceOwnership(declaration, managers)
      if (ownership.state === 'host') {
        return resolveGroupSelection({
          groupKey: input.groupKey,
          effectiveMembers: input.effectiveMembers,
          state: { kind: 'host' },
          defaultMode: 'all',
          allIn,
        })
      }
      if (ownership.state === 'unlinked' || ownership.manager === undefined) {
        const ref = ownership.owner?.ownerKind === 'provider' ? ownership.owner.ref : undefined
        const state: GroupSelectionState = {
          kind: 'unlinked',
          owner: ref,
          unlinkedCause: ownership.unlinkedCause ?? 'registry-unavailable',
          diagnostics: ownership.diagnostics,
        }
        return resolveGroupSelection({
          groupKey: input.groupKey,
          effectiveMembers: input.effectiveMembers,
          state,
          defaultMode: 'all',
          ...(ref === undefined ? {} : { managerId: ref.id }),
          allIn,
        })
      }
      const manager = ownership.manager
      const missing = missingPolicyCapabilities(manager, 'read')
      if (missing.length > 0) {
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'capability-missing', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      const call = await callPolicyManager(manager, (item) =>
        item.readGroupSelection({ groupKey: input.groupKey, context: input.context }))
      if (call.kind === 'failure') {
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'manager-failure', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      if (call.kind === 'unknown') {
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      const result = call.result
      if (!isPolicyManagerOutcome(result.outcome)) {
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      if (result.outcome === 'ok') {
        const state = result.value
        if (state !== undefined && typeof state === 'object' && 'kind' in state) {
          return resolveGroupSelection({
            groupKey: input.groupKey,
            effectiveMembers: input.effectiveMembers,
            state,
            defaultMode: managerDefaultMode(manager),
            managerId: manager.id,
            allIn,
          })
        }
        return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
          { code: 'unknown-result', resource: declaration.resource, managerId: manager.id, operation: 'read' },
        ])
      }
      if (result.outcome === 'corrupt') {
        const state: GroupSelectionState = {
          kind: 'corrupt',
          diagnostics: result.diagnostics ?? [],
        }
        return resolveGroupSelection({
          groupKey: input.groupKey,
          effectiveMembers: input.effectiveMembers,
          state,
          defaultMode: managerDefaultMode(manager),
          managerId: manager.id,
          allIn,
        })
      }
      return failedResolution(input.groupKey, input.effectiveMembers, allIn, manager.id, [
        diagnosticForOutcome(result.outcome, manager.id, 'read', declaration.resource),
      ])
    },
    applyGroupSelection: (input) => routeWrite(input, 'apply', (manager) =>
      manager.applyGroupSelection({
        groupKey: input.groupKey,
        layer: input.layer,
        selection: normalizeSelectionRecord(input.selection),
        context: input.context,
      })),
    deleteGroupSelection: (input) => routeWrite(input, 'delete', (manager) =>
      manager.deleteGroupSelection({
        groupKey: input.groupKey,
        layer: input.layer,
        context: input.context,
      })),
    unlinkGroupSelection: (input) => routeWrite(input, 'unlink', (manager) =>
      manager.unlinkGroupSelection({
        groupKey: input.groupKey,
        layer: input.layer,
        entry: input.entry,
        effectiveMembers: input.effectiveMembers,
        context: input.context,
      })),
  }
}
