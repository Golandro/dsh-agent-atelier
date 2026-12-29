/**
 * The control core (ticket 11): the deep module the settings UI talks to, six
 * members over the whole write surface. Everything domain-shaped hides behind
 * this face — layer resolution and delete fallback for registry edits, block
 * routing and fence synthesis for documents, conflict detection and atomic
 * rename for commits, and the one normalized findings list.
 *
 * The {@link AgentDocPort} is the wiring seam ticket 12 binds components to:
 * same reads, but `commit(dirty)` takes the editor's edit list instead of a
 * plan, grouping the edits per agent and planning one write per document.
 *
 * Ticket 19 (#32) adds one optional seventh member, {@link ControlCore.composeSession}:
 * the session-start path, where the same core reads an agent document and the
 * registry snapshot *once* and hands them to the frozen chain engine (ticket
 * 03). The six members of ticket 11 stay as they were — the addition is a new
 * member, never a change to an existing one, so every consumer keeps the exact
 * shapes it froze.
 */
import { resolveModelChain } from '../resolve/index.ts'

import type {
  AgentDiagnostic,
  AgentAssembly,
  AgentDefinition,
  AgentRegistry,
  AliasDiagnostic,
  AliasRegistry,
  AliasRegistryLayerSnapshot,
  AliasRegistrySnapshot,
  AssemblyPlan,
  ChainResolution,
  GroupSelectionResolution,
  GroupSelectionWriteResult,
  ManagementDiagnostic,
  ModelDefinition,
  ModelSelectionPolicy,
  PolicyManager,
  PolicyManagerContext,
  PolicyManagerLayer,
  PolicyManagerOutcome,
  PolicyManagerResult,
  PolicyManagers,
  ResourceOwner,
  ResourceOwnershipResolution,
} from '../contract/index.ts'
import { GENERIC_MANAGER_ID, POLICY_MANAGER_REQUIRED_CAPABILITIES } from '../contract/index.ts'
import type { ControlFileSystem } from '../catalog/ports.ts'
import { errorMessage, ResourceNotFoundError, throwIfAborted, UnknownAgentError } from './client-contract/client-errors.ts'
import { groupKeyProblem } from '../catalog/index.ts'
import { resolveExplicitObservation, resolveInjectedObservation } from './health-observation.ts'
import {
  manifestTokenOfPromptLineage,
  manifestTokenOfRegistryView,
  manifestTokenOfState,
  promptEntryEtagMap,
} from './read-manifest.ts'
import { agentResourceOf, modelResourceOf, ZERO_AGENT_DIAGNOSTICS } from './client-contract/read-resources.ts'
import {
  chunkPayloadOf,
  chunksPayloadOf,
  composeStoredAgentDocument,
  readAgentDetail,
  requireStrictAgentDefinition,
} from './document/index.ts'
import type { AgentDiagnosticsCounts } from './client-contract/read-resources.ts'
import { agentDiagnosticCountsOf, controlFindingsOf } from './agent-diagnostics.ts'
import { projectRegistryView } from './registry-view.ts'
import { projectPromptLineage } from './prompt-lineage.ts'
import { buildGroups } from './model-group/read.ts'
import { createPolicyManagement, readGroupFacts, type PolicyManagement } from './model-group/index.ts'
import { createRegistryRelationContext, groupFactsInputOf } from './registry-relation.ts'
import { sessionChainContext } from './resolve.ts'
import type { AgentChainReport, ChainReportOptions, ComposeSessionOptions, ComposedAgentSession } from './session.ts'
import { ChainExhaustedError, chainInputOf, composeSessionOf } from './session-agent.ts'
import {
  createWriteKernel,
  planDocumentEdits,
  type RegistryEdit,
  type ResourceApplyResult,
  type ResourceWriteRequest,
  type WriteBaseDigest,
  type WritePlan,
  type WriteRejection,
  type WriteRejectionCode,
  type WriteReport,
  type WriteResult,
} from './write-kernel/index.ts'
import { projectLegacyPlan, projectLegacyReport } from './legacy-writes.ts'
import { projectResourceWriteRepresentation, readResourceWriteAuthority } from './resource-projection.ts'
import {
  currentSelectionOf,
  effectiveGroupMembersOf,
  groupSelectionBaseOf,
  normalizeGroupSelectionRequest,
  planGroupSelectionTarget,
  type GroupSelectionTargetResult,
  type NormalizedGroupSelectionRequest,
} from './group-selection-write.ts'
import {
  groupAvailabilityMembersOf,
  normalizeGroupAvailabilityRequest,
  planGroupAvailability,
} from './group-availability-write.ts'
import type {
  ControlSnapshot,
  ControlStatePayload,
} from './client-contract/read-contract.ts'
import type { DocumentEdit } from './document/types.ts'
import type {
  GroupAvailabilityApplyResult,
  GroupAvailabilityRequest,
  GroupSelectionApplyResult,
  GroupSelectionPlan,
  GroupSelectionRequest,
  GroupSelectionWriteReport,
} from './group-write-contract.ts'
import type { GroupSelectionOperationKind } from './group-operation.ts'
import type {
  AgentCollectionPayload,
  AliasCollectionPayload,
  AssembliesPayload,
  ChunkPayload,
  FindingsPayload,
  ModelCollectionPayload,
  ModelDetailPayload,
  RegistryLayersPayload,
} from './client-contract/read-resources.ts'
import type { ObservationResolver, ResolvedObservation } from './health-observation.ts'
import type { RegistryView, RegistryViewQuery } from './registry-view.ts'
import type { PromptLineageView } from './prompt-lineage.ts'
import type { RegistryGroupReads } from './model-group/read.ts'
import type { AgentDetailPayload, ComposedAgentDocument } from './document/index.ts'

/** Host-side access injected into the control core. */
export interface ControlDependencies {
  readonly agentRegistry: AgentRegistry
  readonly aliasRegistry: AliasRegistry
  /** Write port; reads go through it too, so one adapter serves both. */
  readonly fileSystem: ControlFileSystem
  /** Resolves the workspace root at use time; `undefined` means user-level only. */
  readonly resolveProjectRoot?: (() => string | undefined) | undefined
  /**
   * Resolves the project root an explicit workspace cwd would be scanned
   * under — the same walk the registries perform, including the directory
   * existence check. The snapshot reports it so the panel can say which
   * project layer an answer actually came from. Absent means the host cannot
   * walk; the requested cwd is reported as the project root. Called only for
   * an explicit cwd, never the host default.
   */
  readonly resolveProjectRootFor?: ((cwd: string) => Promise<string | undefined>) | undefined
  readonly resolveDshHome: () => string
  /** Resolves the shared agents home ($DSH_AGENTS_HOME / ~/.agents); user-agents layer root is <home>/agents. */
  readonly resolveAgentsHome?: (() => string) | undefined
  /** Diagnostic sink; `undefined` discards the log line. */
  readonly warn?: ((message: string) => void) | undefined
  /**
   * The host setting's route allowlist (ticket 19 / #32, spec §5.3-2), read at
   * use time rather than captured: the setting can change while the plugin is
   * mounted, and a policy resolved in `apply()` would keep a stale list. Absent
   * — or returning `undefined` — means no allowlist: every route is allowed,
   * exactly the engine's own default. A per-call `policy` wins over this.
   */
  readonly resolveSelectionPolicy?: (() => ModelSelectionPolicy | undefined) | undefined
  /**
   * The active assembly service (ticket 04), read at use time: the assembly row
   * may mount after this row, and the panel must see whichever provider is
   * actually serving. Absent — or the service not mounted — means an empty
   * `assemblies` projection, never a second planning path.
   */
  readonly resolveAssembly?: (() => AgentAssembly | undefined) | undefined
  /**
   * The host's runtime health observation surface, read at use time (#194):
   * the summon row can mount after this core row and unload / HMR independently.
   * `undefined` means unavailable; malformed answers / thrown reads map to the
   * shared `error` states instead of failing the request. Called at most once
   * per projection / chain-report call; never captured at construction.
   */
  readonly resolveObservations?: ObservationResolver | undefined
  /**
   * Policy-manager registry service read at use time (#264): group selection /
   * management reads consume it in the same generation as the relation
   * projection. Absent / returning undefined means the registry is unavailable
   * and every group's management resolves `unlinked` (never a silent default).
   */
  readonly resolvePolicyManagers?: (() => PolicyManagers | undefined) | undefined
  /**
   * Optional owner declaration hook for model-prompt-group-selection resources
   * (#264). Absent means no owner tag, so non-host groups belong to the implicit
   * generic manager; provider references resolve to registered managers and
   * host tags stay host-owned.
   */
  readonly resolveGroupSelectionOwner?: ((groupKey: string) => ResourceOwner | undefined) | undefined
  /**
   * Optional digest function for the opaque resource-plan base (#227). Defaults
   * to the catalog canonical-JSON BLAKE3 token; the base prefix stays
   * `wbase:v1:` so injected functions stay reproducible and opaque.
   */
  readonly writeBaseDigest?: WriteBaseDigest | undefined
  /**
   * Policy manager registry for the group-selection write face (#262/#265).
   * Production wires it here; absent is a dataized refusal, never a fallback
   * to a local copy or an internal generic manager.
   */
  readonly policyManagers?: PolicyManagers | undefined
}

