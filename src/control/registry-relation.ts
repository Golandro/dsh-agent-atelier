/**
 * Shared pure relation core for the server-side registry projections (#178 / #208).
 *
 * One computation over the same-generation agent list, merged alias registry
 * snapshot, layer projection and layer diagnostics: input indexes, model group
 * facts, alias/fan-in/reach facts, layer availability facts. Both the registry
 * relation view and the prompt inheritance projection read these helpers, so
 * neither re-indexes nor re-derives a rule the other already owns. No I/O, no
 * clock, no caching.
 */
import { modelGroupOf } from '../catalog/index.ts'
import { routeKey } from '../resolve/index.ts'

import type {
  AliasDeclaration,
  AliasDefinition,
  AliasDiagnostic,
  AliasRegistryLayerRef,
  AliasRegistryLayerSnapshot,
  AliasRegistryLayerSource,
  AliasRegistrySource,
  AliasRegistrySnapshot,
  AliasRegistrySourceRef,
  GroupSelectionMode,
  GroupSelectionResolution,
  GroupSelectionSource,
  HostResourceState,
  ManagementDiagnostic,
  ModelDeclaration,
  ModelDefinition,
  ModelRoute,
  PolicyManagerRef,
  UnlinkedCause,
} from '../contract/index.ts'
import { isReadOnlyModelEntry } from './write-kernel/index.ts'
import type { SnapshotAgent } from './client-contract/read-contract.ts'

/** How one effective model entry lost availability: its own switch, group fold, or not at all. */
export type ModelEffectiveDisabledBy = 'declaration' | 'group' | null

/** One agent reached by a model's aliases, with the alias names it uses. */
export interface ReachAgent {
  readonly agent: string
  readonly via: readonly string[]
}

/** One member of an effective model group, with request-space writability. */
export interface GroupMemberFacts {
  readonly name: string
  readonly route: ModelRoute
  readonly declaredAvailable?: boolean | undefined
  readonly declaredSource?: AliasRegistrySource | undefined
  readonly declaredPath?: string | undefined
  readonly available: boolean
  readonly effectiveSource: AliasRegistrySource
  readonly effectivePath?: string | undefined
  readonly readOnly: boolean
  readonly editable: boolean
  readonly trigger: boolean
  readonly folded: boolean
  readonly effectiveDisabledBy: ModelEffectiveDisabledBy
  /** Whether this effective member is in the group's active set A. */
  readonly active: boolean
}

/** One effective winner declaration that disables its whole model group. */
export interface GroupTriggerFacts extends AliasRegistrySourceRef {
  readonly name: string
  readonly route: ModelRoute
}

/** Read-face selection facts of one model group, projected from its resolution. */
export interface GroupSelectionFacts {
  /** Effective mode after the owning policy manager's default resolution; absent when corrupt / failed / host or unlinked without a historical record. */
  readonly mode?: GroupSelectionMode | undefined
  /** False means the manager default applied (no explicit record); true means an explicit record exists. */
  readonly configured: boolean
  /** Persistent explicit name list, present only for custom mode and keeping stale names verbatim. */
  readonly active?: readonly string[] | undefined
}

/** Which owner a model-prompt-group-selection resource belongs to. */
export type GroupManagementKind = 'generic' | 'provider' | 'host'

/** Read-time management status; host resources carry their host state directly. */
export type GroupManagementStatus = 'linked' | 'unlinked' | HostResourceState

/** Read-face management ownership of one group selection resource; never a bare manager id string. */
export interface GroupManagementFacts {
  readonly kind: GroupManagementKind
  readonly status: GroupManagementStatus
  /** Opaque provider-designated manager reference; present for provider-owned resources only. */
  readonly reference?: PolicyManagerRef | undefined
  readonly unlinkedCause?: UnlinkedCause | undefined
}

/** Same-generation selection and ownership resolution supplied by the core for one group key. */
export interface GroupReadFacts {
  readonly selection: GroupSelectionResolution
  readonly management: GroupManagementFacts
}

/** Same-generation group reads: per-group facts plus view-level machine diagnostics. */
export interface RegistryGroupReads {
  readonly facts: Readonly<Record<string, GroupReadFacts>>
  readonly diagnostics: readonly ManagementDiagnostic[]
}

/** Complete effective facts for one model group; members never follow a query filter. */
export interface GroupFacts {
  readonly name: string
  readonly available: boolean
  readonly members: readonly GroupMemberFacts[]
  /** Active members A, a subset of the effective members E in the same order. */
  readonly activeMembers: readonly string[]
  readonly selection: GroupSelectionFacts
  readonly management: GroupManagementFacts
  /** Effective selection source pointer (layer / manager); absent means no explicit pointer (default or unresolved). */
  readonly selectionSource?: GroupSelectionSource | undefined
  readonly triggers: readonly GroupTriggerFacts[]
  readonly opaque: readonly string[]
  /** Group-level machine management diagnostics (codes only). */
  readonly diagnostics: readonly ManagementDiagnostic[]
}

