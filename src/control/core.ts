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
import { inspectAliasRegistry } from '../catalog/index.ts'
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
  ModelDefinition,
  ModelSelectionPolicy,
  PolicyManagers,
  ResourceOwner,
} from '../contract/index.ts'
import type { ControlFileSystem } from '../catalog/ports.ts'
import { errorMessage, ResourceNotFoundError, UnknownAgentError } from './client-errors.ts'
import { composeAgentDocument } from './compose.ts'
import { resolveExplicitObservation, resolveInjectedObservation } from './health-observation.ts'
import {
  manifestTokenOfPromptLineage,
  manifestTokenOfRegistryView,
  manifestTokenOfState,
  promptEntryEtagMap,
} from './read-manifest.ts'
import { agentResourceOf, modelResourceOf } from './read-resources.ts'
import { projectRegistryView } from './registry-view.ts'
import { projectPromptLineage } from './prompt-lineage.ts'
import { readGroupFacts } from './group-read.ts'
import { buildGroups, createRegistryRelationContext } from './registry-relation.ts'
import { sessionChainContext } from './resolve.ts'
import type { AgentChainReport, ChainReportOptions, ComposeSessionOptions, ComposedAgentSession } from './session.ts'
import { ChainExhaustedError, chainInputOf, composeSessionOf } from './session-agent.ts'
import { commitPlan, planDocumentEdits } from './writes.ts'
import {
  planResourceEdits,
  planResourceEditsInternal,
  readRegistryResourceWriteReadSet,
  readResourceWriteReadSet,
  resourceDigestTargets,
  validateResourceWriteRequest,
  type ResourceReadDependencies,
  type WriteBaseDigest,
} from './resource-writes.ts'
import {
  commitDigestTargets,
  computeWriteDigests,
  type WriteDigestTarget,
} from './write-digests.ts'
import type {
  ComposedAgentDocument,
  ControlFinding,
  ControlSnapshot,
  ControlStatePayload,
  DocumentEdit,
  RegistryEdit,
  ResourceApplyResult,
  ResourceWriteRequest,
  WritePlan,
  WritePlanEntry,
  WriteReport,
  WriteRejection,
  WriteResult,
  WriteFailureCode,
} from './types.ts'
import type {
  AgentCollectionPayload,
  AgentDetailPayload,
  AliasCollectionPayload,
  AssembliesPayload,
  ChunkPayload,
  FindingsPayload,
  ModelCollectionPayload,
  ModelDetailPayload,
  RegistryLayersPayload,
} from './read-resources.ts'
import type { ObservationResolver, ResolvedObservation } from './health-observation.ts'
import type { RegistryView, RegistryViewQuery } from './registry-view.ts'
import type { PromptLineageView } from './prompt-lineage.ts'
import type { RegistryGroupReads } from './registry-relation.ts'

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
  /** Drop the memoised reads; the next query rescans. */
  invalidate(): void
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
  /** One model resource by model name. */
  modelDetail(modelName: string, options?: { readonly cwd?: string | null | undefined }): Promise<ModelDetailPayload>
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