/** One token-bearing read answer from the core: value plus its content manifest token. */
export interface ControlRead<Value> {
  readonly value: Value
  readonly token: string
}

/** The control face: six members, everything else is inside. */
export interface ControlCore {
  /**
   * One read that returns everything a settings view renders.
   *
   * `cwd` is a scan starting point, never an identity (ticket 37): `null`
   * means user-global (no project layer), a string is walked up to its project
   * root, and `undefined` falls back to the host default.
   */
  snapshot(options?: { readonly cwd?: string | null | undefined }): Promise<ControlSnapshot>
  /**
   * One agent document as the editor reads it; throws when the agent (or its
   * file) is gone. An optional strict `identity` (#258) selects the exact
   * provider/origin/agentName resource and throws `ResourceNotFoundError` when
   * that triple is unknown.
   */
  compose(agentName: string, options?: {
    readonly cwd?: string | null | undefined
    readonly identity?: { readonly providerId: string; readonly origin: string } | undefined
  }): Promise<ComposedAgentDocument>
  /** Pure: edits → per-file write plan plus rejections. No I/O. */
  plan(doc: ComposedAgentDocument, edits: readonly DocumentEdit[]): WritePlan
  /**
   * Atomic commit of a plan; one result row per file. Write failures stay as
   * data rows, while a post-write digest read/recompute failure rejects with
   * an explicit internal error (never a report with partial digests).
   */
  commit(plan: WritePlan, options?: { readonly cwd?: string | null | undefined }): Promise<WriteReport>
  /**
   * One registry tuning edit, landed in exactly one layer file. `cwd` picks the
   * workspace whose `project-dsh` layer is meant (ticket 37); `null` means
   * user-global, so a project-layer edit is refused as unavailable.
   */
  applyRegistryEdit(edit: RegistryEdit, options?: { readonly cwd?: string | null | undefined }): Promise<WriteReport>
  /**
   * Pure resource plan over one single-entity resource (#228/#259): reads the
   * resource read set, validates the envelope (invalid kind / identity mismatch /
   * unknown resource → `InvalidWriteRequestError`), and returns entries,
   * rejections and the opaque read-set base. No I/O write, no lock.
   */
  planResource(request: ResourceWriteRequest, options?: { readonly cwd?: string | null | undefined }): Promise<WritePlan>
  /**
   * Apply one resource write plan under the single in-process write lock:
   * re-read + re-plan, base check before plan rejections (409 stale-plan, zero
   * write, no report), plan rejection (zero write), or atomic per-file commit
   * followed by one invalidation + authoritative digest recompute (#256).
   */
  applyResourcePlan(request: ResourceWriteRequest, options?: { readonly cwd?: string | null | undefined }): Promise<ResourceApplyResult>
  /**
   * Pure group-selection plan / preview (#234/#265): resolves E from the merged
   * effective snapshot by `modelGroupOf`, resolves ownership/layer/capabilities
   * through the policy manager protocol, and returns the canonical selection,
   * data rejections and an independently constructed opaque base. No write.
   */
  planGroupSelection(
    request: GroupSelectionRequest,
    options?: { readonly cwd?: string | null | undefined; readonly signal?: AbortSignal | undefined },
  ): Promise<GroupSelectionPlan>
  /**
   * Apply one group-selection request under the shared single write lock:
   * conservative invalidation, re-read/re-plan, base check before plan
   * rejections (409 stale-plan, zero write, no report), dataized plan
   * rejections, manager execution, and one authoritative post-write read /
   * recompute only after a real successful write.
   */
  applyGroupSelection(
    request: GroupSelectionRequest,
    options?: { readonly cwd?: string | null | undefined; readonly signal?: AbortSignal | undefined },
  ): Promise<GroupSelectionApplyResult>
  /**
   * Apply one group-availability write request (#240 / #266) under the shared
   * single write lock: conservative invalidation, re-read/re-plan from the
   * current disk / merged effective snapshot, expansion to existing
   * `setAvailable` edits and atomic per-file commit. No plan face, base or
   * stream; zero writes and plans are data.
   */
  applyGroupAvailability(
    request: GroupAvailabilityRequest,
    options?: { readonly cwd?: string | null | undefined; readonly signal?: AbortSignal | undefined },
  ): Promise<GroupAvailabilityApplyResult>
  /**
   * Drop memoised reads. Without options both registries clear completely
   * (provider changes / HMR / legacy `/invalidate` / test fixtures); with
   * options only the resolved scope key clears (the same scope walk the reads
   * use; a missing, malformed or nonexistent cwd resolves user-global `''`).
   */
  invalidate(options?: { readonly cwd?: string | null | undefined }): void | Promise<void>
  /**
   * Session start (ticket 19): one agent document + one registry snapshot, read
   * once through the injected registries, resolved by the frozen chain engine
   * into the parameters a child Agent is started with.
   *
   * Unlike {@link ControlCore.compose}, this path **throws** the engine's
   * `chain-exhausted` hard error (message and report echoed by the engine,
   * unrewritten): running out of model is a hard error by contract, not a
   * document-editing concern. A single route refused by the host's allowlist
   * is flagged on the error as `notAllowed`, so a caller can tell its own
   * setting from the registry's switch without parsing the message. An agent
   * that declares no alias still goes through the engine — its raw `model:`
   * chain resolves as the escape hatch it is, and a document with neither says
   * so in the engine's own message — so there is never a second resolution
   * path to keep in step.
   */
  composeSession(agentName: string, options?: ComposeSessionOptions): Promise<ComposedAgentSession>
  /**
   * One agent's chain resolution **as data** (ticket 58): the same document,
   * snapshot, policy and engine call as {@link ControlCore.composeSession}, but
   * a chain that ran out comes back as `exhausted: true` with the report instead
   * of throwing. That is what lets a settings view echo not-reached / skipped /
   * health without running the engine itself. Unknown agents still throw
   * `UnknownAgentError`; that is the only failure not carried as data here.
   */
  chainReport(agentName: string, options?: ChainReportOptions): Promise<AgentChainReport>
  /**
   * One registry relation projection read (#194): rows, relations, group facts,
   * counts, availability and health decoration from one same-generation input
   * read. The client-facing query and the health observation are passed in;
   * nothing is cached and no assembly projection runs.
   */
  registryView(query: RegistryViewQuery, options?: { readonly cwd?: string | null | undefined }): Promise<RegistryView>
  /**
   * One prompt inheritance projection read (#208): every effective model entry
   * with its layer declaration stack, layer states/diagnostics and relation
   * facts, read once from one same-generation input. No assembly, preview,
   * observation, clock or cache is touched.
   */
  promptLineage(options?: { readonly cwd?: string | null | undefined }): Promise<PromptLineageView>
  /** Content-manifest read of `/state`: `{cwd, scope}` plus its token. */
  readState(options?: { readonly cwd?: string | null | undefined }): Promise<ControlRead<ControlStatePayload>>
  /** Content-manifest read of the relation projection. */
  readRegistryView(query: RegistryViewQuery, options?: { readonly cwd?: string | null | undefined }): Promise<ControlRead<RegistryView>>
  /** Content-manifest read of the prompt inheritance projection. */
  readPromptLineage(options?: { readonly cwd?: string | null | undefined }): Promise<ControlRead<PromptLineageView>>
  /** Agent metadata collection without prompt bodies. */
  listAgents(options?: { readonly cwd?: string | null | undefined }): Promise<AgentCollectionPayload>
  /** Model metadata collection without prompt payloads. */
  listModels(options?: { readonly cwd?: string | null | undefined }): Promise<ModelCollectionPayload>
  /** Alias collection in merged snapshot order. */
  listAliases(options?: { readonly cwd?: string | null | undefined }): Promise<AliasCollectionPayload>
  /** One agent resource by provider id + origin + agent name. */
  agentDetail(providerId: string, origin: string, agentName: string, options?: { readonly cwd?: string | null | undefined }): Promise<AgentDetailPayload>
  /**
   * Minimal strict-identity assertion for memory preview (#304): resolve the
   * scope and check the same-generation agents list only. It never reads a
   * document body, composes blocks or resolves a chain.
   */
  assertAgentIdentity(providerId: string, origin: string, agentName: string, options?: { readonly cwd?: string | null | undefined }): Promise<void>
  /** One model resource by model name. */
  modelDetail(modelName: string, options?: { readonly cwd?: string | null | undefined }): Promise<ModelDetailPayload>
  /** All derived chunks of an agent body in ascending slot order; empty body is one 0-byte chunk. */
  agentChunks(providerId: string, origin: string, agentName: string, options?: { readonly cwd?: string | null | undefined }): Promise<readonly ChunkPayload[]>
  /** All derived chunks of a model's effective sysPrompt in ascending slot order; no prompt is `[]`. */
  modelChunks(modelName: string, options?: { readonly cwd?: string | null | undefined }): Promise<readonly ChunkPayload[]>
  /** One derived chunk of an agent body; unknown identities/slots throw `ResourceNotFoundError`. */
  agentChunk(providerId: string, origin: string, agentName: string, slot: number, options?: { readonly cwd?: string | null | undefined }): Promise<ChunkPayload>
  /** One derived chunk of a model's effective sysPrompt; unknown identities/slots throw `ResourceNotFoundError`. */
  modelChunk(modelName: string, slot: number, options?: { readonly cwd?: string | null | undefined }): Promise<ChunkPayload>
  /** Normalized findings projection for the scope. */
  findings(options?: { readonly cwd?: string | null | undefined }): Promise<FindingsPayload>
  /** Per-agent assembly projection for the scope. */
  assemblies(options?: { readonly cwd?: string | null | undefined }): Promise<AssembliesPayload>
  /** Raw registry layer projection for the scope. */
  registryLayers(options?: { readonly cwd?: string | null | undefined }): Promise<RegistryLayersPayload>
}