/** One declaration row indexed from a layer snapshot. */
export interface DeclaredEntry<T> extends AliasRegistryLayerRef {
  readonly declaration: T
}

/** Same-generation inputs shared by every relation projection. */
export interface RegistryRelationInput {
  readonly agents: readonly SnapshotAgent[]
  readonly aliasSnapshot: AliasRegistrySnapshot
  readonly registryLayers: readonly AliasRegistryLayerSnapshot[]
  readonly aliasDiagnostics: readonly AliasDiagnostic[]
}

/** The indexes and raw inputs every relation derivation consumes. */
export interface RegistryRelationContext {
  readonly agents: readonly SnapshotAgent[]
  readonly snapshot: AliasRegistrySnapshot
  readonly layers: readonly AliasRegistryLayerSnapshot[]
  readonly diagnostics: readonly AliasDiagnostic[]
  readonly modelsByName: ReadonlyMap<string, ModelDefinition>
  readonly aliasesByName: ReadonlyMap<string, AliasDefinition>
  readonly layerBySource: ReadonlyMap<AliasRegistryLayerSource, AliasRegistryLayerSnapshot>
  readonly modelRefsByName: ReadonlyMap<string, readonly DeclaredEntry<ModelDeclaration>[]>
  readonly aliasRefsByName: ReadonlyMap<string, readonly DeclaredEntry<AliasDeclaration>[]>
  readonly aliasesByModelName: ReadonlyMap<string, readonly AliasDefinition[]>
  readonly routeAliases: ReadonlyMap<string, readonly AliasDefinition[]>
  readonly agentsByAlias: ReadonlyMap<string, readonly string[]>
}

/** Effective-availability facts shared by the model row and the prompt projection. */
export interface ModelGroupState {
  /** Winner declaration's raw `available`; absent for built-in / synthesized entries. */
  readonly declaredAvailable?: boolean | undefined
  /** Winner declaration's raw `modelGroup`; absent when undeclared, never falling back to `modelName`. */
  readonly declaredGroup?: string | undefined
  /** Effective group key (`modelGroup ?? modelName`). */
  readonly group: string
  readonly folded: boolean
  readonly effectiveDisabledBy: ModelEffectiveDisabledBy
}

/** One layer's raw availability facts, diagnostics included. */
export interface RegistryLayerFacts {
  readonly layer?: AliasRegistryLayerSnapshot | undefined
  readonly present: boolean
  readonly models: number
  readonly aliases: number
  readonly dropped: boolean
  readonly diagnostics: readonly AliasDiagnostic[]
}

/** Build every relation index once from one same-generation input. */
export function createRegistryRelationContext(input: RegistryRelationInput): RegistryRelationContext {
  const modelsByName = new Map<string, ModelDefinition>()
  for (const entry of input.aliasSnapshot.models) modelsByName.set(entry.modelName, entry)
  const aliasesByName = new Map<string, AliasDefinition>()
  for (const entry of input.aliasSnapshot.aliases) aliasesByName.set(entry.alias, entry)
  const layerBySource = new Map<AliasRegistryLayerSource, AliasRegistryLayerSnapshot>()
  for (const layer of input.registryLayers) layerBySource.set(layer.source, layer)
  const modelRefsByName = indexDeclarations(input.registryLayers, (layer) => layer.models, (entry) => entry.modelName)
  const aliasRefsByName = indexDeclarations(input.registryLayers, (layer) => layer.aliases, (entry) => entry.alias)
  const aliasesByModelName = new Map<string, AliasDefinition[]>()
  for (const alias of input.aliasSnapshot.aliases) {
    const seen = new Set<string>()
    for (const target of alias.targets) {
      if (seen.has(target)) continue
      seen.add(target)
      const bucket = aliasesByModelName.get(target)
      if (bucket === undefined) aliasesByModelName.set(target, [alias])
      else bucket.push(alias)
    }
  }
  const routeAliases = new Map<string, AliasDefinition[]>()
  for (const alias of input.aliasSnapshot.aliases) {
    if (alias.source === 'built-in') continue
    const seenRoutes = new Set<string>()
    for (const target of alias.targets) {
      const model = modelsByName.get(target)
      if (model === undefined) continue
      const key = routeKey({ provider: model.provider, model: model.model })
      if (seenRoutes.has(key)) continue
      seenRoutes.add(key)
      const bucket = routeAliases.get(key)
      if (bucket === undefined) routeAliases.set(key, [alias])
      else bucket.push(alias)
    }
  }
  const agentsByAlias = new Map<string, string[]>()
  for (const agent of input.agents) {
    const seen = new Set<string>()
    for (const alias of agent.modelOrder ?? []) {
      if (seen.has(alias)) continue
      seen.add(alias)
      const bucket = agentsByAlias.get(alias)
      if (bucket === undefined) agentsByAlias.set(alias, [agent.agentName])
      else bucket.push(agent.agentName)
    }
  }
  return {
    agents: input.agents,
    snapshot: input.aliasSnapshot,
    layers: input.registryLayers,
    diagnostics: input.aliasDiagnostics,
    modelsByName,
    aliasesByName,
    layerBySource,
    modelRefsByName,
    aliasRefsByName,
    aliasesByModelName,
    routeAliases,
    agentsByAlias,
  }
}

