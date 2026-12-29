/**
 * Public entry of the model-group subpackage (#295 / #296 / #308).
 *
 * Matrix layer `control/model-group` (not browser-safe). It owns the pure
 * group selection core, pure model-group facts, same-generation group reads,
 * the managed group-selection route and the built-in generic policy manager.
 * The relation core and projections import only the pure read narrow entry
 * (`./read.ts`); this full entry is for the parent control assembly root and
 * public re-exports. Private storage format (`group-state-file.ts`) is never
 * exported.
 */
export { normalizeSelectionRecord, resolveGroupSelection, unlinkSelectionEntry } from './read.ts'
export type {
  GroupDeclaredModelRef,
  GroupFacts,
  GroupFactsBuildInput,
  GroupManagementFacts,
  GroupManagementKind,
  GroupManagementStatus,
  GroupMemberFacts,
  GroupReadFacts,
  GroupSelectionFacts,
  GroupSelectionResolutionInput,
  GroupTriggerFacts,
  ModelEffectiveDisabledBy,
  ModelGroupState,
  RegistryGroupReads,
  UnlinkSelectionOutcome,
} from './read.ts'
export {
  buildGroups,
  compareCodepoint,
  declaredGroupOf,
  effectiveDisabledByOf,
  groupMemberOf,
  groupTriggersOf,
  modelGroupStateOf,
} from './read.ts'
export { createPolicyManagement } from './group-management.ts'
export type {
  GroupSelectionRouteApplyInput,
  GroupSelectionRouteBase,
  GroupSelectionRouteDeleteInput,
  GroupSelectionRouteReadInput,
  GroupSelectionRouteUnlinkInput,
  PolicyManagement,
} from './group-management.ts'
export { readGroupFacts } from './group-read.ts'
export type { GroupReadInput, GroupReadTarget } from './group-read.ts'
export { createGenericPolicyManager, MODEL_GROUP_STATE_FILE_NAME } from './generic-policy-manager.ts'
export type { GenericPolicyManagerDependencies } from './generic-policy-manager.ts'
export {
  currentSelectionOf,
  effectiveGroupMembersOf,
  groupEntryProblem,
  groupSelectionRejection,
  invertSelectionOf,
  isGroupSelectionStalePlan,
  MAX_GROUP_ENTRY_LENGTH,
  normalizeGroupSelectionRequest,
  planGroupSelectionTarget,
  sameSelection,
} from './group-selection-write.ts'
export type {
  GroupSelectionTargetInput,
  GroupSelectionTargetResult,
  NormalizedGroupSelectionRequest,
} from './group-selection-write.ts'
export { groupSelectionBaseOf } from './group-selection-base.ts'
export type {
  GroupSelectionBaseManifestInput,
  GroupSelectionLayerFacts,
} from './group-selection-base.ts'
export {
  buildGroupSelectionWriteContext,
  groupSelectionInvalidSelectionRejection,
  groupSelectionUnavailableRejection,
} from './group-selection-context.ts'
export type {
  GroupSelectionWriteContext,
  GroupSelectionWriteContextInput,
  GroupSelectionWriteScope,
} from './group-selection-context.ts'
export {
  groupSelectionPlanUnchangedReportOf,
  groupSelectionReportOf,
  groupSelectionWrittenReportOf,
  interpretGroupSelectionManagerResult,
  requireAuthoritativeGroupSelectionResolution,
} from './group-selection-report.ts'
export type {
  GroupSelectionManagerInterpretation,
  GroupSelectionManagerResultInput,
  GroupSelectionReportInput,
} from './group-selection-report.ts'
export {
  groupAvailabilityMembersOf,
  groupAvailabilityReportOf,
  groupAvailabilityUnchangedReportOf,
  normalizeGroupAvailabilityRequest,
  planGroupAvailability,
} from './group-availability-write.ts'
export type {
  GroupAvailabilityMemberFact,
  GroupAvailabilityPlanInput,
  GroupAvailabilityTargetPlan,
  NormalizedGroupAvailabilityRequest,
} from './group-availability-write.ts'
export type {
  GroupAvailabilityAction,
  GroupSelectionOperation,
  GroupSelectionOperationKind,
} from './group-operation.ts'
export type {
  GroupAvailabilityApplyResult,
  GroupAvailabilityRequest,
  GroupAvailabilitySkipped,
  GroupAvailabilityWriteReport,
  GroupSelectionApplyResult,
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from './group-write-contract.ts'