/** One resolved call scope: the requested cwd and the single project root every surface uses. */
interface ResolvedScope {
  readonly requestedCwd: string | null
  /** The walked project root handed to registries and edits; `null` means user-global only. */
  readonly projectRoot: string | null
}

/**
 * Resolve one call's workspace scope (ticket 37).
 *
 * `null` asks for user-global explicitly; `undefined` means "no explicit
 * scope" and falls back to the host default. The host default itself may be
 * absent, which is user-global too. An explicit cwd is walked by the injected
 * resolver so the reported project root is exactly the one the registries
 * scan (they share the walk), and a directory that is gone reports no project
 * root instead of a phantom or an ancestor one (#204). That one project root
 * drives both the registry reads and the registry writes; the requested cwd is
 * kept only for the scope echo.
 */
async function resolveScope(
  dependencies: ControlDependencies,
  options: { readonly cwd?: string | null | undefined } | undefined,
): Promise<ResolvedScope> {
  const requested = options?.cwd === null
    ? null
    : (options?.cwd ?? dependencies.resolveProjectRoot?.() ?? null)
  if (requested === null) return { requestedCwd: null, projectRoot: null }
  const projectRoot = dependencies.resolveProjectRootFor === undefined
    ? requested
    : (await dependencies.resolveProjectRootFor(requested)) ?? null
  return { requestedCwd: requested, projectRoot }
}

/** The same-generation inputs shared by `snapshot()` and `registryView()`. */
interface ControlReadInputs {
  readonly scope: ResolvedScope
  readonly agents: readonly AgentDefinition[]
  readonly aliasSnapshot: AliasRegistrySnapshot
  readonly aliasLayers: readonly AliasRegistryLayerSnapshot[]
  readonly agentDiagnostics: readonly AgentDiagnostic[]
  readonly aliasDiagnostics: readonly AliasDiagnostic[]
}

/**
 * Read the registry-side inputs once, in parallel, for the resolved scope.
 * Both readers share this helper so a snapshot and a relation projection of the
 * same call can never stitch together two generations; no assemblies here.
 */
async function readControlInputs(
  dependencies: ControlDependencies,
  options: { readonly cwd?: string | null | undefined } | undefined,
): Promise<ControlReadInputs> {
  const scope = await resolveScope(dependencies, options)
  // The read face scans the resolved project root, never the raw requested
  // cwd; no project root means user-global only (#204).
  const cwd = scope.projectRoot ?? undefined
  const [agents, aliasSnapshot, aliasLayers, agentDiagnostics, aliasDiagnostics] = await Promise.all([
    dependencies.agentRegistry.list({ cwd }),
    dependencies.aliasRegistry.snapshot({ cwd }),
    dependencies.aliasRegistry.layers({ cwd }),
    dependencies.agentRegistry.diagnostics({ cwd }),
    dependencies.aliasRegistry.diagnostics({ cwd }),
  ])
  return { scope, agents, aliasSnapshot, aliasLayers, agentDiagnostics, aliasDiagnostics }
}

function scopeViewOf(scope: ResolvedScope): { readonly cwd: string | null; readonly projectRoot: string | null } {
  return { cwd: scope.requestedCwd, projectRoot: scope.projectRoot }
}

async function registryViewOf(
  dependencies: ControlDependencies,
  query: RegistryViewQuery,
  options: { readonly cwd?: string | null | undefined } | undefined,
): Promise<RegistryView> {
  const inputs = await readControlInputs(dependencies, options)
  const observation = resolveInjectedObservation(dependencies.resolveObservations)
  const groupReads = query.kind === 'model'
    ? await readGroupReadsFor(dependencies, inputs)
    : undefined
  return projectRegistryView({
    agents: inputs.agents,
    aliasSnapshot: inputs.aliasSnapshot,
    registryLayers: inputs.aliasLayers,
    aliasDiagnostics: inputs.aliasDiagnostics,
    ...(groupReads === undefined ? {} : { groupReads }),
    scope: scopeViewOf(inputs.scope),
    cwd: inputs.scope.requestedCwd,
  }, query, observation)
}

