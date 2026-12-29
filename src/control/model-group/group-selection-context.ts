/**
 * Group-selection write context planning (#296 / #309 / #310): key /
 * ownership / layer / capability validation, manager resolution read, target
 * plan and base assembly. Domain errors stay data rejections, never throws.
 */
import { groupKeyProblem } from '../../catalog/index.ts'
import { createPolicyManagement } from './group-management.ts'
import { groupSelectionDeclarationOf, groupSelectionResourceOf, managerOperationOf } from './group-protocol.ts'
import { groupSelectionBaseOf } from './group-selection-base.ts'
import {
  groupSelectionRejection,
  planGroupSelectionTarget,
} from './group-selection-write.ts'
import { GENERIC_MANAGER_ID, POLICY_MANAGER_REQUIRED_CAPABILITIES } from '../../contract/index.ts'

import type {
  GroupSelectionResolution,
  ManagementDiagnostic,
  PolicyManager,
  PolicyManagerContext,
  PolicyManagerLayer,
  PolicyManagerOutcome,
  PolicyManagers,
  ResourceOwnershipResolution,
} from '../../contract/index.ts'
import type { PolicyManagement } from './group-management.ts'
import type { GroupSelectionPlan } from './group-write-contract.ts'
import type { WriteBaseDigest, WriteRejection, WriteRejectionCode } from '../write-kernel/index.ts'
import type { GroupSelectionTargetResult, NormalizedGroupSelectionRequest } from './group-selection-write.ts'

/** One resolved group-selection write scope (requested cwd plus the single project root). */
export interface GroupSelectionWriteScope {
  readonly requestedCwd: string | null
  readonly projectRoot: string | null
}

/**
 * Narrow dependency input of one group-selection write plan (#296 / #310).
 * The parent core resolves scope, reads the merged snapshot for E and builds
 * the policy-manager context; the model-group subpackage owns every domain
 * validation / rejection / plan / base rule.
 */
export interface GroupSelectionWriteContextInput {
  readonly normalized: NormalizedGroupSelectionRequest
  readonly scope: GroupSelectionWriteScope
  readonly resourceScope: 'project' | 'user'
  readonly context: PolicyManagerContext
  readonly effectiveMembers: readonly string[]
  readonly managers: PolicyManagers | undefined
  readonly digest: WriteBaseDigest | undefined
}

/** Resolved plan context shared by plan and apply (core only orchestrates its calls). */
export interface GroupSelectionWriteContext {
  readonly normalized: NormalizedGroupSelectionRequest
  readonly scope: GroupSelectionWriteScope
  readonly resourceScope: 'project' | 'user'
  readonly context: PolicyManagerContext
  readonly management?: PolicyManagement | undefined
  readonly manager?: PolicyManager | undefined
  readonly ownership?: ResourceOwnershipResolution | undefined
  readonly layers: readonly PolicyManagerLayer[]
  readonly layer?: PolicyManagerLayer | undefined
  readonly resolution?: GroupSelectionResolution | undefined
  readonly target: GroupSelectionTargetResult
  readonly localManager: boolean
  readonly plan: GroupSelectionPlan
}

/**
 * Build the full group-selection write context: key / ownership / layer /
 * capability validation, manager resolution read, target plan and independent
 * read-set base (#296). Errors stay data rejections, never throws.
 */
