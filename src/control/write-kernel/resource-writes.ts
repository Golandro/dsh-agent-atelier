/**
 * Resource write kernel (#177/#227/#228/#259): the resource-agnostic
 * `plan → apply` seam under doc/model/alias resource adapters.
 *
 * Planning is pure once the read set is captured: agent documents reuse
 * `planDocumentEdits`; model and alias resources share the pure virtual registry
 * planner in `registry-edit.ts`. The plan carries an opaque, reproducible
 * read-set base (`wbase:v1:<digest>` over canonical JSON of the read set; the
 * digest function is injectable through the control core and never reuses a
 * read-face manifest token, entry ETag, chunk ETag, revision or scanId).
 *
 * Readers enforce envelope rules before planning: unknown resource kinds,
 * disallowed edit kinds, identity mismatches, unknown resources (unless an
 * add edit creates the resource) and the shared `MAX_EDITS` cap throw
 * `InvalidWriteRequestError` (400 `invalid-request`), never a `WriteRejection`.
 */
import { aliasRegistryLayers, contentTokenOf } from '../../catalog/index.ts'

import type { ControlFileSystem } from '../../catalog/index.ts'
import type { AgentDefinition, AgentRegistry, AliasRegistry } from '../../contract/index.ts'
import { errorMessage, InvalidWriteRequestError, ResourceNotFoundError } from '../client-contract/client-errors.ts'
import { composeAgentDocument, requireStrictAgentDefinition } from '../document/index.ts'
import { MAX_EDITS } from '../limits.ts'
import { planRegistryResource, type RegistryLayerReadState, type RegistryWriteReadSet } from './registry-edit.ts'
import { planDocumentEdits } from './writes.ts'
import { registryEditDigestTargets, type WriteDigestTarget } from './write-digests.ts'
import type { DocumentEdit } from '../document/index.ts'
import type {
  ResourceWriteEdit,
  ResourceWriteRequest,
  WritePlan,
  WritePlanEntry,
  WriteRejection,
  WriteResourceKind,
  WriteResourceTarget,
} from './write-contract.ts'
import type { RegistryEdit } from './registry-edit-contract.ts'
import type { ComposedAgentDocument } from '../document/index.ts'

/** Scope snapshot the read set was captured in (#227: part of the base). */
export interface WriteScopeSnapshot {
  readonly cwd: string | null
  readonly projectRoot: string | null
}

/** Captured read set of an agent document resource. */
export interface AgentResourceWriteReadSet {
  readonly kind: 'agent'
  readonly name: string
  readonly scope: WriteScopeSnapshot
  readonly document: ComposedAgentDocument
}

/** Captured read set of a model-entry or alias resource (full registry layers + snapshot fallback). */
export type RegistryResourceWriteReadSet = RegistryWriteReadSet

/** The read set union consumed by the pure resource planner. */
export type ResourceWriteReadSet = AgentResourceWriteReadSet | RegistryResourceWriteReadSet

/** One net-zero target file reported as `unchanged: true` on apply. */
export interface UnchangedWriteFile {
  readonly file: string
  readonly editIndices: readonly number[]
}

/** Pure plan plus net-zero targets (the public plan carries only entries/rejections/base). */
export interface ResourcePlanInternal {
  readonly plan: WritePlan
  readonly unchanged: readonly UnchangedWriteFile[]
}

/** Injectable read-set digest; production defaults to the catalog canonical-JSON BLAKE3 token. */
export type WriteBaseDigest = (manifest: unknown) => string

/** Prefix marking the independent plan-base format (never a read-face ETag). */
export const WRITE_BASE_PREFIX = 'wbase:v1:'

/** Default base digest: canonical JSON → BLAKE3 → `b3s:` token, then the base prefix. */
export const defaultWriteBaseDigest: WriteBaseDigest = (manifest) => contentTokenOf(manifest)

/** Build the opaque read-set base from its canonical manifest. */
export function writeBaseOf(manifest: unknown, digest: WriteBaseDigest = defaultWriteBaseDigest): string {
  const value = digest(manifest)
  if (typeof value !== 'string' || value.length === 0) throw new Error('write base digest must return a non-empty string')
  return `${WRITE_BASE_PREFIX}${value}`
}