async function readGroupReadsFor(
  dependencies: ControlDependencies,
  inputs: ControlReadInputs,
): Promise<RegistryGroupReads> {
  const relationContext = createRegistryRelationContext({
    agents: inputs.agents,
    aliasSnapshot: inputs.aliasSnapshot,
    registryLayers: inputs.aliasLayers,
    aliasDiagnostics: inputs.aliasDiagnostics,
  })
  const groups = buildGroups(groupFactsInputOf(relationContext), undefined)
  const projectRoot = inputs.scope.projectRoot
  return await readGroupFacts({
    groups: Object.entries(groups).map(([groupKey, facts]) => ({
      groupKey,
      effectiveMembers: facts.members.map((member) => member.name),
    })),
    managers: dependencies.resolvePolicyManagers?.(),
    ownerOf: dependencies.resolveGroupSelectionOwner,
    scope: projectRoot === null ? 'user' : 'project',
    context: {
      ...(projectRoot === null ? {} : { projectRoot }),
      dshHome: dependencies.resolveDshHome(),
    },
  })
}

async function promptLineageOf(
  dependencies: ControlDependencies,
  options: { readonly cwd?: string | null | undefined } | undefined,
): Promise<PromptLineageView> {
  const inputs = await readControlInputs(dependencies, options)
  return projectPromptLineage({
    agents: inputs.agents,
    aliasSnapshot: inputs.aliasSnapshot,
    registryLayers: inputs.aliasLayers,
    aliasDiagnostics: inputs.aliasDiagnostics,
    scope: scopeViewOf(inputs.scope),
    cwd: inputs.scope.requestedCwd,
  })
}

function scopeSnapshotOf(scope: ResolvedScope): { readonly cwd: string | null; readonly projectRoot: string | null } {
  return { cwd: scope.requestedCwd, projectRoot: scope.projectRoot }
}

/** Create the control core over the two registries and the write port. */
/** One keyed group-selection rejection (message flows into a keyed diagnostic object). */
function groupSelectionRejection(
  code: WriteRejectionCode,
  messageKey: WriteRejection['messageKey'],
  message: string,
  input: {
    readonly group: string
    readonly layer: string
    readonly operation: GroupSelectionOperationKind
    readonly params?: Readonly<Record<string, string | number>> | undefined
    readonly outcome?: PolicyManagerOutcome | undefined
    readonly diagnostics?: readonly ManagementDiagnostic[] | undefined
  },
): WriteRejection {
  return {
    code,
    message,
    messageKey,
    editIndex: 0,
    ...(input.params === undefined ? {} : { params: input.params }),
    groupKey: input.group,
    layer: input.layer,
    operation: input.operation,
    ...(input.outcome === undefined ? {} : { outcome: input.outcome }),
    ...(input.diagnostics === undefined ? {} : { diagnostics: input.diagnostics }),
  }
}