export async function buildGroupSelectionWriteContext(input: GroupSelectionWriteContextInput): Promise<GroupSelectionWriteContext> {
  const { normalized, scope, resourceScope, context, effectiveMembers, managers: rawManagers, digest } = input
  const setupRejections: WriteRejection[] = []
  const setupDiagnostics: ManagementDiagnostic[] = []
  const pushRejection = (
    code: WriteRejectionCode,
    messageKey: WriteRejection['messageKey'],
    wording: string,
    params?: Readonly<Record<string, string | number>>,
    outcome?: PolicyManagerOutcome,
    diagnostics?: readonly ManagementDiagnostic[],
  ): void => {
    if (setupRejections.some((existing) => existing.code === code)) return
    setupRejections.push(groupSelectionRejection(code, messageKey, wording, {
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      ...(params === undefined ? {} : { params }),
      ...(outcome === undefined ? {} : { outcome }),
      ...(diagnostics === undefined ? {} : { diagnostics }),
    }))
    if (diagnostics !== undefined) setupDiagnostics.push(...diagnostics)
  }

  const keyProblem = groupKeyProblem(normalized.group)
  if (keyProblem !== undefined) {
    pushRejection(
      'invalid-group-key',
      'diagnostic.write.invalidGroupKey',
      'invalid group key "' + normalized.group + '": ' + keyProblem,
      { group: normalized.group, reason: keyProblem },
    )
  }

  let management: PolicyManagement | undefined
  let ownership: ResourceOwnershipResolution | undefined
  let manager: PolicyManager | undefined
  let layers: readonly PolicyManagerLayer[] = []
  let layer: PolicyManagerLayer | undefined
  let resolution: GroupSelectionResolution | undefined
  let ownershipState: 'linked' | 'unlinked' | 'host' | 'unavailable' = 'unavailable'

  if (rawManagers === undefined) {
    pushRejection(
      'unlinked',
      'diagnostic.write.unlinked',
      'the policy manager registry is unavailable',
      { group: normalized.group },
      'unlinked',
      [{ code: 'unlinked-owner', resource: groupSelectionResourceOf(normalized.group, resourceScope), unlinkedCause: 'registry-unavailable' }],
    )
  } else {
    management = createPolicyManagement(rawManagers)
    const declaration = groupSelectionDeclarationOf(normalized.group, resourceScope)
    ownership = management.resolveOwnership(declaration)
    ownershipState = ownership.state
    if (ownership.state === 'host') {
      pushRejection(
        'host-owned',
        'diagnostic.write.hostOwned',
        'host resources are never writable through the group-selection write face',
        undefined,
        'host-owned',
        ownership.diagnostics,
      )
    } else if (ownership.state === 'unlinked') {
      const cause = ownership.unlinkedCause
      if (cause === 'capability-missing') {
        pushRejection(
          'capability-missing',
          'diagnostic.write.capabilityMissing',
          'the policy manager lacks the manageConfig capability',
          { operation: 'read', capabilities: 'manageConfig' },
          'capability-missing',
          ownership.diagnostics,
        )
      } else {
        pushRejection(
          'unlinked',
          'diagnostic.write.unlinked',
          'resource "' + normalized.group + '" is unlinked (' + (cause ?? 'unknown') + ')',
          { group: normalized.group },
          'unlinked',
          ownership.diagnostics,
        )
      }
    } else {
      manager = ownership.manager
      if (manager === undefined) {
        pushRejection(
          'unlinked',
          'diagnostic.write.unlinked',
          'resource "' + normalized.group + '" has no linked policy manager',
          { group: normalized.group },
          'unlinked',
          ownership.diagnostics,
        )
      } else {
        try {
          layers = [...manager.listLayers(context)]
        } catch {
          layers = []
          pushRejection(
            'manager-failure',
            'diagnostic.write.managerFailure',
            'the policy manager failed to list its layers',
            { operation: normalized.operation },
            'failure',
            [{ code: 'manager-failure', resource: declaration.resource, managerId: manager.id, operation: 'read' }],
          )
        }
        if (setupRejections.some((existing) => existing.code === 'manager-failure')) {
          layer = undefined
        } else {
          layer = layers.find((candidate) => candidate.name === normalized.layer)
          if (layer === undefined) {
            pushRejection(
              'unknown-layer',
              'diagnostic.write.unknownLayer',
              'the policy manager does not declare target layer "' + normalized.layer + '"',
              { layer: normalized.layer },
            )
          } else if (!layer.writable) {
            pushRejection(
              'read-only',
              'diagnostic.write.readOnly.notUserEditable',
              'layer "' + layer.name + '" is read-only',
              { source: layer.name },
            )
          }
          const requiredOperation = managerOperationOf(normalized.operation)
          const missing = POLICY_MANAGER_REQUIRED_CAPABILITIES[requiredOperation]
            .filter((capability) => manager?.capabilities?.[capability] !== true)
          if (missing.length > 0) {
            pushRejection(
              'capability-missing',
              'diagnostic.write.capabilityMissing',
              'the policy manager lacks capabilities required for "' + requiredOperation + '": ' + missing.join(', '),
              { operation: requiredOperation, capabilities: missing.join(', ') },
              'capability-missing',
              [{ code: 'capability-missing', resource: declaration.resource, managerId: manager.id, operation: requiredOperation }],
            )
          }
          resolution = await management.readGroupSelection({
            groupKey: normalized.group,
            scope: resourceScope,
            context,
            effectiveMembers,
          })
          switch (resolution.status) {
            case 'resolved': {
              const unavailable = resolution.diagnostics.find((diagnostic) => diagnostic.code === 'unavailable-layer')
              if (unavailable !== undefined) {
                pushRejection(
                  'unavailable-layer',
                  'diagnostic.write.unavailableLayer',
                  'target layer "' + normalized.layer + '" is unavailable',
                  { layer: normalized.layer },
                  'unavailable',
                  [unavailable],
                )
              }
              break
            }
            case 'corrupt':
              pushRejection(
                'corrupt-group-state',
                'diagnostic.write.corruptGroupState',
                'the group state is corrupt; refusing to write and leaving it untouched',
                undefined,
                'corrupt',
                resolution.diagnostics,
              )
              break
            case 'unlinked':
              pushRejection(
                'unlinked',
                'diagnostic.write.unlinked',
                'resource "' + normalized.group + '" is unlinked',
                { group: normalized.group },
                'unlinked',
                resolution.diagnostics,
              )
              break
            case 'host':
              pushRejection(
                'host-owned',
                'diagnostic.write.hostOwned',
                'host resources are never writable through the group-selection write face',
                undefined,
                'host-owned',
                resolution.diagnostics,
              )
              break
            case 'failed': {
              const first = resolution.diagnostics[0]
              switch (first?.code) {
                case 'read-only-layer':
                  pushRejection(
                    'read-only',
                    'diagnostic.write.readOnly.notUserEditable',
                    'the policy manager reports group "' + normalized.group + '" is read-only',
                    { operation: normalized.operation },
                    'read-only',
                    resolution.diagnostics,
                  )
                  break
                case 'capability-missing':
                  pushRejection(
                    'capability-missing',
                    'diagnostic.write.capabilityMissing',
                    'the policy manager lacks capabilities required for "' + requiredOperation + '": manageConfig',
                    { operation: requiredOperation, capabilities: 'manageConfig' },
                    'capability-missing',
                    resolution.diagnostics,
                  )
                  break
                case 'unknown-result':
                  pushRejection(
                    'manager-unknown',
                    'diagnostic.write.managerUnknown',
                    'the policy manager returned an unknown result for "' + normalized.operation + '"',
                    { operation: normalized.operation },
                    'unknown',
                    resolution.diagnostics,
                  )
                  break
                case 'unavailable-layer':
                  pushRejection(
                    'unavailable-layer',
                    'diagnostic.write.unavailableLayer',
                    'target layer "' + normalized.layer + '" is unavailable',
                    { layer: normalized.layer },
                    'unavailable',
                    resolution.diagnostics,
                  )
                  break
                default:
                  pushRejection(
                    'manager-failure',
                    'diagnostic.write.managerFailure',
                    'the policy manager failed while reading group "' + normalized.group + '"',
                    { operation: normalized.operation },
                    'failure',
                    resolution.diagnostics,
                  )
              }
              break
            }
          }
        }
      }
    }
  }

  let target: GroupSelectionTargetResult = {
    deleteRecord: false,
    unchanged: false,
    rejections: [],
  }
  if (setupRejections.length === 0 && resolution !== undefined && resolution.status === 'resolved') {
    target = planGroupSelectionTarget({
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      ...(normalized.entry === undefined ? {} : { entry: normalized.entry }),
      resolution,
    })
  }
  const rejections: readonly WriteRejection[] = [...setupRejections, ...target.rejections]
  const base = groupSelectionBaseOf({
    cwd: scope.requestedCwd,
    projectRoot: scope.projectRoot,
    resourceScope,
    group: normalized.group,
    targetLayer: normalized.layer,
    layers: layers.map((entry) => ({
      name: entry.name,
      ...(entry.source === undefined ? {} : { source: entry.source }),
      ...(entry.path === undefined ? {} : { path: entry.path }),
      writable: entry.writable,
    })),
    effectiveMembers,
    ...(resolution === undefined ? {} : { resolution }),
    ownershipState,
    ...(ownership?.diagnostics === undefined ? {} : { ownershipDiagnostics: ownership.diagnostics }),
    ...(setupDiagnostics.length === 0 ? {} : { setupDiagnostics }),
  }, digest)
  const managerId = manager?.id ?? ownership?.managerId
  const plan: GroupSelectionPlan = {
    group: normalized.group,
    layer: normalized.layer,
    operation: normalized.operation,
    ...(normalized.entry === undefined ? {} : { entry: normalized.entry }),
    effectiveMembers,
    ...(target.selection === undefined ? {} : { selection: target.selection }),
    rejections,
    base,
    unchanged: rejections.length === 0 && target.unchanged,
    ...(managerId === undefined ? {} : { managerId }),
  }
  return {
    normalized,
    scope,
    resourceScope,
    context,
    ...(management === undefined ? {} : { management }),
    ...(manager === undefined ? {} : { manager }),
    ...(ownership === undefined ? {} : { ownership }),
    layers,
    ...(layer === undefined ? {} : { layer }),
    ...(resolution === undefined ? {} : { resolution }),
    target,
    localManager: manager?.id === GENERIC_MANAGER_ID,
    plan,
  }
}

/** Rejection when the policy-manager registry is unavailable while applying. */
export function groupSelectionUnavailableRejection(normalized: NormalizedGroupSelectionRequest): WriteRejection {
  const params = { group: normalized.group, layer: normalized.layer, operation: normalized.operation }
  return groupSelectionRejection(
    'unlinked',
    'diagnostic.write.unlinked',
    'the policy manager registry is unavailable',
    {
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      params,
      outcome: 'unlinked',
    },
  )
}

/** Rejection for the defensive no-target-selection branch in apply. */
export function groupSelectionInvalidSelectionRejection(normalized: NormalizedGroupSelectionRequest): WriteRejection {
  const params = { group: normalized.group, layer: normalized.layer, operation: normalized.operation }
  return groupSelectionRejection(
    'invalid-selection',
    'diagnostic.write.invalidSelection',
    'the group selection plan has no canonical target selection',
    {
      group: normalized.group,
      layer: normalized.layer,
      operation: normalized.operation,
      params,
    },
  )
}