const RESOURCE_EDIT_KINDS: Readonly<Record<WriteResourceKind, ReadonlySet<string>>> = {
  agent: new Set(['setBlockText', 'setFrontmatterField']),
  model: new Set(['setSysPrompt', 'setModelGroup', 'setAvailable', 'addModel', 'deleteModel']),
  alias: new Set(['remapAlias', 'addAlias', 'deleteAlias']),
}

/**
 * Resource reader envelope validation (#228): the target kind must be one of
 * the three resources, each edit kind must belong to that resource, every
 * edit's identity field must equal the resource name, and the shared cap applies.
 * Throws `InvalidWriteRequestError`, never a rejection.
 */
export function validateResourceWriteRequest(request: ResourceWriteRequest): void {
  const target: unknown = request.resource
  if (typeof target !== 'object' || target === null) throw new InvalidWriteRequestError('resource must be an object')
  const candidate = target as { readonly kind?: unknown; readonly name?: unknown }
  const kind = candidate.kind
  if (kind !== 'agent' && kind !== 'model' && kind !== 'alias') {
    throw new InvalidWriteRequestError(`unknown resource kind: ${String(kind)}`)
  }
  if (typeof candidate.name !== 'string' || candidate.name.length === 0) {
    throw new InvalidWriteRequestError('resource name must be a non-empty string')
  }
  const name = candidate.name
  if (request.identity !== undefined) {
    if (kind !== 'agent') throw new InvalidWriteRequestError('identity is only valid for an agent resource')
    const identity: unknown = request.identity
    if (typeof identity !== 'object' || identity === null) throw new InvalidWriteRequestError('identity must be an object')
    const candidateIdentity = identity as { readonly providerId?: unknown; readonly origin?: unknown }
    if (typeof candidateIdentity.providerId !== 'string' || candidateIdentity.providerId.length === 0) {
      throw new InvalidWriteRequestError('identity.providerId must be a non-empty string')
    }
    if (typeof candidateIdentity.origin !== 'string' || candidateIdentity.origin.length === 0) {
      throw new InvalidWriteRequestError('identity.origin must be a non-empty string')
    }
  }
  if (!Array.isArray(request.edits)) throw new InvalidWriteRequestError('edits must be an array')
  if (request.edits.length > MAX_EDITS) throw new InvalidWriteRequestError(`edits exceeds ${MAX_EDITS} entries`)
  const allowed = RESOURCE_EDIT_KINDS[kind]
  for (const [index, raw] of (request.edits as readonly unknown[]).entries()) {
    if (typeof raw !== 'object' || raw === null) throw new InvalidWriteRequestError(`edits[${index}]: edit must be an object`)
    const edit = raw as Record<string, unknown>
    const editKind = edit.kind
    if (typeof editKind !== 'string' || !allowed.has(editKind)) {
      throw new InvalidWriteRequestError(`edits[${index}]: kind "${String(editKind)}" is not allowed for a ${kind} resource`)
    }
    const identity = kind === 'agent' ? edit.agentName : kind === 'model' ? edit.modelName : edit.alias
    if (identity !== name) {
      throw new InvalidWriteRequestError(`edits[${index}]: edit identity does not match resource "${name}"`)
    }
  }
}

/** The resource target a read set belongs to. */
export function resourceTargetOf(readSet: ResourceWriteReadSet): WriteResourceTarget {
  return { kind: readSet.kind, name: readSet.name }
}

/** Dependencies the async read-set capture needs (injected by the control core). */
export interface ResourceReadDependencies {
  readonly agentRegistry: AgentRegistry
  readonly aliasRegistry: AliasRegistry
  readonly fileSystem: ControlFileSystem
  readonly resolveDshHome: () => string
}

/** Capture one agent document resource read set; an unknown agent is an envelope invalid-request. */
export async function readAgentResourceWriteReadSet(
  dependencies: ResourceReadDependencies,
  name: string,
  scope: WriteScopeSnapshot,
  identity?: { readonly providerId: string; readonly origin: string } | undefined,
): Promise<AgentResourceWriteReadSet> {
  const definition: AgentDefinition | undefined = identity === undefined
    ? await dependencies.agentRegistry.get(name, { cwd: scope.projectRoot ?? undefined })
    : await strictAgentReadSetDefinition(dependencies, name, scope, identity)
  if (definition === undefined) throw new InvalidWriteRequestError(`unknown agent resource: "${name}"`)
  let baseText: string | undefined
  try {
    baseText = await dependencies.fileSystem.readTextFile(definition.path)
  } catch (error) {
    throw new InvalidWriteRequestError(`agent document is unreadable: ${definition.path}: ${errorMessage(error)}`)
  }
  if (baseText === undefined) throw new InvalidWriteRequestError(`agent document is unreadable: ${definition.path}`)
  return { kind: 'agent', name, scope, document: composeAgentDocument(definition, baseText) }
}