function indexDeclarations<T>(
  layers: readonly AliasRegistryLayerSnapshot[],
  select: (layer: AliasRegistryLayerSnapshot) => readonly T[],
  nameOf: (entry: T) => string,
): ReadonlyMap<string, readonly DeclaredEntry<T>[]> {
  const index = new Map<string, DeclaredEntry<T>[]>()
  for (const layer of layers) {
    for (const declaration of select(layer)) {
      const entry: DeclaredEntry<T> = { source: layer.source, path: layer.path, declaration }
      const bucket = index.get(nameOf(declaration))
      if (bucket === undefined) index.set(nameOf(declaration), [entry])
      else bucket.push(entry)
    }
  }
  return index
}

/** Attribute a disabled effective entry to the winning declaration or the group fold. */
export function effectiveDisabledByOf(
  available: boolean,
  winnerDeclaredAvailable: boolean | undefined,
): ModelEffectiveDisabledBy {
  if (available) return null
  return winnerDeclaredAvailable === false ? 'declaration' : 'group'
}

/** Raw declaration `modelGroup`; absent when undeclared (no `modelName` fallback). */
export function declaredGroupOf(declaration: ModelDeclaration | undefined): string | undefined {
  return declaration?.modelGroup
}

/**
 * Build the shared model-group / disabled facts. `declared` supplies the raw
 * declaration fields (the effective winner for the merged face, the row's own
 * declaration for a layer row); disabled attribution always compares the
 * effective winner declaration with the effective availability.
 */
function modelGroupFactsFrom(
  model: ModelDefinition,
  declared: ModelDeclaration | undefined,
  winner: ModelDeclaration | undefined,
): ModelGroupState {
  const declaredAvailable = declared?.available
  const declaredGroup = declaredGroupOf(declared)
  const effectiveDisabledBy = effectiveDisabledByOf(model.available, winner?.available)
  return {
    ...(declaredAvailable === undefined ? {} : { declaredAvailable }),
    ...(declaredGroup === undefined ? {} : { declaredGroup }),
    group: modelGroupOf(model),
    folded: effectiveDisabledBy === 'group',
    effectiveDisabledBy,
  }
}

/**
 * Effective availability / group facts for one merged model entry, optionally
 * replacing the declaration face with a layer row's own declaration. Model
 * rows, group member facts and prompt lineage all read this one computation.
 */
export function modelGroupStateOf(
  context: RegistryRelationContext,
  model: ModelDefinition,
  declared?: ModelDeclaration,
): ModelGroupState {
  const winner = context.modelRefsByName.get(model.modelName)?.[0]
  return modelGroupFactsFrom(model, declared ?? winner?.declaration, winner?.declaration)
}

/** Agents whose `modelOrder` reaches any of the given aliases. */
function reachFor(context: RegistryRelationContext, aliases: readonly AliasDefinition[]): readonly ReachAgent[] {
  const names = new Set<string>()
  for (const alias of aliases) names.add(alias.alias)
  if (names.size === 0) return []
  const reach: ReachAgent[] = []
  for (const agent of context.agents) {
    const order = agent.modelOrder ?? []
    const via = [...names].filter((name) => order.includes(name)).sort(compareCodepoint)
    if (via.length > 0) reach.push({ agent: agent.agentName, via })
  }
  return reach
}

/** Right-hand relations of one effective model entry: aliases, route fan-in and reach. */
export interface ModelRelationFacts {
  readonly aliases: readonly AliasDefinition[]
  readonly fanIn: readonly AliasDefinition[]
  readonly reach: readonly ReachAgent[]
}

/** The one alias / fan-in / reach derivation shared by both registry projections. */
export function modelRelationOf(context: RegistryRelationContext, model: ModelDefinition): ModelRelationFacts {
  const aliases = context.aliasesByModelName.get(model.modelName) ?? []
  const fanIn = context.routeAliases.get(routeKey({ provider: model.provider, model: model.model })) ?? []
  return { aliases, fanIn, reach: reachFor(context, [...aliases, ...fanIn]) }
}

