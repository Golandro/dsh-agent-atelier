/**
 * Shared policy-manager protocol vocabulary for the model-group subpackage:
 * one group-selection resource identity / declaration helper and one domain
 * operation -> manager operation mapping (#295 / #309).
 */
import type { GroupSelectionOperationKind } from './group-operation.ts'
import type {
  PolicyManagerOperation,
  ResourceDeclaration,
  ResourceIdentity,
  ResourceOwner,
  ResourceScope,
} from '../../contract/index.ts'

/** The one resource identity of a model-prompt group-selection resource. */
export function groupSelectionResourceOf(groupKey: string, scope: ResourceScope): ResourceIdentity {
  return { kind: 'model-prompt-group-selection', key: groupKey, scope }
}

/** The resource declaration for one group-selection group (optional provider owner). */
export function groupSelectionDeclarationOf(
  groupKey: string,
  scope: ResourceScope,
  owner?: ResourceOwner | undefined,
): ResourceDeclaration {
  return {
    resource: groupSelectionResourceOf(groupKey, scope),
    ...(owner === undefined ? {} : { owner }),
  }
}

/** Map one normalized domain operation to the manager protocol operation. */
export function managerOperationOf(operation: GroupSelectionOperationKind): Exclude<PolicyManagerOperation, 'read'> {
  return operation === 'unlink' ? 'unlink' : operation === 'deleteGroupState' ? 'delete' : 'apply'
}