export function createControlCore(dependencies: ControlDependencies): ControlCore {
  const resolveProjectRoot = (): string | undefined => dependencies.resolveProjectRoot?.()

  // One kernel instance per core owns the single write lock, scope invalidation
  // and the authoritative post-write digest read (#306). No module-level lock.
  const kernel = createWriteKernel({
    agentRegistry: dependencies.agentRegistry,
    aliasRegistry: dependencies.aliasRegistry,
    fileSystem: dependencies.fileSystem,
    resolveScope: async (options) => scopeSnapshotOf(await resolveScope(dependencies, options)),
    resolveDshHome: dependencies.resolveDshHome,
    ...(dependencies.resolveAgentsHome === undefined ? {} : { resolveAgentsHome: dependencies.resolveAgentsHome }),
    ...(dependencies.writeBaseDigest === undefined ? {} : { writeBaseDigest: dependencies.writeBaseDigest }),
    readResourceAuthority: (target, scope, identity) => readResourceWriteAuthority({
      agentRegistry: dependencies.agentRegistry,
      aliasRegistry: dependencies.aliasRegistry,
    }, target, scope, identity),
    projectResourceRepresentation: projectResourceWriteRepresentation,
  })

  /** Scope clear with the same walk as the read/write face; missing scope is user-global. */
  const invalidateScope = async (options: { readonly cwd?: string | null | undefined } | undefined): Promise<void> => {
    const scope = await resolveScope(dependencies, options)
    kernel.invalidateScope(scopeSnapshotOf(scope))
  }

  interface GroupSelectionWriteContext {
    readonly normalized: NormalizedGroupSelectionRequest
    readonly scope: ResolvedScope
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

  const groupSelectionWriteContext = async (
    normalized: NormalizedGroupSelectionRequest,
    options: { readonly cwd?: string | null | undefined; readonly signal?: AbortSignal | undefined } | undefined,
  ): Promise<GroupSelectionWriteContext> => {
    const scope = await resolveScope(dependencies, options)
    const resourceScope: 'project' | 'user' = scope.projectRoot === null ? 'user' : 'project'
    const context: PolicyManagerContext = {
      ...(scope.projectRoot === null ? {} : { projectRoot: scope.projectRoot }),
      dshHome: dependencies.resolveDshHome(),
    }
    const snapshot = await dependencies.aliasRegistry.snapshot({ cwd: scope.projectRoot ?? undefined })
    const effectiveMembers = effectiveGroupMembersOf(snapshot.models, normalized.group)
    const setupRejections: WriteRejection[] = []
    const setupDiagnostics: ManagementDiagnostic[] = []
    const pushRejection = (
      code: WriteRejectionCode,
      messageKey: WriteRejection['messageKey'],
      message: string,
      params?: Readonly<Record<string, string | number>>,
      outcome?: PolicyManagerOutcome,
      diagnostics?: readonly ManagementDiagnostic[],
    ): void => {
      if (setupRejections.some((existing) => existing.code === code)) return
      const rejection: WriteRejection = {
        code,
        message,
        messageKey,
        editIndex: 0,
        ...(params === undefined ? {} : { params }),
        groupKey: normalized.group,
        layer: normalized.layer,
        operation: normalized.operation,
        ...(outcome === undefined ? {} : { outcome }),
        ...(diagnostics === undefined ? {} : { diagnostics }),
      }
      setupRejections.push(rejection)
      if (diagnostics !== undefined) setupDiagnostics.push(...diagnostics)
    }

    const keyProblem = groupKeyProblem(normalized.group)
    if (keyProblem !== undefined) {
      pushRejection(
        'invalid-group-key',
        'diagnostic.write.invalidGroupKey',
        `invalid group key "${normalized.group}": ${keyProblem}`,
        { group: normalized.group, reason: keyProblem },
      )
    }

    const rawManagers = dependencies.resolvePolicyManagers?.() ?? dependencies.policyManagers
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
        [{ code: 'unlinked-owner', resource: { kind: 'model-prompt-group-selection', key: normalized.group, scope: resourceScope }, unlinkedCause: 'registry-unavailable' }],
      )
    } else {
      management = createPolicyManagement(rawManagers)
      const declaration = {
        resource: { kind: 'model-prompt-group-selection' as const, key: normalized.group, scope: resourceScope },
      }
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
            `resource "${normalized.group}" is unlinked (${cause ?? 'unknown'})`,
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
            `resource "${normalized.group}" has no linked policy manager`,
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
                `the policy manager does not declare target layer "${normalized.layer}"`,
                { layer: normalized.layer },
              )
            } else if (!layer.writable) {
              pushRejection(
                'read-only',
                'diagnostic.write.readOnly.notUserEditable',
                `layer "${layer.name}" is read-only`,
                { source: layer.name },
              )
            }
            const requiredOperation = normalized.operation === 'unlink'
              ? 'unlink'
              : normalized.operation === 'deleteGroupState'
                ? 'delete'
                : 'apply'
            const missing = POLICY_MANAGER_REQUIRED_CAPABILITIES[requiredOperation]
              .filter((capability) => manager?.capabilities?.[capability] !== true)
            if (missing.length > 0) {
              pushRejection(
                'capability-missing',
                'diagnostic.write.capabilityMissing',
                `the policy manager lacks capabilities required for "${requiredOperation}": ${missing.join(', ')}`,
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
                  `target layer "${normalized.layer}" is unavailable`,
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
                `resource "${normalized.group}" is unlinked`,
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
                    `the policy manager reports group "${normalized.group}" is read-only`,
                    { operation: normalized.operation },
                    'read-only',
                    resolution.diagnostics,
                  )
                  break
                case 'capability-missing':
                  pushRejection(
                    'capability-missing',
                    'diagnostic.write.capabilityMissing',
                    `the policy manager lacks capabilities required for "${requiredOperation}": manageConfig`,
                    { operation: requiredOperation, capabilities: 'manageConfig' },
                    'capability-missing',
                    resolution.diagnostics,
                  )
                  break
                case 'unknown-result':
                  pushRejection(
                    'manager-unknown',
                    'diagnostic.write.managerUnknown',
                    `the policy manager returned an unknown result for "${normalized.operation}"`,
                    { operation: normalized.operation },
                    'unknown',
                    resolution.diagnostics,
                  )
                  break
                case 'unavailable-layer':
                  pushRejection(
                    'unavailable-layer',
                    'diagnostic.write.unavailableLayer',
                    `target layer "${normalized.layer}" is unavailable`,
                    { layer: normalized.layer },
                    'unavailable',
                    resolution.diagnostics,
                  )
                  break
                default:
                  pushRejection(
                    'manager-failure',
                    'diagnostic.write.managerFailure',
                    `the policy manager failed while reading group "${normalized.group}"`,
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
    }, dependencies.writeBaseDigest)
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

  /** Build one group-selection report from a manager result (local rows only when a real path exists). */
  const groupSelectionReportOf = (
    built: GroupSelectionWriteContext,
    input: {
      readonly outcome: PolicyManagerOutcome
      readonly managerId?: string | undefined
      readonly changed: boolean
      readonly writeState: GroupSelectionWriteReport['writeState']
      readonly path?: string | undefined
      readonly diagnostics: readonly ManagementDiagnostic[]
      readonly selection?: GroupSelectionResolution | undefined
      readonly effectiveMembers?: readonly string[] | undefined
      readonly message?: string | undefined
      readonly unchanged?: boolean | undefined
    },
  ): GroupSelectionWriteReport => {
    const results: WriteResult[] = []
    const localPath = built.localManager
      ? input.path ?? (input.outcome === 'ok'
        ? undefined
        : input.diagnostics.find((diagnostic) => typeof diagnostic.path === 'string')?.path)
      : undefined
    if (localPath !== undefined && input.outcome === 'ok') {
      results.push({
        ok: true,
        file: localPath,
        ...(input.changed ? {} : { unchanged: true as const }),
      })
    } else if (localPath !== undefined) {
      const code: Extract<WriteResult, { ok: false }>['code'] = input.outcome === 'read-only'
        ? 'read-only'
        : input.outcome === 'not-found'
          ? 'not-found'
          : input.outcome === 'corrupt' || input.outcome === 'invalid-input'
            ? 'invalid-content'
            : 'io-error'
      const messageKey: Extract<WriteResult, { ok: false }>['messageKey'] = input.outcome === 'read-only'
        ? 'diagnostic.write.readOnly.notUserEditable'
        : input.outcome === 'not-found'
          ? 'diagnostic.write.notFound.groupStateMissing'
          : input.outcome === 'corrupt' || input.outcome === 'invalid-input'
            ? 'diagnostic.write.corruptGroupState'
            : 'diagnostic.write.managerFailure'
      results.push({
        ok: false,
        file: localPath,
        code,
        message: input.message ?? String(input.outcome),
        messageKey,
      })
    }
    const selection = input.selection === undefined || built.normalized.operation === 'deleteGroupState'
      ? undefined
      : currentSelectionOf(input.selection)
    return {
      kind: 'report',
      group: built.normalized.group,
      layer: built.normalized.layer,
      operation: built.normalized.operation,
      outcome: input.outcome,
      ...(input.managerId === undefined ? {} : { managerId: input.managerId }),
      ...(input.message === undefined ? {} : { message: input.message }),
      changed: input.changed,
      writeState: input.writeState,
      diagnostics: input.diagnostics,
      results,
      digests: [],
      ...(selection === undefined ? {} : { selection }),
      ...(input.effectiveMembers === undefined ? {} : { effectiveMembers: input.effectiveMembers }),
      ...(input.selection === undefined ? {} : { resolution: input.selection }),
      ...(localPath === undefined ? {} : { path: localPath }),
      ...(input.unchanged === true ? { unchanged: true as const } : {}),
    }
  }

  return {
    async snapshot(options) {
      const { scope, agents, aliasSnapshot, aliasLayers, agentDiagnostics, aliasDiagnostics } = await readControlInputs(dependencies, options)
      const cwd = scope.projectRoot ?? undefined
      // One normalized view; the UI renders it and never re-merges the families.
      const findings = controlFindingsOf(agents, aliasSnapshot, agentDiagnostics, aliasDiagnostics)
      return {
        agents,
        models: aliasSnapshot.models,
        aliases: aliasSnapshot.aliases,
        // The layered projection behind the merged lists (ticket 57): both
        // surfaces came from the same memoised load, so they cannot disagree
        // about which entries a layer declared.
        registryLayers: aliasLayers,
        agentDiagnostics,
        aliasDiagnostics,
        findings,
        // The panel consumes this one projection; a missing key means the chain
        // cannot resolve (or no provider is mounted), never an invented plan.
        assemblies: await projectAssemblies(dependencies, agents, cwd),
        // What the answer was read against: the UI needs it to say "fell back to
        // user-global" and "this directory's project root is X" honestly.
        scope: scopeViewOf(scope),
      }
    },

    async compose(agentName, options) {
      const { projectRoot } = await resolveScope(dependencies, options)
      const definition = options?.identity === undefined
        ? await dependencies.agentRegistry.get(agentName, { cwd: projectRoot ?? undefined })
        : await findAgentDefinition(dependencies, projectRoot ?? undefined, options.identity.providerId, options.identity.origin, agentName)
      if (definition === undefined) throw new UnknownAgentError(agentName)
      return await composeStoredAgentDocument(dependencies.fileSystem, definition)
    },

    plan(doc, edits) {
      return projectLegacyPlan(planDocumentEdits(doc, edits))
    },

    async commit(plan, options) {
      return projectLegacyReport(await kernel.commitPrepared(plan, options))
    },

    async applyRegistryEdit(edit, options) {
      return projectLegacyReport(await kernel.applyRegistryResourceEdit(edit, options))
    },

    async planResource(request, options) {
      return await kernel.planResource(request, options)
    },

    async applyResourcePlan(request, options): Promise<ResourceApplyResult> {
      return await kernel.applyResource(request, options)
    },

    async planGroupSelection(request, options) {
      throwIfAborted(options?.signal)
      const normalized = normalizeGroupSelectionRequest(request)
      const effectiveCwd = options !== undefined && options.cwd !== undefined ? options.cwd : request.cwd
      const built = await groupSelectionWriteContext(normalized, { cwd: effectiveCwd })
      return built.plan
    },

    async applyGroupSelection(request, options): Promise<GroupSelectionApplyResult> {
      const normalized = normalizeGroupSelectionRequest(request)
      const effectiveCwd = options !== undefined && options.cwd !== undefined ? options.cwd : request.cwd
      return await kernel.runExclusive(async (): Promise<GroupSelectionApplyResult> => {
        // Every write submission entry conservatively drops the request scope's
        // reads, including zero-write rejections and stale-plan (#249 / #265).
        const requestScope = await resolveScope(dependencies, { cwd: effectiveCwd })
        kernel.invalidateScope(scopeSnapshotOf(requestScope))
        throwIfAborted(options?.signal)
        if (normalized.operation === 'invert' && (normalized.base === undefined || normalized.base.length === 0)) {
          return { kind: 'stale-plan' }
        }
        const built = await groupSelectionWriteContext(normalized, { cwd: effectiveCwd, signal: options?.signal })
        if (normalized.base !== undefined && normalized.base !== built.plan.base) {
          return { kind: 'stale-plan' }
        }
        if (built.plan.rejections.length > 0) {
          return { kind: 'plan-rejected', rejections: built.plan.rejections }
        }
        const managerId = built.manager?.id ?? built.ownership?.managerId
        if (built.plan.unchanged) {
          const report = groupSelectionReportOf(built, {
            outcome: 'ok',
            ...(managerId === undefined ? {} : { managerId }),
            changed: false,
            writeState: 'unchanged',
            ...(built.layer?.path === undefined ? {} : { path: built.layer.path }),
            diagnostics: [],
            ...(built.resolution === undefined ? {} : { selection: built.resolution }),
            effectiveMembers: built.plan.effectiveMembers,
            unchanged: true,
          })
          return { kind: 'report', report }
        }
        const management = built.management
        if (management === undefined || built.resolution === undefined) {
          return { kind: 'plan-rejected', rejections: [groupSelectionRejection(
            'unlinked',
            'diagnostic.write.unlinked',
            'the policy manager registry is unavailable',
            {
              group: normalized.group,
              layer: normalized.layer,
              operation: normalized.operation,
              outcome: 'unlinked',
            },
          )] }
        }
        throwIfAborted(options?.signal)
        const routeBase = {
          groupKey: normalized.group,
          scope: built.resourceScope,
          context: built.context,
        }
        let managerResult: PolicyManagerResult<GroupSelectionWriteResult>
        if (normalized.operation === 'deleteGroupState') {
          managerResult = await management.deleteGroupSelection({ ...routeBase, layer: normalized.layer })
        } else if (normalized.operation === 'unlink') {
          managerResult = await management.unlinkGroupSelection({
            ...routeBase,
            layer: normalized.layer,
            entry: normalized.entry ?? '',
            effectiveMembers: built.plan.effectiveMembers,
          })
        } else {
          if (built.target.selection === undefined) {
            return { kind: 'plan-rejected', rejections: [groupSelectionRejection(
              'invalid-selection',
              'diagnostic.write.invalidSelection',
              'the group selection plan has no canonical target selection',
              {
                group: normalized.group,
                layer: normalized.layer,
                operation: normalized.operation,
              },
            )] }
          }
          managerResult = await management.applyGroupSelection({
            ...routeBase,
            layer: normalized.layer,
            selection: built.target.selection,
          })
        }

        // Any manager invocation may have touched disk (failure/unknown after
        // rename stays truthful); drop the scopes its target path can affect.
        const affectedPaths = new Set<string>()
        if (built.layer?.path !== undefined) affectedPaths.add(built.layer.path)
        const managedValue: unknown = managerResult.value
        if (typeof managedValue === 'object' && managedValue !== null
          && typeof (managedValue as { path?: unknown }).path === 'string') {
          affectedPaths.add((managedValue as { path: string }).path)
        }
        kernel.invalidateWriteScope(scopeSnapshotOf(built.scope), [...affectedPaths])
        let outcome = managerResult.outcome
        let diagnostics = [...(managerResult.diagnostics ?? [])]
        let value = managerResult.value
        if (outcome === 'ok' && (typeof value !== 'object' || value === null || typeof value.changed !== 'boolean')) {
          outcome = 'unknown'
          value = undefined
          diagnostics.push({
            code: 'unknown-result',
            resource: { kind: 'model-prompt-group-selection', key: normalized.group, scope: built.resourceScope },
            ...(managerId === undefined ? {} : { managerId }),
            operation: normalized.operation === 'unlink' ? 'unlink' : normalized.operation === 'deleteGroupState' ? 'delete' : 'apply',
          })
        }
        if (outcome !== 'ok' || value === undefined) {
          const writeState = outcome === 'failure' || outcome === 'unknown' ? 'unknown' : 'not-written'
          const failurePath = value !== undefined && typeof value === 'object' && value !== null
            && typeof value.path === 'string'
            ? value.path
            : undefined
          const report = groupSelectionReportOf(built, {
            outcome,
            ...(managerId === undefined ? {} : { managerId }),
            changed: false,
            writeState,
            ...(failurePath === undefined ? {} : { path: failurePath }),
            diagnostics,
          })
          return { kind: 'report', report }
        }
        const changed = value.changed === true
        const path = value.path
        if (!changed) {
          const report = groupSelectionReportOf(built, {
            outcome: 'ok',
            ...(managerId === undefined ? {} : { managerId }),
            changed: false,
            writeState: 'unchanged',
            ...(path === undefined ? {} : { path }),
            diagnostics,
            ...(built.target.selection === undefined ? {} : { selection: built.resolution }),
            effectiveMembers: built.plan.effectiveMembers,
            unchanged: true,
          })
          return { kind: 'report', report }
        }

        // Only a real successful write performs one authoritative post-write
        // read / recompute; a failed read throws an explicit internal error.
        let postMembers: readonly string[]
        let postResolution: GroupSelectionResolution
        try {
          const snapshot = await dependencies.aliasRegistry.snapshot({ cwd: built.scope.projectRoot ?? undefined })
          postMembers = effectiveGroupMembersOf(snapshot.models, normalized.group)
          postResolution = await management.readGroupSelection({
            groupKey: normalized.group,
            scope: built.resourceScope,
            context: built.context,
            effectiveMembers: postMembers,
          })
          if (postResolution.status !== 'resolved') {
            throw new Error(`authoritative read returned status "${postResolution.status}"`)
          }
          if (postResolution.diagnostics.some((diagnostic) => diagnostic.code === 'unavailable-layer')) {
            throw new Error('authoritative read reported an unavailable layer')
          }
        } catch (error) {
          throw new Error(`post-write group selection read failed: ${errorMessage(error)}`)
        }
        const report = groupSelectionReportOf(built, {
          outcome: 'ok',
          ...(managerId === undefined ? {} : { managerId }),
          changed: true,
          writeState: 'written',
          ...(path === undefined ? {} : { path }),
          diagnostics,
          selection: postResolution,
          effectiveMembers: postMembers,
        })
        return { kind: 'report', report }
      })
    },

    async applyGroupAvailability(request, options): Promise<GroupAvailabilityApplyResult> {
      const normalized = normalizeGroupAvailabilityRequest(request)
      const effectiveCwd = options !== undefined && options.cwd !== undefined ? options.cwd : request.cwd
      return await kernel.runExclusive(async (): Promise<GroupAvailabilityApplyResult> => {
        const scope = await resolveScope(dependencies, { cwd: effectiveCwd })
        // Every write submission entry conservatively drops the request scope's
        // reads, including zero-write rejections and idempotent successes (#249 / #266).
        kernel.invalidateScope(scopeSnapshotOf(scope))
        throwIfAborted(options?.signal)
        const snapshot = await dependencies.aliasRegistry.snapshot({ cwd: scope.projectRoot ?? undefined })
        const registryLayers = await dependencies.aliasRegistry.layers({ cwd: scope.projectRoot ?? undefined })
        const members = groupAvailabilityMembersOf(normalized.group, snapshot.models, registryLayers)
        const target = planGroupAvailability({ group: normalized.group, action: normalized.action, members })
        if (target.rejections.length > 0) {
          return { kind: 'plan-rejected', rejections: target.rejections }
        }
        if (target.edits.length === 0) {
          return {
            kind: 'report',
            report: {
              group: normalized.group,
              action: normalized.action,
              results: [],
              digests: [],
              skipped: target.skipped,
              unchanged: true,
            },
          }
        }
        const { plan, unchanged } = await kernel.planRegistryMembers({
          kind: 'model',
          name: normalized.group,
          edits: target.edits,
          allowUnknownResource: true,
          includeBase: false,
          scope: scopeSnapshotOf(scope),
        }, { cwd: effectiveCwd })
        if (plan.rejections.length > 0) {
          return { kind: 'plan-rejected', rejections: plan.rejections }
        }
        throwIfAborted(options?.signal)
        const rows = await kernel.commitPlannedFiles(plan, unchanged)
        kernel.invalidateWriteScope(scopeSnapshotOf(scope), rows.flatMap((row) => typeof row.file === 'string' ? [row.file] : []))
        const zeroWrite = rows.length > 0 && rows.every((row) => row.ok && row.unchanged === true)
        return {
          kind: 'report',
          report: {
            group: normalized.group,
            action: normalized.action,
            results: rows,
            digests: [],
            skipped: target.skipped,
            ...(zeroWrite ? { unchanged: true as const } : {}),
          },
        }
      })
    },

    invalidate(options) {
      if (options === undefined) {
        kernel.invalidateAll()
        return
      }
      return invalidateScope(options)
    },

    composeSession(agentName, options) {
      return composeSessionFor(dependencies, agentName, resolveProjectRoot(), options)
    },

    chainReport(agentName, options) {
      return chainReportFor(dependencies, agentName, options)
    },

    async registryView(query, options) {
      return await registryViewOf(dependencies, query, options)
    },

    async promptLineage(options) {
      return await promptLineageOf(dependencies, options)
    },

    async readState(options) {
      const scope = await resolveScope(dependencies, options)
      const value: ControlStatePayload = { cwd: scope.requestedCwd, scope: scopeViewOf(scope) }
      return { value, token: manifestTokenOfState(value) }
    },

    async readRegistryView(query, options) {
      const value = await registryViewOf(dependencies, query, options)
      return { value, token: manifestTokenOfRegistryView(value) }
    },

    async readPromptLineage(options) {
      const inputs = await readControlInputs(dependencies, options)
      const value = projectPromptLineage({
        agents: inputs.agents,
        aliasSnapshot: inputs.aliasSnapshot,
        registryLayers: inputs.aliasLayers,
        aliasDiagnostics: inputs.aliasDiagnostics,
        scope: scopeViewOf(inputs.scope),
        cwd: inputs.scope.requestedCwd,
      })
      const promptEntryEtags = promptEntryEtagMap(inputs.aliasSnapshot.models)
      return { value, token: manifestTokenOfPromptLineage(value, promptEntryEtags) }
    },

    async listAgents(options) {
      const scope = await resolveScope(dependencies, options)
      const { agents, counts } = await readAgentResourceInputs(dependencies, scope.projectRoot)
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        agents: agents.map((agent) => agentResourceOf(agent, counts.get(agent.agentName) ?? ZERO_AGENT_DIAGNOSTICS)),
      }
    },

    async listModels(options) {
      const scope = await resolveScope(dependencies, options)
      const snapshot = await dependencies.aliasRegistry.snapshot({ cwd: scope.projectRoot ?? undefined })
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        models: snapshot.models.map(modelResourceOf),
      }
    },

    async listAliases(options) {
      const scope = await resolveScope(dependencies, options)
      const snapshot = await dependencies.aliasRegistry.snapshot({ cwd: scope.projectRoot ?? undefined })
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        aliases: snapshot.aliases,
      }
    },

    async agentDetail(providerId, origin, agentName, options) {
      const scope = await resolveScope(dependencies, options)
      return await readAgentDetail({ providerId, origin, agentName }, {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        fileSystem: dependencies.fileSystem,
        readInputs: () => readAgentResourceInputs(dependencies, scope.projectRoot),
        invalidateScope: () => kernel.invalidateScope(scopeSnapshotOf(scope)),
        resourceOf: (agent, counts) => agentResourceOf(agent, counts ?? ZERO_AGENT_DIAGNOSTICS),
      })
    },

    async assertAgentIdentity(providerId, origin, agentName, options) {
      const scope = await resolveScope(dependencies, options)
      await findAgentDefinition(dependencies, scope.projectRoot ?? undefined, providerId, origin, agentName)
    },

    async modelDetail(modelName, options) {
      const scope = await resolveScope(dependencies, options)
      const model = await findModelDefinition(dependencies, scope, modelName)
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        ...modelResourceOf(model),
      }
    },

    async agentChunks(providerId, origin, agentName, options) {
      const scope = await resolveScope(dependencies, options)
      const agent = await findAgentDefinition(dependencies, scope.projectRoot ?? undefined, providerId, origin, agentName)
      return chunksPayloadOf(agent.digests.chunks, agent.body)
    },

    async modelChunks(modelName, options) {
      const scope = await resolveScope(dependencies, options)
      const model = await findModelDefinition(dependencies, scope, modelName)
      if (model.digests === undefined) return []
      return chunksPayloadOf(model.digests.chunks, model.sysPrompt ?? '')
    },

    async agentChunk(providerId, origin, agentName, slot, options) {
      const scope = await resolveScope(dependencies, options)
      const agent = await findAgentDefinition(dependencies, scope.projectRoot ?? undefined, providerId, origin, agentName)
      const chunk = chunkPayloadOf(agent.digests.chunks, agent.body, slot)
      if (chunk === undefined) {
        throw new ResourceNotFoundError(`unknown chunk slot: ${slot}`)
      }
      return chunk
    },

    async modelChunk(modelName, slot, options) {
      const scope = await resolveScope(dependencies, options)
      const model = await findModelDefinition(dependencies, scope, modelName)
      if (model.digests === undefined) {
        throw new ResourceNotFoundError(`unknown chunk slot: ${slot}`)
      }
      const chunk = chunkPayloadOf(model.digests.chunks, model.sysPrompt ?? '', slot)
      if (chunk === undefined) {
        throw new ResourceNotFoundError(`unknown chunk slot: ${slot}`)
      }
      return chunk
    },

    async findings(options) {
      const { scope, agents, aliasSnapshot, agentDiagnostics, aliasDiagnostics } = await readControlInputs(dependencies, options)
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        agentDiagnostics,
        aliasDiagnostics,
        findings: controlFindingsOf(agents, aliasSnapshot, agentDiagnostics, aliasDiagnostics),
      }
    },

    async assemblies(options) {
      const { scope, agents } = await readControlInputs(dependencies, options)
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        assemblies: await projectAssemblies(dependencies, agents, scope.projectRoot ?? undefined),
      }
    },

    async registryLayers(options) {
      const { scope, aliasLayers } = await readControlInputs(dependencies, options)
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        registryLayers: aliasLayers,
      }
    },
  }
}

