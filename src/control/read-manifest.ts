// Read-face content manifest token construction (#255) with explicit field
// classification and a conservation guard. Every business/display field enters
// the manifest; transport/collection fields (`observedAt`, `scanId`) are
// excluded; prompt payloads are substituted by the exact entry ETag when one
// covers the same bytes. Any unclassified field throws instead of silently
// leaking into (or disappearing from) the manifest token.
import { contentTokenOf } from '../catalog/index.ts'

import type { RegistryView } from './registry-view.ts'
import type { PromptLineageView } from './prompt-lineage.ts'
import type { ModelDetailPayload } from './client-contract/read-resources.ts'
import type { ControlStatePayload } from './client-contract/read-contract.ts'

/** Raised when a read-face response carries a field with no manifest classification. */
export class ManifestFieldClassificationError extends Error {
  constructor(fieldPath: string) {
    super(`read-face manifest field is not classified: ${fieldPath}`)
    this.name = 'ManifestFieldClassificationError'
  }
}

interface ValueSchema { readonly kind: 'value' }
interface ObjectSchema { readonly kind: 'object'; readonly fields: Readonly<Record<string, FieldRule>> }
interface ArraySchema { readonly kind: 'array'; readonly item: Schema }
interface RecordSchema { readonly kind: 'record'; readonly value: Schema }
interface UnionSchema {
  readonly kind: 'union'
  readonly discriminator: string
  readonly variants: Readonly<Record<string, Schema>>
}
type Schema = ValueSchema | ObjectSchema | ArraySchema | RecordSchema | UnionSchema

type FieldRule =
  | { readonly kind: 'include'; readonly schema: Schema }
  | { readonly kind: 'exclude' }
  | { readonly kind: 'prompt' }

interface ManifestContext {
  readonly promptEntryEtags: ReadonlyMap<string, string>
}

const VALUE: ValueSchema = { kind: 'value' }
const EXCLUDE: FieldRule = { kind: 'exclude' }
const PROMPT: FieldRule = { kind: 'prompt' }
const EMPTY_CONTEXT: ManifestContext = { promptEntryEtags: new Map() }

function field(schema: Schema = VALUE): FieldRule {
  return { kind: 'include', schema }
}

function object(fields: Record<string, FieldRule>): ObjectSchema {
  return { kind: 'object', fields }
}

function arrayItems(item: Schema): ArraySchema {
  return { kind: 'array', item }
}

function recordValues(value: Schema): RecordSchema {
  return { kind: 'record', value }
}

function union(discriminator: string, variants: Record<string, Schema>): UnionSchema {
  return { kind: 'union', discriminator, variants }
}

const scopeSchema = object({
  cwd: field(),
  projectRoot: field(),
})

const routeSchema = object({ provider: field(), model: field() })
const chunkDigestSchema = object({ slot: field(), etag: field() })
const digestsSchema = object({
  entryETag: field(),
  chunks: field(arrayItems(chunkDigestSchema)),
})

const modelDeclarationSchema = object({
  modelName: field(),
  provider: field(),
  model: field(),
  sysPrompt: PROMPT,
  available: field(),
  modelGroup: field(),
  effort: field(),
  source: field(),
  path: field(),
  synthesized: field(),
  digests: field(digestsSchema),
})

const modelDefinitionSchema = object({
  modelName: field(),
  provider: field(),
  model: field(),
  sysPrompt: PROMPT,
  available: field(),
  modelGroup: field(),
  effort: field(),
  source: field(),
  path: field(),
  synthesized: field(),
  digests: field(digestsSchema),
})

// Model detail is the effective-entry projection without `sysPrompt` / `digests`;
// its digest metadata (`entryETag` + ordered `chunks`) is catalog-owned server
// data and is classified explicitly here instead of being recomputed.
const modelDetailSchema = object({
  cwd: field(),
  scope: field(scopeSchema),
  modelName: field(),
  provider: field(),
  model: field(),
  available: field(),
  modelGroup: field(),
  effort: field(),
  source: field(),
  path: field(),
  synthesized: field(),
  entryETag: field(),
  chunks: field(arrayItems(chunkDigestSchema)),
})

const aliasDeclarationSchema = object({
  alias: field(),
  targets: field(arrayItems(VALUE)),
  source: field(),
  path: field(),
})
const aliasDefinitionSchema = object({
  alias: field(),
  targets: field(arrayItems(VALUE)),
  source: field(),
  path: field(),
})

