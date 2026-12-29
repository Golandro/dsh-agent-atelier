/**
 * Pure read narrow entry of the model-group subpackage (#296 / #308).
 *
 * Matrix layer `control/model-group` (not browser-safe). The relation core and
 * the two pure projections (`registry-view` / `prompt-lineage`) consume only
 * this entry, never the model-group public entry or any write / policy runtime;
 * it exposes the pure selection core plus pure group facts (all functions are
 * I/O-free and only depend on contract types and catalog pure leaves).
 */
export { normalizeSelectionRecord, resolveGroupSelection, unlinkSelectionEntry } from './group-selection.ts'
export type { GroupSelectionResolutionInput, UnlinkSelectionOutcome } from './group-selection.ts'
export {
  buildGroups,
  compareCodepoint,
  declaredGroupOf,
  effectiveDisabledByOf,
  groupMemberOf,
  groupTriggersOf,
  modelGroupStateOf,
} from './group-facts.ts'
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
  GroupTriggerFacts,
  ModelEffectiveDisabledBy,
  ModelGroupState,
  RegistryGroupReads,
} from './group-facts.ts'