async function findAgentDefinition(
  dependencies: ControlDependencies,
  projectRoot: string | undefined,
  providerId: string,
  origin: string,
  agentName: string,
): Promise<AgentDefinition> {
  const agents = await dependencies.agentRegistry.list({ cwd: projectRoot })
  return requireStrictAgentDefinition(agents, { providerId, origin, agentName })
}

/** One same-generation read of the inputs behind agent resources and their counts (#278). */
async function readAgentResourceInputs(
  dependencies: ControlDependencies,
  projectRoot: string | null,
): Promise<{
  readonly agents: readonly AgentDefinition[]
  readonly counts: ReadonlyMap<string, AgentDiagnosticsCounts>
}> {
  const cwd = projectRoot ?? undefined
  const [agents, aliasSnapshot, agentDiagnostics] = await Promise.all([
    dependencies.agentRegistry.list({ cwd }),
    dependencies.aliasRegistry.snapshot({ cwd }),
    dependencies.agentRegistry.diagnostics({ cwd }),
  ])
  return { agents, counts: agentDiagnosticCountsOf(agents, aliasSnapshot, agentDiagnostics) }
}

async function findModelDefinition(
  dependencies: ControlDependencies,
  scope: ResolvedScope,
  modelName: string,
): Promise<ModelDefinition> {
  const snapshot = await dependencies.aliasRegistry.snapshot({ cwd: scope.projectRoot ?? undefined })
  const model = snapshot.models.find((candidate) => candidate.modelName === modelName)
  if (model === undefined) throw new ResourceNotFoundError(`unknown model resource: ${modelName}`)
  return model
}