const paramsSchema = field(recordValues(VALUE))
const aliasDiagnosticSchema = object({
  path: field(),
  code: field(),
  message: field(),
  messageKey: field(),
  params: paramsSchema,
})
const healthObservationSchema = object({
  state: field(),
  observedAt: EXCLUDE,
  code: field(),
})

const layerRefSchema = object({ source: field(), path: field() })
const policyManagerRefSchema = object({ id: field(), apiVersion: field() })
const resourceIdentitySchema = object({ kind: field(), key: field(), scope: field() })
const resourceOwnerSchema = union('ownerKind', {
  provider: object({ ownerKind: field(), ref: field(policyManagerRefSchema) }),
  host: object({ ownerKind: field(), state: field() }),
})
const managementDiagnosticSchema = object({
  code: field(),
  resource: field(resourceIdentitySchema),
  groupKey: field(),
  entry: field(),
  entries: field(arrayItems(VALUE)),
  managerId: field(),
  layer: field(),
  path: field(),
  operation: field(),
  unlinkedCause: field(),
  conflictOwner: field(resourceOwnerSchema),
})
const layerRelationSchema = object({
  kind: field(),
  count: field(),
  coveredBy: field(layerRefSchema),
  covered: field(arrayItems(layerRefSchema)),
  takeover: field(layerRefSchema),
})

const aliasPoolEntrySchema = object({
  index: field(),
  name: field(),
  state: field(),
  model: field(modelDefinitionSchema),
  route: field(routeSchema),
  available: field(),
  health: field(),
})

const aliasRowSchema = object({
  key: field(),
  kind: field(),
  space: field(),
  name: field(),
  source: field(),
  path: field(),
  layer: field(layerRelationSchema),
  readOnly: field(),
  hasIssues: field(),
  declaration: field(aliasDeclarationSchema),
  effective: field(aliasDefinitionSchema),
  targets: field(arrayItems(VALUE)),
  pool: field(arrayItems(aliasPoolEntrySchema)),
  target: field(modelDefinitionSchema),
  selectedTarget: field(aliasPoolEntrySchema),
  available: field(),
  health: field(),
  users: field(arrayItems(VALUE)),
  fanIn: field(arrayItems(aliasDefinitionSchema)),
  dangling: field(),
  disabled: field(),
})

const reachAgentSchema = object({ agent: field(), via: field(arrayItems(VALUE)) })
const modelRowSchema = object({
  key: field(),
  kind: field(),
  space: field(),
  name: field(),
  source: field(),
  path: field(),
  layer: field(layerRelationSchema),
  readOnly: field(),
  hasIssues: field(),
  declaration: field(modelDeclarationSchema),
  provider: field(),
  model: field(),
  route: field(routeSchema),
  effectiveRoute: field(routeSchema),
  effective: field(modelDefinitionSchema),
  available: field(),
  declaredAvailable: field(),
  declaredGroup: field(),
  group: field(),
  effectiveDeclaration: field(),
  editable: field(),
  folded: field(),
  effectiveDisabledBy: field(),
  synthesized: field(),
  aliases: field(arrayItems(aliasDefinitionSchema)),
  fanIn: field(arrayItems(aliasDefinitionSchema)),
  reach: field(arrayItems(reachAgentSchema)),
  health: field(),
})

const registryRowSchema = union('kind', { alias: aliasRowSchema, model: modelRowSchema })

const agentIdentitySchema = object({
  providerId: field(),
  origin: field(),
  agentName: field(),
})

const queryEchoSchema = object({
  space: field(),
  kind: field(),
  text: field(),
  onlyIssues: field(),
  sort: field(),
  direction: field(),
})

const spaceCountSchema = object({ models: field(), aliases: field() })
const countsSchema = object({
  total: field(),
  visible: field(),
  spaces: field(recordValues(spaceCountSchema)),
})

const layerDiagnosticSchema = object({ code: field(), messageKey: field(), params: paramsSchema })
const layerAvailabilitySchema = object({
  present: field(),
  models: field(),
  aliases: field(),
  dropped: field(),
  diagnostics: field(arrayItems(layerDiagnosticSchema)),
})
const availabilitySchema = object({
  spaces: field(object({ merged: field(), project: field(), user: field() })),
  layers: field(recordValues(layerAvailabilitySchema)),
})

