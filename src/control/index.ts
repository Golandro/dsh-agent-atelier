/**
 * Public entry of the control layer (ticket 11): the six-member control core,
 * the document port ticket 12 binds components to, the edits-in client port
 * both of ticket 12's adapters implement, and the one list-query evaluator.
 * The pure seams (`compose`, `planDocumentEdits`, the registry splice) and the
 * in-memory test adapter stay internal — tests import their modules directly.
 */
export { createControlCore } from './core.ts'
export { createAgentDocPort, planDirtyEdits } from './legacy-writes.ts'
export { createGenericPolicyManager, MODEL_GROUP_STATE_FILE_NAME } from './model-group/index.ts'
export type { GenericPolicyManagerDependencies } from './model-group/index.ts'
export { normalizeSelectionRecord, resolveGroupSelection, unlinkSelectionEntry } from './model-group/index.ts'
export type { GroupSelectionResolutionInput, UnlinkSelectionOutcome } from './model-group/index.ts'
export { createPolicyManagement } from './model-group/index.ts'
export type {
  GroupSelectionRouteApplyInput,
  GroupSelectionRouteBase,
  GroupSelectionRouteDeleteInput,
  GroupSelectionRouteReadInput,
  GroupSelectionRouteUnlinkInput,
  PolicyManagement,
} from './model-group/index.ts'
export { createPolicyManagers, resolveResourceOwnership, resolveResourceOwnerships } from './policy-management/index.ts'
export type { CreatePolicyManagersOptions } from './policy-management/index.ts'
export { createControlHandler, EndpointUnavailableError, MAX_CWD_LENGTH, normalizeEndpointCwd } from './endpoint.ts'
export { MAX_EDITS } from './limits.ts'
export type {
  CommitEndpointResult,
  CommitEndpointResultBase,
  ControlHandler,
  ControlHandlerDependencies,
  ControlPreviewPort,
  ControlPreviewRequest,
  EndpointChainPayload,
  EndpointCallOptions,
  EndpointComposePayload,
  EndpointGroupAvailabilityApplyPayload,
  EndpointGroupSelectionApplyPayload,
  EndpointGroupSelectionPlanPayload,
  GroupAvailabilityApplyPayload,
  GroupSelectionApplyPayload,
  EndpointInvalidatePayload,
  EndpointPlanPayload,
  EndpointRead,
  EndpointRegistryPayload,
  EndpointStatePayload,
  PlanRejectedEndpointResult,
  ReportEndpointResult,
  ResourceWriteEndpointResult,
} from './endpoint.ts'
export type { GroupSelectionApplyOptions, GroupSelectionPort } from './client-contract/index.ts'
export { isGroupSelectionCapable } from './client-contract/index.ts'
export type { GroupAvailabilityPort } from './client-contract/index.ts'
export { isGroupAvailabilityCapable } from './client-contract/index.ts'
export { isReadOnlyModelEntry } from '../catalog/index.ts'
export type { AgentDocPort } from './legacy-writes.ts'
export type { ControlCore, ControlDependencies } from './core.ts'
export { parseObservationRead } from './health-observation.ts'
export type {
  HealthObservation,
  HealthObservationCode,
  ErrorObservationResolution,
  ObservationRead,
  ObservationResolution,
  ObservationResolutionBase,
  ObservationResolutionState,
  ObservationResolver,
  ReadyObservationResolution,
} from './health-observation.ts'
export type {
  AliasPoolEntry,
  AliasPoolState,
  AliasRow,
  GroupFacts,
  GroupManagementFacts,
  GroupManagementKind,
  GroupManagementStatus,
  GroupMemberFacts,
  GroupSelectionFacts,
  GroupTriggerFacts,
  LayerRef,
  LayerRelation,
  LayerRelationKind,
  ModelRow,
  ReachAgent,
  RegistryAvailability,
  RegistryKind,
  RegistryLayerAvailability,
  RegistryLayerDiagnostic,
  RegistryRow,
  RegistryRowBase,
  RegistrySpace,
  RegistrySpaceAvailability,
  RegistrySpaceCount,
  RegistryView,
  RegistryViewCounts,
  RegistryViewDirection,
  RegistryViewQuery,
  RegistryViewQueryEcho,
  RegistryViewSort,
} from './registry-view.ts'
export type {
  PromptLineageDeclaration,
  PromptLineageDeclarationKey,
  PromptLineageDeclarationReadOnlyReason,
  PromptLineageLayer,
  PromptLineageLayerCounts,
  PromptLineageLayerState,
  PromptLineageModel,
  PromptLineageView,
  PromptLineageWriteTarget,
} from './prompt-lineage.ts'
export { ChainExhaustedError } from './session-agent.ts'
export { classify, createFailureRecorder } from './failures.ts'
export type { FailureClass, FailureRecorder, FailureRequest, FailureSignal, FailureSource } from './failures.ts'
export {
  isDefaultBridge,
  missingRequiredTools,
  planSummonStart,
  readSummonArguments,
  summonRestriction,
} from './summon.ts'
export type {
  SummonAgentOptions,
  SummonArguments,
  SummonProviderCapabilities,
  SummonRestrictionInput,
  SummonStartPlan,
  SummonToolMask,
} from './summon.ts'
export { projectItemEffort, routeNotAllowed, sessionChainContext } from './resolve.ts'
export type {
  EffortCapabilities,
  ItemEffortOverrides,
  SelectionPolicy,
  SessionChainContext,
  SessionResolutionRequest,
} from './resolve.ts'
export type { AgentChainReport, ChainReportOptions, ComposeSessionOptions, ComposedAgentSession, SessionStartParameters } from './session.ts'
export { createMemoryControlClient } from './client.ts'
export type { MemoryControlClientOptions } from './client.ts'
export type { ControlClient, ControlClientOptions } from './client-contract/call-contract.ts'
export type { ControlClientWithCapabilities } from './client-contract/index.ts'
export { createHttpControlClient } from './client-contract/index.ts'
export {
  AGENT_ATELIER_RPC_NAMESPACE,
  AGENT_ATELIER_RPC_PACKAGE,
  AGENT_ATELIER_RPC_SERVICE,
  createRpcControlClient,
} from './client-contract/index.ts'
export {
  CONTROL_SURFACE_QUERY_PARAM,
  parseControlSurfaceDebug,
  readControlSurfaceDebug,
  resolveControlSurfaceDebug,
  selectControlSurface,
} from './client-contract/index.ts'
export { isReadTokenCapable } from './client-contract/index.ts'
export { previewViewOf } from './client-contract/index.ts'
export type { PromptPreviewPort } from './client-contract/index.ts'
export { isPromptPreviewCapable } from './client-contract/index.ts'
export type { RegistryViewPort } from './client-contract/index.ts'
export { isRegistryViewCapable } from './client-contract/index.ts'
export type { PromptLineagePort } from './client-contract/index.ts'
export { isPromptLineageCapable } from './client-contract/index.ts'
export type {
  ResourceWriteOptions,
  ResourceWriteOutcome,
  ResourceWritePort,
} from './client-contract/index.ts'
export { isResourceWriteCapable } from './client-contract/index.ts'
export type { HttpControlClientOptions } from './client-contract/index.ts'
export type {
  AgentAtelierRpcNamespace,
  AgentAtelierRpcRemote,
  RpcControlClientOptions,
  RpcControlFailure,
  RpcControlFailureResult,
  RpcControlResult,
  RpcControlResultBase,
  RpcControlSuccess,
  RpcChainPayload,
  RpcEndpointRead,
} from './client-contract/index.ts'
export type {
  ControlSurface,
  ControlSurfaceDebug,
  ControlSurfaceDebugConfig,
  ControlSurfaceInput,
  ControlSurfaceWeights,
} from './client-contract/index.ts'
export type {
  FreshReadTokenResult,
  NotModifiedReadTokenResult,
  ReadTokenOptions,
  ReadTokenPort,
  ReadTokenResult,
  ReadTokenResultBase,
} from './client-contract/index.ts'
export type {
  AgentListQuery,
  AgentRow,
  AgentCollectionPayload,
  AgentDiagnosticsCounts,
  AgentResource,
  AgentResourceIdentity,
  AliasCollectionPayload,
  AssembliesPayload,
  ChunkPayload,
  FindingsPayload,
  ModelCollectionPayload,
  ModelDetailPayload,
  ModelResource,
  RegistryLayersPayload,
} from './client-contract/index.ts'
export type {
  AgentScanFinding,
  ControlFinding,
  ControlFindingBase,
  ControlFindingOrigin,
  ControlScope,
  ControlSnapshot,
  ControlStatePayload,
  CrossLayerFinding,
  RegistryLayerFinding,
  SnapshotAgent,
} from './client-contract/read-contract.ts'
export type { AgentReadPort } from './client-contract/index.ts'
export { isAgentReadCapable } from './client-contract/index.ts'
export type { AgentResourceReadPort } from './client-contract/index.ts'
export { isAgentResourceReadCapable } from './client-contract/index.ts'
export { isDiagnosticReadCapable } from './client-contract/index.ts'
export type { DiagnosticReadPort } from './client-contract/index.ts'
export {
  abortError,
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  ControlClientError,
  errorMessage,
  foldGroupSelectionReport,
  foldWriteReport,
  groupAvailabilityResultOrThrow,
  groupSelectionReportOrThrow,
  groupSelectionResultError,
  groupSelectionResultOrThrow,
  InvalidWriteRequestError,
  isAbortError,
  ResourceNotFoundError,
  throwIfAborted,
  UnknownAgentError,
} from './client-contract/index.ts'
export type { WriteReportFold } from './client-contract/index.ts'
export { diagnosticText } from './client-contract/index.ts'
export { evaluateAgentQuery, layerRankOf } from './client-contract/index.ts'
export type { AliasRegistryLayerSource, AliasRegistrySource, FrontmatterField } from '../contract/index.ts'
export type {
  GroupAvailabilityAction,
  GroupSelectionOperation,
  GroupSelectionOperationKind,
} from './model-group/index.ts'
export type {
  GroupAvailabilityApplyResult,
  GroupAvailabilityRequest,
  GroupAvailabilitySkipped,
  GroupAvailabilityWriteReport,
  GroupSelectionApplyResult,
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from './model-group/index.ts'
export type {
  GroupSelectionAcceptedFrame,
  GroupSelectionCommittedFrame,
  GroupSelectionStateFrame,
  GroupSelectionStreamFrame,
  GroupSelectionTerminalResult,
} from './client-contract/group-selection-frames.ts'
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
} from './write-kernel/index.ts'
export type {
  ResourceApplyResult,
  ResourceWriteEdit,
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
} from './write-kernel/index.ts'
export type {
  AgentDetailPayload,
  BlockId,
  ComposedAgentDocument,
  ComposedBlock,
  DocumentEdit,
  DocumentEditBase,
  DocumentEditKind,
  DocumentFraming,
  DocumentFramingBase,
  DocumentFramingKind,
  FencedDocumentFraming,
  FrontmatterFieldValue,
  PlainDocumentFraming,
  SetBlockTextEdit,
  SetFrontmatterFieldEdit,
} from './document/index.ts'