/** One resolved chain read: the document, the snapshot and the engine's answer, one generation. */
interface ResolvedAgentChain {
  readonly definition: AgentDefinition
  readonly cwd: string | undefined
  readonly snapshot: AliasRegistrySnapshot
  readonly resolution: ChainResolution
}

/**
 * The read + engine call both session consumers share (tickets 19 / 58): one
 * document and one snapshot read in parallel through the injected registries,
 * handed to the frozen chain engine with the caller's inputs. There is no
 * second resolution path; only how a failure is presented differs per caller.
 */
async function resolveAgentChain(
  dependencies: ControlDependencies,
  agentName: string,
  projectRoot: string | undefined,
  options: ComposeSessionOptions | undefined,
): Promise<ResolvedAgentChain> {
  const cwd = options?.cwd ?? projectRoot
  // One read each, in parallel: the registries memoise per root, so the
  // document and the snapshot a caller resolves against are the ones this
  // call was answered from — never a half-refreshed pair.
  const identity = options?.identity
  const [definition, snapshot] = await Promise.all([
    identity === undefined
      ? dependencies.agentRegistry.get(agentName, { cwd })
      : findAgentDefinition(dependencies, cwd, identity.providerId, identity.origin, agentName),
    dependencies.aliasRegistry.snapshot({ cwd }),
  ])
  if (definition === undefined) throw new UnknownAgentError(agentName)
  // The engine call: the document as it was read, the snapshot as it was
  // read, and the session inputs composed from that same snapshot — the
  // entry's own `effort` column is the base and a caller's explicit value
  // only replaces the entries it names (D7).
  const agent = chainInputOf(definition)
  const resolution = resolveModelChain({
    agent,
    snapshot,
    ...sessionChainContext({
      agent,
      snapshot,
      policy: options?.policy ?? dependencies.resolveSelectionPolicy?.(),
      flavor: options?.flavor,
      itemEffort: options?.itemEffort,
      observations: options?.observations,
      now: options?.now,
    }),
  })
  return { definition, cwd, snapshot, resolution }
}