const groupMemberSchema = object({
  name: field(),
  route: field(routeSchema),
  declaredAvailable: field(),
  declaredSource: field(),
  declaredPath: field(),
  available: field(),
  effectiveSource: field(),
  effectivePath: field(),
  readOnly: field(),
  editable: field(),
  trigger: field(),
  folded: field(),
  effectiveDisabledBy: field(),
  active: field(),
})
const groupTriggerSchema = object({
  name: field(),
  route: field(routeSchema),
  source: field(),
  path: field(),
})
const groupFactsSchema = object({
  name: field(),
  available: field(),
  members: field(arrayItems(groupMemberSchema)),
  activeMembers: field(arrayItems(VALUE)),
  selection: field(object({
    mode: field(),
    configured: field(),
    active: field(arrayItems(VALUE)),
  })),
  management: field(object({
    kind: field(),
    status: field(),
    reference: field(policyManagerRefSchema),
    unlinkedCause: field(),
  })),
  selectionSource: field(object({
    managerId: field(),
    layer: field(),
    source: field(),
    path: field(),
  })),
  triggers: field(arrayItems(groupTriggerSchema)),
  opaque: field(arrayItems(VALUE)),
  diagnostics: field(arrayItems(managementDiagnosticSchema)),
})

const registryViewSchema = object({
  cwd: field(),
  scope: field(scopeSchema),
  query: field(queryEchoSchema),
  rows: field(arrayItems(registryRowSchema)),
  agentIdentities: field(arrayItems(agentIdentitySchema)),
  counts: field(countsSchema),
  availability: field(availabilitySchema),
  groups: field(recordValues(groupFactsSchema)),
  diagnostics: field(arrayItems(managementDiagnosticSchema)),
  healthObservation: field(healthObservationSchema),
})

const stateSchema = object({ cwd: field(), scope: field(scopeSchema) })

const layerCountsSchema = object({ models: field(), aliases: field() })
const lineageLayerSchema = object({
  source: field(),
  path: field(),
  state: field(),
  counts: field(layerCountsSchema),
  diagnostics: field(arrayItems(aliasDiagnosticSchema)),
})

const declarationKeySchema = VALUE
const lineageDeclarationSchema = object({
  key: field(declarationKeySchema),
  source: field(),
  path: field(),
  declaration: field(modelDeclarationSchema),
  effective: field(),
  editable: field(),
  readOnlyReason: field(),
  synthesized: field(),
})

const writeTargetSchema = object({ source: field(), path: field() })
const lineageModelSchema = object({
  name: field(),
  route: field(routeSchema),
  available: field(),
  source: field(),
  path: field(),
  sysPrompt: PROMPT,
  readOnly: field(),
  synthesized: field(),
  writeTarget: field(writeTargetSchema),
  declarations: field(arrayItems(lineageDeclarationSchema)),
  declaredAvailable: field(),
  declaredGroup: field(),
  modelGroup: field(),
  group: field(),
  folded: field(),
  effectiveDisabledBy: field(),
  effort: field(),
  aliases: field(arrayItems(aliasDefinitionSchema)),
  fanIn: field(arrayItems(aliasDefinitionSchema)),
  reach: field(arrayItems(reachAgentSchema)),
})