/** Resolve a strict identity through the shared document helper, preserving the write envelope error type. */
async function strictAgentReadSetDefinition(
  dependencies: ResourceReadDependencies,
  name: string,
  scope: WriteScopeSnapshot,
  identity: { readonly providerId: string; readonly origin: string },
): Promise<AgentDefinition> {
  const agents = await dependencies.agentRegistry.list({ cwd: scope.projectRoot ?? undefined })
  try {
    return requireStrictAgentDefinition(agents, {
      providerId: identity.providerId,
      origin: identity.origin,
      agentName: name,
    })
  } catch (error) {
    if (error instanceof ResourceNotFoundError) throw new InvalidWriteRequestError(error.message)
    throw error
  }
}

/** Capture all registry layers' raw bytes plus the catalog snapshot used for fallback/built-ins. */
export async function readRegistryResourceWriteReadSet(
  dependencies: ResourceReadDependencies,
  kind: 'model' | 'alias',
  name: string,
  scope: WriteScopeSnapshot,
): Promise<RegistryResourceWriteReadSet> {
  const layerTable = aliasRegistryLayers(scope.projectRoot ?? undefined, dependencies.resolveDshHome())
  const layers: RegistryLayerReadState[] = []
  for (const entry of layerTable) {
    try {
      const text = await dependencies.fileSystem.readTextFile(entry.path)
      layers.push({ source: entry.source, path: entry.path, exists: text !== undefined, text, readError: undefined })
    } catch (error) {
      layers.push({ source: entry.source, path: entry.path, exists: false, text: undefined, readError: errorMessage(error) })
    }
  }
  const snapshot = await dependencies.aliasRegistry.snapshot({ cwd: scope.projectRoot ?? undefined })
  return {
    kind,
    name,
    scope,
    layers,
    snapshotModels: snapshot.models,
    snapshotAliases: snapshot.aliases,
  }
}

/** Capture the read set for any resource target (agent strict; registry strict existence is checked at plan). */
export async function readResourceWriteReadSet(
  dependencies: ResourceReadDependencies,
  target: WriteResourceTarget,
  scope: WriteScopeSnapshot,
  identity?: { readonly providerId: string; readonly origin: string } | undefined,
): Promise<ResourceWriteReadSet> {
  if (target.kind === 'agent') return await readAgentResourceWriteReadSet(dependencies, target.name, scope, identity)
  return await readRegistryResourceWriteReadSet(dependencies, target.kind, target.name, scope)
}

function canonicalSnapshotOf(readSet: RegistryResourceWriteReadSet): unknown {
  return {
    models: readSet.snapshotModels.map((model) => ({
      modelName: model.modelName,
      provider: model.provider,
      model: model.model,
      available: model.available,
      source: model.source,
      path: model.path ?? null,
      modelGroup: model.modelGroup ?? null,
      synthesized: model.synthesized === true,
    })),
    aliases: readSet.snapshotAliases.map((alias) => ({
      alias: alias.alias,
      targets: [...alias.targets],
      source: alias.source,
      path: alias.path ?? null,
    })),
  }
}