/** Complete model-group facts; a query filter never narrows this map. */
export function buildGroups(
  context: RegistryRelationContext,
  spaceSource: AliasRegistryLayerSource | undefined,
  reads?: RegistryGroupReads | undefined,
): Readonly<Record<string, GroupFacts>> {
  const byGroup = new Map<string, ModelDefinition[]>()
  for (const model of context.snapshot.models) {
    const key = modelGroupOf(model)
    const bucket = byGroup.get(key)
    if (bucket === undefined) byGroup.set(key, [model])
    else bucket.push(model)
  }
  const groups: Record<string, GroupFacts> = {}
  for (const name of [...byGroup.keys()].sort(compareCodepoint)) {
    const models = byGroup.get(name) ?? []
    const baseMembers = models.map((model) => groupMemberOf(context, model, spaceSource))
      .sort((left, right) => compareCodepoint(left.name, right.name))
    const resolved = reads?.facts[name]?.selection
    const activeSet = new Set(resolved === undefined ? baseMembers.map((member) => member.name) : resolved.activeMembers)
    const members: GroupMemberFacts[] = baseMembers.map((member) => ({
      ...member,
      active: activeSet.has(member.name),
    }))
    const activeMembers = members.filter((member) => member.active).map((member) => member.name)
    const selection: GroupSelectionFacts = resolved === undefined
      ? { mode: 'all', configured: false }
      : {
          ...(resolved.mode === undefined ? {} : { mode: resolved.mode }),
          configured: resolved.configured,
          ...(resolved.mode === 'custom' ? { active: [...resolved.active] } : {}),
        }
    const selectionSource = resolved?.source
      ?? (resolved?.status === 'resolved' && resolved.managerId !== undefined
        ? { managerId: resolved.managerId }
        : undefined)
    const triggers: GroupTriggerFacts[] = []
    for (const member of members) {
      if (!member.trigger) continue
      triggers.push({
        name: member.name,
        source: member.declaredSource ?? member.effectiveSource,
        ...(member.declaredPath === undefined ? {} : { path: member.declaredPath }),
        route: member.route,
      })
    }
    groups[name] = {
      name,
      available: members.every((member) => member.available),
      members,
      activeMembers,
      selection,
      management: reads?.facts[name]?.management ?? { kind: 'generic', status: 'linked' },
      ...(selectionSource === undefined ? {} : { selectionSource }),
      triggers,
      opaque: members.filter((member) => member.declaredAvailable === undefined).map((member) => member.name),
      diagnostics: resolved?.diagnostics ?? [],
    }
  }
  return groups
}

function groupMemberOf(
  context: RegistryRelationContext,
  model: ModelDefinition,
  spaceSource: AliasRegistryLayerSource | undefined,
): Omit<GroupMemberFacts, 'active'> {
  const winner = context.modelRefsByName.get(model.modelName)?.[0]
  const { declaredAvailable, folded, effectiveDisabledBy } = modelGroupStateOf(context, model)
  const readOnly = isReadOnlyModelEntry(model)
  return {
    name: model.modelName,
    route: { provider: model.provider, model: model.model },
    ...(declaredAvailable === undefined ? {} : { declaredAvailable }),
    ...(winner === undefined ? {} : { declaredSource: winner.source, declaredPath: winner.path }),
    available: model.available,
    effectiveSource: model.source,
    ...(model.path === undefined ? {} : { effectivePath: model.path }),
    readOnly,
    editable: !readOnly && (spaceSource === undefined || model.source === spaceSource),
    trigger: declaredAvailable === false,
    folded,
    effectiveDisabledBy,
  }
}

/** Availability, counts and dropped-layer diagnostics for one file layer. */
export function layerFactsOf(context: RegistryRelationContext, source: AliasRegistryLayerSource): RegistryLayerFacts {
  const layer = context.layerBySource.get(source)
  const diagnostics = layer === undefined
    ? []
    : context.diagnostics.filter((diagnostic) => diagnostic.path === layer.path)
  return {
    ...(layer === undefined ? {} : { layer }),
    present: layer !== undefined,
    models: layer?.models.length ?? 0,
    aliases: layer?.aliases.length ?? 0,
    dropped: diagnostics.length > 0,
    diagnostics,
  }
}

/** zh-CN name order shared by the control projections. */
export function compareName(left: string, right: string): number {
  return left.localeCompare(right, 'zh-CN')
}

/** Stable codepoint order for group keys, trigger order and `via` lists. */
function compareCodepoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