const promptLineageSchema = object({
  cwd: field(),
  scope: field(scopeSchema),
  layers: field(arrayItems(lineageLayerSchema)),
  models: field(arrayItems(lineageModelSchema)),
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function projectSchema(value: unknown, schema: Schema, context: ManifestContext, path: string): unknown {
  switch (schema.kind) {
    case 'value':
      return value
    case 'array':
      if (!Array.isArray(value)) throw new TypeError(`${path} must be an array`)
      return value.map((item, index) => projectSchema(item, schema.item, context, `${path}[${index}]`))
    case 'record': {
      if (!isRecord(value)) throw new TypeError(`${path} must be an object`)
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(value)) {
        const item = value[key]
        if (item === undefined) continue
        out[key] = projectSchema(item, schema.value, context, `${path}.${key}`)
      }
      return out
    }
    case 'union': {
      if (!isRecord(value)) throw new TypeError(`${path} must be an object`)
      const discriminator = value[schema.discriminator]
      if (typeof discriminator !== 'string') throw new TypeError(`${path}.${schema.discriminator} must be a string`)
      const variant = schema.variants[discriminator]
      if (variant === undefined) throw new TypeError(`${path}.${schema.discriminator} has no classified variant: ${discriminator}`)
      return projectSchema(value, variant, context, path)
    }
    case 'object': {
      if (!isRecord(value)) throw new TypeError(`${path} must be an object`)
      const out: Record<string, unknown> = {}
      for (const key of Object.keys(value)) {
        const raw = value[key]
        if (raw === undefined) continue
        const rule = schema.fields[key]
        if (rule === undefined) throw new ManifestFieldClassificationError(`${path}.${key}`)
        if (rule.kind === 'exclude') continue
        if (rule.kind === 'prompt') {
          out[key] = promptValue(value, raw, context)
          continue
        }
        out[key] = projectSchema(raw, rule.schema, context, `${path}.${key}`)
      }
      return out
    }
  }
}

function promptValue(owner: Record<string, unknown>, value: unknown, context: ManifestContext): unknown {
  if (typeof value !== 'string') return value
  const digests = owner.digests
  if (isRecord(digests) && typeof digests.entryETag === 'string') return digests.entryETag
  return context.promptEntryEtags.get(value) ?? value
}

function collectRegistryViewPromptEntryEtags(view: RegistryView): ReadonlyMap<string, string> {
  const etags = new Map<string, string>()
  const addModel = (candidate: unknown): void => {
    if (!isRecord(candidate)) return
    const sysPrompt = candidate.sysPrompt
    const digests = candidate.digests
    if (typeof sysPrompt !== 'string' || !isRecord(digests) || typeof digests.entryETag !== 'string') return
    etags.set(sysPrompt, digests.entryETag)
  }
  for (const row of view.rows) {
    if (!isRecord(row)) continue
    addModel(row.effective)
    addModel(row.target)
    addModel(row.selectedTarget)
    const pool = row.pool
    if (Array.isArray(pool)) for (const entry of pool) {
      if (isRecord(entry)) addModel(entry.model)
    }
  }
  return etags
}

/** Classified manifest of `/state` (cwd + scope). */
export function manifestOfState(state: ControlStatePayload): unknown {
  return projectSchema(state, stateSchema, EMPTY_CONTEXT, 'state')
}

/** Content manifest token of `/state`. */
export function manifestTokenOfState(state: ControlStatePayload): string {
  return contentTokenOf(manifestOfState(state))
}

/** Classified manifest of one model detail read (digest fields are server-owned data). */
export function manifestOfModelDetail(detail: ModelDetailPayload): unknown {
  return projectSchema(detail, modelDetailSchema, EMPTY_CONTEXT, 'modelDetail')
}

/** Content manifest token of one model detail read. */
export function manifestTokenOfModelDetail(detail: ModelDetailPayload): string {
  return contentTokenOf(manifestOfModelDetail(detail))
}

/** Classified manifest of `/registry-view`; `observedAt` is excluded. */
export function manifestOfRegistryView(view: RegistryView): unknown {
  const context: ManifestContext = { promptEntryEtags: collectRegistryViewPromptEntryEtags(view) }
  return projectSchema(view, registryViewSchema, context, 'registryView')
}

/** Content manifest token of `/registry-view`. */
export function manifestTokenOfRegistryView(view: RegistryView): string {
  return contentTokenOf(manifestOfRegistryView(view))
}

/** Classified manifest of `/prompt-lineage`; prompt payloads use the input generation's entry ETags. */
export function manifestOfPromptLineage(view: PromptLineageView, promptEntryEtags: ReadonlyMap<string, string>): unknown {
  return projectSchema(view, promptLineageSchema, { promptEntryEtags }, 'promptLineage')
}

/** Content manifest token of `/prompt-lineage`. */
export function manifestTokenOfPromptLineage(view: PromptLineageView, promptEntryEtags: ReadonlyMap<string, string>): string {
  return contentTokenOf(manifestOfPromptLineage(view, promptEntryEtags))
}

/** Entry ETag map (`sysPrompt` text → entry ETag) for one effective model snapshot. */
export function promptEntryEtagMap(models: readonly { readonly sysPrompt?: string | undefined; readonly digests?: { readonly entryETag: string } | undefined }[]): ReadonlyMap<string, string> {
  const etags = new Map<string, string>()
  for (const model of models) {
    if (model.sysPrompt === undefined || model.sysPrompt === '') continue
    if (model.digests === undefined) continue
    etags.set(model.sysPrompt, model.digests.entryETag)
  }
  return etags
}
