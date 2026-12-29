/**
 * Shared pure relation core for the server-side registry projections (#178 / #208).
 *
 * One computation over the same-generation agent list, merged alias registry
 * snapshot, layer projection and layer diagnostics: input indexes, alias /
 * fan-in / reach facts and layer availability facts. Model-group / disabled
 * facts and group facts live in the model-group subpackage pure core, which
 * this relation core consumes unidirectionally through its pure read narrow
 * entry; both registry projections read the same helpers. No I/O, no clock,
 * no caching.
 */
import { routeKey } from '../resolve/index.ts'
import { compareCodepoint } from './model-group/read.ts'

import type {
  AliasDeclaration,
  AliasDefinition,
  AliasDiagnostic,
  AliasRegistryLayerRef,
  AliasRegistryLayerSnapshot,
  AliasRegistryLayerSource,
  AliasRegistrySnapshot,
  ModelDeclaration,
  ModelDefinition,
} from '../contract/index.ts'
import type { SnapshotAgent } from './client-contract/read-contract.ts'
import type { GroupFactsBuildInput } from './model-group/read.ts'

/** One agent reached by a model's aliases, with the alias names it uses. */
export interface ReachAgent {
  readonly agent: string
  readonly via: readonly string[]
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

/** Narrow pure group-facts input adapted from one relation context. */
export function groupFactsInputOf(context: RegistryRelationContext): GroupFactsBuildInput {
  return { models: context.snapshot.models, modelRefsByName: context.modelRefsByName }
}

/** Winning declaration for one effective model name (first declaring layer). */
export function winnerModelDeclarationOf(
  context: RegistryRelationContext,
  modelName: string,
): ModelDeclaration | undefined {
  return context.modelRefsByName.get(modelName)?.[0]?.declaration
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