/** One session-start resolution over the shared chain read; a failure is thrown, not returned. */
async function composeSessionFor(
  dependencies: ControlDependencies,
  agentName: string,
  projectRoot: string | undefined,
  options: ComposeSessionOptions | undefined,
): Promise<ComposedAgentSession> {
  const { definition, cwd, snapshot, resolution } = await resolveAgentChain(dependencies, agentName, projectRoot, options)
  if (!resolution.ok) throw new ChainExhaustedError(resolution, refusalByPolicy(resolution))
  return composeSessionOf(definition, cwd, resolution, snapshot)
}

/**
 * One on-demand chain report (ticket 58): the same chain read as session start,
 * with the engine's failure kept as data. The scope rule is the snapshot's —
 * `null` is user-global — so the route and the panel read the same workspace the
 * other control calls read.
 */
async function chainReportFor(
  dependencies: ControlDependencies,
  agentName: string,
  options: ChainReportOptions | undefined,
): Promise<AgentChainReport> {
  const scope = await resolveScope(dependencies, options)
  const observation = resolveChainObservation(dependencies, options)
  const cwd = scope.projectRoot ?? undefined
  const chainOptions: ComposeSessionOptions = {
    ...options,
    cwd,
    ...(observation.observations === undefined ? {} : { observations: observation.observations }),
    ...(observation.observedAt === undefined ? {} : { now: observation.observedAt }),
  }
  const { resolution } = await resolveAgentChain(dependencies, agentName, cwd, chainOptions)
  return { report: resolution.report, exhausted: !resolution.ok, healthObservation: observation.healthObservation }
}

/**
 * Resolve the observation input of one chain report. Explicit caller options
 * win (and never consult the injected closure); otherwise the host closure is
 * read exactly once, matching the relation projection's rule.
 */
function resolveChainObservation(
  dependencies: ControlDependencies,
  options: ChainReportOptions | undefined,
): ResolvedObservation {
  if (options?.observations !== undefined || options?.now !== undefined) {
    return resolveExplicitObservation(options.observations, options.now)
  }
  return resolveInjectedObservation(dependencies.resolveObservations)
}

/**
 * Project every listed agent through the active assembly service.
 *
 * Each agent is resolved once through the same session-start path
 * {@link ControlCore.composeSession} uses, so the panel's plan and a summon's
 * plan can never disagree. A chain that ran out contributes no key: that
 * agent cannot be summoned, and a missing key is how the panel says so. No
 * provider mounted means the whole projection is empty.
 */
async function projectAssemblies(
  dependencies: ControlDependencies,
  agents: readonly AgentDefinition[],
  cwd: string | undefined,
): Promise<Readonly<Partial<Record<string, AssemblyPlan>>>> {
  const assembly = dependencies.resolveAssembly?.()
  if (assembly === undefined) return {}
  const entries = await Promise.all(agents.map(async (agent): Promise<readonly [string, AssemblyPlan] | undefined> => {
    try {
      const session = await composeSessionFor(dependencies, agent.agentName, cwd, { cwd })
      return [agent.agentName, assembly.plan(session)] as const
    } catch (error) {
      // Chain exhaustion is the documented "cannot assemble" answer; anything
      // else is a defect and must not be hidden behind a missing key.
      if (error instanceof ChainExhaustedError) return undefined
      throw error
    }
  }))
  const assemblies: Partial<Record<string, AssemblyPlan>> = {}
  for (const entry of entries) {
    if (entry !== undefined) assemblies[entry[0]] = entry[1]
  }
  return assemblies
}

/** Whether any route in the failed chain was refused by the host's allowlist. */
function refusalByPolicy(resolution: Extract<ChainResolution, { readonly ok: false }>): boolean {
  return resolution.report.candidates.some((candidate) => candidate.skipped === 'not-allowed')
}
