/**
 * Public entry of the control write-kernel subpackage (#292 / #306).
 *
 * Matrix layer `control/write-kernel` (not browser-safe); parent `control` and
 * group-write code consume the kernel only through this entry. It exposes the
 * per-core `createWriteKernel` / `WriteKernel` facade, shared coordination and
 * baseline helpers (`writeBaseOf`, `writePreparedFile`, `planDocumentEdits`),
 * dependency-free pure leaves (model landing and group-key validation) and the
 * moved pure contract types. Internal seams (read-set capture, request
 * validation, base manifest, `planResourceEdits`, `planRegistryResource`,
 * `commitPlan` / `atomicWriteFile`, digest target/read helpers and
 * `WriteDigestError`) are intentionally not exported here; only
 * `test/control-write-kernel-internal.test.ts` deep-imports them.
 */
export { createWriteKernel } from './kernel.ts'
export type {
  RegistryMemberPlanInput,
  RegistryMemberPlanOutcome,
  WriteCallOptions,
  WriteKernel,
  WriteKernelDependencies,
} from './kernel.ts'
export { writeBaseOf } from './resource-writes.ts'
export type { UnchangedWriteFile, WriteBaseDigest, WriteScopeSnapshot } from './resource-writes.ts'
export { planDocumentEdits, writePreparedFile } from './writes.ts'
export { modelLandingOf, isReadOnlyModelEntry } from './model-entry.ts'
export type {
  ModelLanding,
  ModelLandingBase,
  ModelLandingReadOnlyReason,
  ReadOnlyModelLanding,
  WritableModelLanding,
} from './model-entry.ts'
export { groupKeyProblem, MAX_GROUP_KEY_LENGTH } from './group-key.ts'
export type {
  AddAliasRegistryEdit,
  AddModelRegistryEdit,
  AliasRegistryEditBase,
  DeleteAliasRegistryEdit,
  DeleteModelRegistryEdit,
  ModelRegistryEditBase,
  RegistryAddEditBase,
  RegistryEdit,
  RegistryEditBase,
  RegistryEditKind,
  RemapAliasRegistryEdit,
  SetAvailableRegistryEdit,
  SetModelGroupRegistryEdit,
  SetSysPromptRegistryEdit,
} from './registry-edit-contract.ts'
export type {
  ResourceApplyResult,
  ResourceWriteAuthority,
  ResourceWriteEdit,
  ResourceWriteRepresentation,
  ResourceWriteRequest,
  WriteFailure,
  WriteFailureCode,
  WritePlan,
  WritePlanEntry,
  WriteRejection,
  WriteRejectionCode,
  WriteReport,
  WriteResourceKind,
  WriteResourceTarget,
  WriteResult,
  WriteResultBase,
  WriteSuccess,
} from './write-contract.ts'