function findingsOf(
  agents: readonly AgentDefinition[],
  aliasSnapshot: AliasRegistrySnapshot,
  agentDiagnostics: readonly AgentDiagnostic[],
  aliasDiagnostics: readonly AliasDiagnostic[],
): ControlFinding[] {
  return [
    ...agentDiagnostics.map((diagnostic) => ({ origin: 'agent-scan' as const, diagnostic })),
    ...aliasDiagnostics.map((diagnostic) => ({ origin: 'registry-layer' as const, diagnostic })),
    ...inspectAliasRegistry(aliasSnapshot, agents).map((finding) => ({ origin: 'cross-layer' as const, finding })),
  ]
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
  const groups = buildGroups(createRegistryRelationContext({
    agents: inputs.agents,
    aliasSnapshot: inputs.aliasSnapshot,
    registryLayers: inputs.aliasLayers,
    aliasDiagnostics: inputs.aliasDiagnostics,
  }), undefined)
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

/** Legacy projection of one plan: no base, no ownership indices, no rejection `file`. */
function projectLegacyPlan(plan: WritePlan): WritePlan {
  return {
    entries: plan.entries.map((entry): WritePlanEntry => ({
      ...(entry.agentName === undefined ? {} : { agentName: entry.agentName }),
      file: entry.file,
      content: entry.content,
      blockIds: entry.blockIds,
      baseText: entry.baseText,
    })),
    rejections: plan.rejections.map((rejection): WriteRejection => {
      const { file: _file, ...rest } = rejection
      return rest
    }),
  }
}

/** Legacy projection of one report row: no `editIndices`, no `unchanged`. */
function projectLegacyResult(row: WriteResult): WriteResult {
  if (row.ok) return { ok: true, file: row.file }
  const { editIndices: _indices, ...rest } = row
  return rest
}

/** Legacy projection of one report: existing `{results, digests}` shape only. */
function projectLegacyReport(report: WriteReport): WriteReport {
  return { results: report.results.map(projectLegacyResult), digests: report.digests }
}

/** Model/alias kind of one registry edit for the legacy single-edit adapter. */
function registryResourceTargetOf(edit: RegistryEdit): { readonly kind: 'model' | 'alias'; readonly name: string } {
  if (edit.kind === 'remapAlias' || edit.kind === 'deleteAlias' || edit.kind === 'addAlias') {
    return { kind: 'alias', name: edit.alias }
  }
  return { kind: 'model', name: edit.modelName }
}

/** Legacy single-row projection of one registry plan rejection. */
function rejectionResultRow(rejection: WriteRejection): WriteResult {
  return {
    ok: false,
    file: rejection.file,
    code: rejection.code as WriteFailureCode,
    message: rejection.message,
    ...(rejection.messageKey === undefined ? {} : { messageKey: rejection.messageKey }),
    ...(rejection.params === undefined ? {} : { params: rejection.params }),
  }
}

/** Create the control core over the two registries and the write port. */
export function createControlCore(dependencies: ControlDependencies): ControlCore {
  const resolveProjectRoot = (): string | undefined => dependencies.resolveProjectRoot?.()

  /** Single in-process write critical section (#227): serializes all write paths. */
  let writeTail: Promise<void> = Promise.resolve()
  const withWriteLock = async <Value>(action: () => Promise<Value>): Promise<Value> => {
    const previous = writeTail
    let release: () => void = () => {}
    writeTail = new Promise<void>((resolve) => { release = resolve })
    await previous
    try {
      return await action()
    } finally {
      release()
    }
  }

  const resourceReadDependencies: ResourceReadDependencies = {
    agentRegistry: dependencies.agentRegistry,
    aliasRegistry: dependencies.aliasRegistry,
    fileSystem: dependencies.fileSystem,
    resolveDshHome: dependencies.resolveDshHome,
  }

  const invalidateRegistries = (): void => {
    dependencies.agentRegistry.invalidate()
    dependencies.aliasRegistry.invalidate()
  }

  /**
   * Attach post-write digest metadata (#249/#256). Only a successful write
   * enters a new generation: invalidate both registries, then read back each
   * successful target once from the authoritative catalog state. Failures stay
   * data rows with `digests: []`; a read/digest failure throws and never
   * returns a 200-style report with incomplete digests.
   */
  const attachWriteDigests = async (
    rows: readonly WriteResult[],
    targetsOf: () => readonly WriteDigestTarget[],
    options: { readonly cwd?: string | null | undefined } | undefined,
  ): Promise<WriteReport> => {
    if (!rows.some((row) => row.ok)) return { results: rows, digests: [] }
    invalidateRegistries()
    const targets = targetsOf()
    if (targets.length === 0) return { results: rows, digests: [] }
    const scope = await resolveScope(dependencies, options)
    const digests = await computeWriteDigests({
      agentRegistry: dependencies.agentRegistry,
      aliasRegistry: dependencies.aliasRegistry,
      projectRoot: scope.projectRoot ?? undefined,
    }, targets)
    return { results: rows, digests }
  }

  /** Execute one planned resource write: changed entries + net-zero unchanged rows. */
  const commitResourceRows = async (
    plan: WritePlan,
    unchanged: readonly { readonly file: string; readonly editIndices: readonly number[] }[],
  ): Promise<readonly WriteResult[]> => {
    const rows: WriteResult[] = []
    if (plan.entries.length > 0) {
      const committed = await commitPlan({ entries: plan.entries, rejections: [] }, dependencies.fileSystem)
      rows.push(...committed.results)
    }
    for (const target of unchanged) {
      rows.push({ ok: true, file: target.file, unchanged: true, editIndices: target.editIndices })
    }
    return rows
  }

  return {
    async snapshot(options) {
      const { scope, agents, aliasSnapshot, aliasLayers, agentDiagnostics, aliasDiagnostics } = await readControlInputs(dependencies, options)
      const cwd = scope.projectRoot ?? undefined
      // One normalized view; the UI renders it and never re-merges the families.
      const findings = findingsOf(agents, aliasSnapshot, agentDiagnostics, aliasDiagnostics)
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
      const baseText = await dependencies.fileSystem.readTextFile(definition.path)
      if (baseText === undefined) throw new Error(`agent document is unreadable: ${definition.path}`)
      return composeAgentDocument(definition, baseText)
    },

    plan(doc, edits) {
      return projectLegacyPlan(planDocumentEdits(doc, edits))
    },

    async commit(plan, options) {
      return await withWriteLock(async () => {
        const rows = await commitPlan(plan, dependencies.fileSystem)
        const report = await attachWriteDigests(
          rows.results,
          () => commitDigestTargets(plan.entries, rows.results),
          options,
        )
        return projectLegacyReport(report)
      })
    },

    async applyRegistryEdit(edit, options) {
      return await withWriteLock(async () => {
        // The layer an edit lands in follows the *same* scope as the reads
        // (ticket 37/#204): the walked project root, never the raw cwd.
        const scope = await resolveScope(dependencies, options)
        const target = registryResourceTargetOf(edit)
        const readSet = await readRegistryResourceWriteReadSet(
          resourceReadDependencies,
          target.kind,
          target.name,
          scopeSnapshotOf(scope),
        )
        const { plan, unchanged } = planResourceEditsInternal(readSet, [edit], {
          baseDigest: dependencies.writeBaseDigest,
          allowUnknownResource: true,
          includeBase: false,
        })
        if (plan.rejections.length > 0) {
          const rows = plan.rejections.map(rejectionResultRow)
          const report = await attachWriteDigests(rows, () => [], options)
          return projectLegacyReport(report)
        }
        const rows = await commitResourceRows(plan, unchanged)
        const report = await attachWriteDigests(rows, () => resourceDigestTargets(readSet, [edit]), options)
        return projectLegacyReport(report)
      })
    },

    async planResource(request, options) {
      validateResourceWriteRequest(request)
      const scope = await resolveScope(dependencies, options)
      const readSet = await readResourceWriteReadSet(resourceReadDependencies, request.resource, scopeSnapshotOf(scope))
      return planResourceEdits(readSet, request.edits, { baseDigest: dependencies.writeBaseDigest })
    },

    async applyResourcePlan(request, options): Promise<ResourceApplyResult> {
      return await withWriteLock(async (): Promise<ResourceApplyResult> => {
        validateResourceWriteRequest(request)
        const scope = await resolveScope(dependencies, options)
        const readSet = await readResourceWriteReadSet(resourceReadDependencies, request.resource, scopeSnapshotOf(scope))
        const { plan, unchanged } = planResourceEditsInternal(readSet, request.edits, {
          baseDigest: dependencies.writeBaseDigest,
        })
        if (request.base !== undefined && request.base !== plan.base) return { kind: 'stale-plan' }
        if (plan.rejections.length > 0) return { kind: 'plan-rejected', rejections: plan.rejections }
        const rows = await commitResourceRows(plan, unchanged)
        const report = await attachWriteDigests(rows, () => resourceDigestTargets(readSet, request.edits), options)
        return { kind: 'report', report }
      })
    },

    invalidate() {
      invalidateRegistries()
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
      const agents = await dependencies.agentRegistry.list({ cwd: scope.projectRoot ?? undefined })
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        agents: agents.map(agentResourceOf),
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
      const agent = await findAgentDefinition(dependencies, scope.projectRoot ?? undefined, providerId, origin, agentName)
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        ...agentResourceOf(agent),
      }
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

    async agentChunk(providerId, origin, agentName, slot, options) {
      const scope = await resolveScope(dependencies, options)
      const agent = await findAgentDefinition(dependencies, scope.projectRoot ?? undefined, providerId, origin, agentName)
      const chunk = agent.digests.chunks.find((candidate) => candidate.slot === slot)
      if (chunk === undefined) {
        throw new ResourceNotFoundError(`unknown chunk slot: ${slot}`)
      }
      return { slot, etag: chunk.etag, text: agent.body }
    },

    async modelChunk(modelName, slot, options) {
      const scope = await resolveScope(dependencies, options)
      const model = await findModelDefinition(dependencies, scope, modelName)
      const chunk = model.digests?.chunks.find((candidate) => candidate.slot === slot)
      if (chunk === undefined) {
        throw new ResourceNotFoundError(`unknown chunk slot: ${slot}`)
      }
      return { slot, etag: chunk.etag, text: model.sysPrompt ?? '' }
    },

    async findings(options) {
      const { scope, agents, aliasSnapshot, agentDiagnostics, aliasDiagnostics } = await readControlInputs(dependencies, options)
      return {
        cwd: scope.requestedCwd,
        scope: scopeViewOf(scope),
        agentDiagnostics,
        aliasDiagnostics,
        findings: findingsOf(agents, aliasSnapshot, agentDiagnostics, aliasDiagnostics),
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
  const agent = agents.find((candidate) => (
    candidate.providerId === providerId
    && candidate.origin === origin
    && candidate.agentName === agentName
  ))
  if (agent === undefined) {
    throw new ResourceNotFoundError(`unknown agent resource: ${providerId}/${origin}/${agentName}`)
  }
  return agent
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

/**
 * Plan a caller's dirty edits against the *current* disk state: group them per
 * agent, compose each document, and plan one write per document.
 *
 * This is the single implementation of the edits-in → plan-out projection that
 * both {@link AgentDocPort} and ticket 12's HTTP wire consume; the route must
 * not re-group edits itself. Edits for an unknown agent become `unknown-agent`
 * rejections instead of throws.
 */
export async function planDirtyEdits(
  core: ControlCore,
  dirty: readonly DocumentEdit[],
  options: { readonly cwd?: string | null | undefined } = {},
): Promise<WritePlan> {
  const groups = new Map<string, { readonly edits: DocumentEdit[]; readonly indices: number[] }>()
  for (let index = 0; index < dirty.length; index += 1) {
    const edit = dirty[index]
    if (edit === undefined) break
    const group = groups.get(edit.agentName)
    if (group === undefined) groups.set(edit.agentName, { edits: [edit], indices: [index] })
    else {
      group.edits.push(edit)
      group.indices.push(index)
    }
  }
  const entries: WritePlanEntry[] = []
  const rejections: WriteRejection[] = []
  for (const [agentName, group] of groups) {
    let doc: ComposedAgentDocument
    try {
      doc = await core.compose(agentName, options)
    } catch (error) {
      // Not keyified, on purpose: the code is `unknown-agent` but the text is
      // whatever the compose step threw — `unknown agent: "x"` or
      // `agent document is unreadable: <path>`. Two skeletons plus an arbitrary
      // path is not one key, and the closed set has no slot for "could not even
      // compose". The per-edit mismatch below (`writes.ts`) is the keyable one.
      for (const editIndex of group.indices) {
        rejections.push({ code: 'unknown-agent', message: errorMessage(error), editIndex })
      }
      continue
    }
    const planned = core.plan(doc, group.edits)
    entries.push(...planned.entries)
    rejections.push(...planned.rejections.map((rejection): WriteRejection => {
      const original = group.indices[rejection.editIndex]
      return original === undefined ? rejection : { ...rejection, editIndex: original }
    }))
  }
  rejections.sort((left, right) => left.editIndex - right.editIndex)
  return { entries, rejections }
}

/** The wiring seam ticket 12 binds components to: reads plus a dirty-edit commit. */
export interface AgentDocPort {
  read(agentName: string): Promise<ComposedAgentDocument>
  /**
   * Commit the editor's dirty edits: grouped per agent, planned against the
   * *current* disk state (re-read here), committed in one report. Edits for an
   * unknown agent come back as `unknown-agent` rejections, never a throw.
   */
  commit(dirty: readonly DocumentEdit[]): Promise<WriteReport>
  invalidate(): void
}

/** Bind a doc port to a core (and a cwd, for the workspace the UI is looking at). */
export function createAgentDocPort(core: ControlCore, options: { readonly cwd?: string | undefined } = {}): AgentDocPort {
  return {
    read: (agentName) => core.compose(agentName, options),
    async commit(dirty) {
      return await core.commit(await planDirtyEdits(core, dirty, options), options)
    },
    invalidate: () => core.invalidate(),
  }
}