/** Canonical read-set manifest covered by the opaque base. */
export function writeBaseManifestOf(readSet: ResourceWriteReadSet): unknown {
  if (readSet.kind === 'agent') {
    return {
      baseVersion: 1,
      resource: { kind: 'agent', name: readSet.name },
      scope: { cwd: readSet.scope.cwd, projectRoot: readSet.scope.projectRoot },
      document: {
        path: readSet.document.path,
        providerId: readSet.document.providerId,
        origin: readSet.document.origin,
        source: readSet.document.source,
        framing: readSet.document.framing,
        frontmatterText: readSet.document.frontmatterText,
        bodyText: readSet.document.bodyText,
        baseText: readSet.document.baseText,
      },
    }
  }
  return {
    baseVersion: 1,
    resource: { kind: readSet.kind, name: readSet.name },
    scope: { cwd: readSet.scope.cwd, projectRoot: readSet.scope.projectRoot },
    layers: readSet.layers.map((layer) => ({
      source: layer.source,
      path: layer.path,
      exists: layer.exists,
      text: layer.text ?? null,
      readError: layer.readError ?? null,
    })),
    snapshot: canonicalSnapshotOf(readSet),
  }
}

/** One pure plan with its net-zero targets; the digest function may be injected. */
export function planResourceEditsInternal(
  readSet: ResourceWriteReadSet,
  edits: readonly ResourceWriteEdit[],
  options: {
    readonly baseDigest?: WriteBaseDigest | undefined
    readonly allowUnknownResource?: boolean | undefined
    readonly includeBase?: boolean | undefined
  } = {},
): ResourcePlanInternal {
  const resource = resourceTargetOf(readSet)
  validateResourceWriteRequest({ resource, edits })
  let entries: readonly WritePlanEntry[]
  let rejections: readonly WriteRejection[]
  let unchanged: readonly UnchangedWriteFile[]
  if (readSet.kind === 'agent') {
    const docEdits = edits as readonly DocumentEdit[]
    const planned = planDocumentEdits(readSet.document, docEdits)
    entries = planned.entries
    rejections = planned.rejections
    const netZero = planned.entries.length === 0 && planned.rejections.length === 0 && docEdits.length > 0
    unchanged = netZero ? [{ file: readSet.document.path, editIndices: docEdits.map((_, index) => index) }] : []
  } else {
    const outcome = planRegistryResource(readSet, edits as readonly RegistryEdit[], {
      allowUnknownResource: options.allowUnknownResource,
    })
    entries = outcome.entries
    rejections = outcome.rejections
    unchanged = outcome.unchanged
  }
  const base = options.includeBase === false ? undefined : writeBaseOf(writeBaseManifestOf(readSet), options.baseDigest)
  return { plan: { entries, rejections, ...(base === undefined ? {} : { base }) }, unchanged }
}

/** Pure resource plan: same read set + edits → same plan, no I/O. */
export function planResourceEdits(
  readSet: ResourceWriteReadSet,
  edits: readonly ResourceWriteEdit[],
  options: { readonly baseDigest?: WriteBaseDigest | undefined } = {},
): WritePlan {
  return planResourceEditsInternal(readSet, edits, options).plan
}

/**
 * Internal multi-member registry planning seam (#266): plan existing registry
 * edits that address several model members (server-side group expansion)
 * without relaxing the single-entity resource reader's strict identity check.
 * Group availability never needs a plan base, so `includeBase` defaults to off.
 */
export function planRegistryMemberEdits(
  readSet: RegistryResourceWriteReadSet,
  edits: readonly RegistryEdit[],
  options: {
    readonly allowUnknownResource?: boolean | undefined
    readonly includeBase?: boolean | undefined
    readonly baseDigest?: WriteBaseDigest | undefined
  } = {},
): ResourcePlanInternal {
  const outcome = planRegistryResource(readSet, edits, {
    allowUnknownResource: options.allowUnknownResource ?? true,
  })
  const base = options.includeBase === false ? undefined : writeBaseOf(writeBaseManifestOf(readSet), options.baseDigest)
  return {
    plan: {
      entries: outcome.entries,
      rejections: outcome.rejections,
      ...(base === undefined ? {} : { base }),
    },
    unchanged: outcome.unchanged,
  }
}

/** Post-write digest targets of one successful resource write (#256 rules). */
export function resourceDigestTargets(
  readSet: ResourceWriteReadSet,
  edits: readonly ResourceWriteEdit[],
): readonly WriteDigestTarget[] {
  if (readSet.kind === 'agent') return [{ kind: 'agent', name: readSet.name }]
  if (readSet.kind === 'model') {
    const promptAffected = (edits as readonly RegistryEdit[]).some((edit) => registryEditDigestTargets(edit).length > 0)
    return promptAffected ? [{ kind: 'model', name: readSet.name }] : []
  }
  return []
}
