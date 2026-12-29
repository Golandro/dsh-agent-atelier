/**
 * Shared policy-manager outcome -> management diagnostic mapping (#295 / #308).
 *
 * Both the managed group-selection route and the same-generation group read
 * consume this single code mapping; callers decide which optional fields
 * (resource / operation) accompany their diagnostic.
 */
import type {
  ManagementDiagnostic,
  ManagementDiagnosticCode,
  PolicyManagerOperation,
  PolicyManagerOutcome,
  ResourceIdentity,
} from '../../contract/index.ts'

/** Map a policy-manager outcome to its stable machine diagnostic code. */
export function managementDiagnosticCodeOf(outcome: PolicyManagerOutcome): ManagementDiagnosticCode {
  switch (outcome) {
    case 'capability-missing':
      return 'capability-missing'
    case 'read-only':
      return 'read-only-layer'
    case 'unavailable':
      return 'unavailable-layer'
    case 'corrupt':
      return 'corrupt-group-state'
    case 'unlinked':
      return 'unlinked-owner'
    case 'host-owned':
      return 'host-resource'
    case 'unknown':
      return 'unknown-result'
    default:
      return 'manager-failure'
  }
}

/** Build one management diagnostic from an outcome with optional context fields. */
export function outcomeDiagnosticOf(
  outcome: PolicyManagerOutcome,
  input: {
    readonly managerId: string
    readonly operation?: PolicyManagerOperation | undefined
    readonly resource?: ResourceIdentity | undefined
  },
): ManagementDiagnostic {
  return {
    code: managementDiagnosticCodeOf(outcome),
    ...(input.resource === undefined ? {} : { resource: input.resource }),
    managerId: input.managerId,
    ...(input.operation === undefined ? {} : { operation: input.operation }),
  }
}
