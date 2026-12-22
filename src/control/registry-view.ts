/**
 * Server-side registry relation projection (#194): one pure computation over the
 * same-generation agent list, merged alias registry snapshot, layer projection
 * and layer diagnostics. It derives every row, relation, group fact, count,
 * availability fact and query result once; catalog owns merging and folding,
 * resolve owns the health thresholds. No I/O, no clock, no caching.
 */
import { modelGroupOf } from '../catalog/index.ts'
import { routeKey, withAvailability } from '../resolve/index.ts'
import { ALIAS_REGISTRY_SOURCE_ORDER } from '../contract/index.ts'

import type {
  AgentDefinition,
  AliasDeclaration,
  AliasDefinition,
  AliasDiagnostic,
  AliasRegistryLayerRef,
  AliasRegistryLayerSnapshot,
  AliasRegistryLayerSource,
  AliasRegistrySnapshot,
  AliasRegistrySource,
  AliasRegistrySourceRef,
  ModelDeclaration,
  ModelDefinition,
  ModelRoute,
  RouteHealth,
} from '../contract/index.ts'
import type { ResolvedObservation } from './health-observation.ts'
import type { HealthObservation } from './health-observation.ts'
import { isReadOnlyModelEntry } from './model-entry.ts'
import type { ControlScope } from './types.ts'

/** UI-facing registry spaces: merged effective face, workspace layer, global layer. */
export type RegistrySpace = 'merged' | 'project' | 'user'

/** The two registry entry categories. */
export type RegistryKind = 'alias' | 'model'

/** One raw layer declaration's stable identity. */
export interface LayerRef extends AliasRegistrySourceRef {}

/** How one row relates to other declarations of the same name across layers. */
export type LayerRelationKind = 'none' | 'shadows' | 'covers' | 'covered'

/** Machine facts of the row's layer relation; display words live in the client. */
export interface LayerRelation {
  readonly kind: LayerRelationKind
  readonly count: number
  readonly coveredBy?: LayerRef | undefined
  readonly covered?: readonly LayerRef[] | undefined
  readonly takeover?: LayerRef | undefined
}

/** One effective alias-pool target's configuration state. */
export type AliasPoolState = 'selected' | 'not-reached' | 'unknown-model' | 'disabled'

/** One effective pool target, in declaration order. */
export interface AliasPoolEntry {
  readonly index: number
  readonly name: string
  readonly state: AliasPoolState
  readonly model?: ModelDefinition | undefined
  /** Structured route identity; never a joined `provider/model` string. */
  readonly route?: ModelRoute | undefined
  readonly available?: boolean | undefined
  /** Final per-entry health; present only while the observation surface is ready. */
  readonly health?: RouteHealth | undefined
}

/** One agent reached by a model's aliases, with the alias names it uses. */
export interface ReachAgent {
  readonly agent: string
  readonly via: readonly string[]
}

/** Stable identity and layer facts shared by both row kinds. */
export interface RegistryRowBase extends AliasRegistrySourceRef {
  /** Stable key: `kind:space:name`, so changing space cannot collide. */
  readonly key: string
  readonly kind: RegistryKind
  readonly space: RegistrySpace
  readonly name: string
  readonly layer: LayerRelation
  readonly readOnly: boolean
  readonly hasIssues: boolean
}

/** One alias row; `declaration` is the row's face and the pool uses the effective face. */
export interface AliasRow extends RegistryRowBase {
  readonly kind: 'alias'
  readonly declaration: AliasDeclaration
  readonly effective: AliasDefinition
  /** Effective pool targets, in declaration priority order (raw targets live in `declaration`). */
  readonly targets: readonly string[]
  readonly pool: readonly AliasPoolEntry[]
  readonly target?: ModelDefinition | undefined
  readonly selectedTarget?: AliasPoolEntry | undefined
  readonly available?: boolean | undefined
  readonly health?: RouteHealth | undefined
  readonly users: readonly string[]
  readonly fanIn: readonly AliasDefinition[]
  readonly dangling: boolean
  readonly disabled: boolean
}

/** One model row; declaration face and effective face stay explicitly separate. */
export interface ModelRow extends RegistryRowBase, ModelRoute {
  readonly kind: 'model'
  readonly declaration: ModelDeclaration
  /** The declaration face's structured route. */
  readonly route: ModelRoute
  /** The merged effective entry's structured route. */
  readonly effectiveRoute: ModelRoute
  readonly effective: ModelDefinition
  readonly available: boolean
  /** Raw declaration availability; absent for built-in / synthesized entries. */
  readonly declaredAvailable?: boolean | undefined
  /** Raw declaration group key; absent for built-in / synthesized entries. */
  readonly declaredGroup?: string | undefined
  /** Effective group key (`modelGroup ?? modelName`). */
  readonly group: string
  readonly effectiveDeclaration: boolean
  readonly editable: boolean
  readonly folded: boolean
  readonly effectiveDisabledBy: 'declaration' | 'group' | null
  readonly synthesized: boolean
  readonly aliases: readonly AliasDefinition[]
  readonly fanIn: readonly AliasDefinition[]
  readonly reach: readonly ReachAgent[]
  readonly health?: RouteHealth | undefined
}

/** One projected list row. */
export type RegistryRow = AliasRow | ModelRow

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
  readonly effectiveDisabledBy: 'declaration' | 'group' | null
}

/** One effective winner declaration that disables its whole model group. */
export interface GroupTriggerFacts extends AliasRegistrySourceRef {
  readonly name: string
  readonly route: ModelRoute
}

/** Complete effective facts for one model group; members never follow a query filter. */
export interface GroupFacts {
  readonly name: string
  readonly available: boolean
  readonly members: readonly GroupMemberFacts[]
  readonly triggers: readonly GroupTriggerFacts[]
  readonly opaque: readonly string[]
}

/** One layer's availability and dropped-layer diagnostic keys. */
export interface RegistryLayerDiagnostic {
  readonly code: AliasDiagnostic['code']
  readonly messageKey?: AliasDiagnostic['messageKey'] | undefined
  readonly params?: AliasDiagnostic['params'] | undefined
}

/** Availability facts of one registry layer. */
export interface RegistryLayerAvailability {
  readonly present: boolean
  readonly models: number
  readonly aliases: number
  readonly dropped: boolean
  readonly diagnostics: readonly RegistryLayerDiagnostic[]
}

/** Request-space and layer availability; `project` is false without a project root. */
export interface RegistrySpaceAvailability {
  readonly merged: boolean
  readonly project: boolean
  readonly user: boolean
}

/** Response-level availability facts. */
export interface RegistryAvailability {
  readonly spaces: RegistrySpaceAvailability
  readonly layers: Readonly<Record<AliasRegistryLayerSource, RegistryLayerAvailability>>
}

/** One space's total model / alias row counts, before any query filter. */
export interface RegistrySpaceCount {
  readonly models: number
  readonly aliases: number
}

/** Requested-kind counts: pre-filter total, visible rows, and all space totals. */
export interface RegistryViewCounts {
  readonly total: number
  readonly visible: number
  readonly spaces: Readonly<Record<RegistrySpace, RegistrySpaceCount>>
}

/** Sort axis of a relation projection query. */
export type RegistryViewSort = 'name' | 'refs' | 'layer'

/** Sort direction of a relation projection query. */
export type RegistryViewDirection = 'asc' | 'desc'

/** Request query of one relation projection read. */
export interface RegistryViewQuery {
  readonly space: RegistrySpace
  readonly kind: RegistryKind
  readonly text?: string | undefined
  readonly onlyIssues?: boolean | undefined
  readonly sort?: RegistryViewSort | undefined
  readonly direction?: RegistryViewDirection | undefined
}

/** Normalized effective query echoed in the response, defaults included. */
export interface RegistryViewQueryEcho {
  readonly space: RegistrySpace
  readonly kind: RegistryKind
  readonly text: string
  readonly onlyIssues: boolean
  readonly sort: RegistryViewSort
  readonly direction: RegistryViewDirection
}

/** One complete relation projection read. */
export interface RegistryView {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly query: RegistryViewQueryEcho
  readonly rows: readonly RegistryRow[]
  readonly counts: RegistryViewCounts
  readonly availability: RegistryAvailability
  readonly groups?: Readonly<Record<string, GroupFacts>> | undefined
  readonly healthObservation: HealthObservation
}

/** Everything the pure projection consumes; already read from one generation. */
export interface RegistryViewInput {
  readonly agents: readonly AgentDefinition[]
  readonly aliasSnapshot: AliasRegistrySnapshot
  readonly registryLayers: readonly AliasRegistryLayerSnapshot[]
  readonly aliasDiagnostics: readonly AliasDiagnostic[]
  readonly scope: ControlScope
  readonly cwd: string | null
}

interface DeclaredEntry<T> extends AliasRegistryLayerRef {
  readonly declaration: T
}

interface ProjectionContext {
  readonly agents: readonly AgentDefinition[]
  readonly snapshot: AliasRegistrySnapshot
  readonly layers: readonly AliasRegistryLayerSnapshot[]
  readonly diagnostics: readonly AliasDiagnostic[]
  readonly space: RegistrySpace
  readonly scope: ControlScope
  readonly healthByName: ReadonlyMap<string, RouteHealth> | undefined
  readonly modelsByName: ReadonlyMap<string, ModelDefinition>
  readonly aliasesByName: ReadonlyMap<string, AliasDefinition>
  readonly layerBySource: ReadonlyMap<AliasRegistryLayerSource, AliasRegistryLayerSnapshot>
  readonly modelRefsByName: ReadonlyMap<string, readonly DeclaredEntry<ModelDeclaration>[]>
  readonly aliasRefsByName: ReadonlyMap<string, readonly DeclaredEntry<AliasDeclaration>[]>
  readonly aliasesByModelName: ReadonlyMap<string, readonly AliasDefinition[]>
  readonly routeAliases: ReadonlyMap<string, readonly AliasDefinition[]>
  readonly agentsByAlias: ReadonlyMap<string, readonly string[]>
}

/** Pure projection entry: same inputs + same query + same observation = same answer. */
export function projectRegistryView(
  input: RegistryViewInput,
  query: RegistryViewQuery,
  observation: ResolvedObservation,
): RegistryView {
  const echo: RegistryViewQueryEcho = {
    space: query.space,
    kind: query.kind,
    text: query.text?.trim() ?? '',
    onlyIssues: query.onlyIssues === true,
    sort: query.sort ?? 'name',
    direction: query.direction ?? 'asc',
  }
  const healthByName = observation.healthObservation.state === 'ready'
    && observation.observations !== undefined
    && observation.observedAt !== undefined
    ? new Map(withAvailability({ models: input.aliasSnapshot.models }, observation.observations, observation.observedAt)
      .map((entry) => [entry.modelName, entry.health] as const))
    : undefined
  const context = createContext(input, query.space, healthByName)
  const allRows = echo.kind === 'alias' ? buildAliasRows(context) : buildModelRows(context)
  const rows = evaluateQuery(allRows, echo)
  const groups = echo.kind === 'model' ? buildGroups(context) : undefined
  const view: RegistryView = {
    cwd: input.cwd,
    scope: input.scope,
    query: echo,
    rows,
    counts: {
      total: allRows.length,
      visible: rows.length,
      spaces: spaceCounts(context),
    },
    availability: availabilityOf(context),
    ...(groups === undefined ? {} : { groups }),
    healthObservation: observation.healthObservation,
  }
  return view
}

function createContext(
  input: RegistryViewInput,
  space: RegistrySpace,
  healthByName: ReadonlyMap<string, RouteHealth> | undefined,
): ProjectionContext {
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
    space,
    scope: input.scope,
    healthByName,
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

function buildAliasRows(context: ProjectionContext): readonly AliasRow[] {
  const rows: AliasRow[] = []
  if (context.space === 'merged') {
    for (const effective of context.snapshot.aliases) {
      rows.push(buildAliasRow(
        context,
        effective,
        effective,
        'merged',
        effective.source,
        effective.path,
        context.aliasRefsByName.get(effective.alias) ?? [],
      ))
    }
    return rows
  }
  const layer = layerFor(context, context.space)
  if (layer === undefined) return []
  for (const declaration of layer.aliases) {
    const effective = context.aliasesByName.get(declaration.alias)
    if (effective === undefined) continue
    rows.push(buildAliasRow(
      context,
      declaration,
      effective,
      context.space,
      layer.source,
      layer.path,
      context.aliasRefsByName.get(declaration.alias) ?? [],
    ))
  }
  return rows
}

function buildAliasRow(
  context: ProjectionContext,
  declaration: AliasDeclaration,
  effective: AliasDefinition,
  space: RegistrySpace,
  source: AliasRegistrySource,
  path: string | undefined,
  refs: readonly DeclaredEntry<AliasDeclaration>[],
): AliasRow {
  const name = effective.alias
  const targets = effective.targets
  const pool = evaluatePool(context, targets)
  const selectedTarget = pool.find((entry) => entry.state === 'selected')
  const target = selectedTarget?.model
  const association = selectedTarget?.route ?? pool.find((entry) => entry.route !== undefined)?.route
  const fanIn = effective.source === 'built-in' || association === undefined
    ? []
    : (context.routeAliases.get(routeKey(association)) ?? []).filter((alias) => alias.alias !== effective.alias)
  const dangling = pool.length === 0 || pool.some((entry) => entry.state === 'unknown-model')
  const disabled = target === undefined && pool.some((entry) => entry.state === 'disabled')
  const layer = space === 'merged'
    ? mergedRelation(refs, effective.source)
    : layerRelation(refs, source)
  const health = selectedTarget?.health
  return {
    key: rowKey('alias', space, name),
    kind: 'alias',
    space,
    name,
    source,
    ...(path === undefined ? {} : { path }),
    layer,
    readOnly: effective.source === 'built-in',
    hasIssues: dangling || pool.some((entry) => entry.state === 'disabled'),
    declaration,
    effective,
    targets,
    pool,
    ...(target === undefined ? {} : { target }),
    ...(selectedTarget === undefined ? {} : { selectedTarget }),
    ...(target === undefined ? {} : { available: target.available }),
    ...(health === undefined ? {} : { health }),
    users: context.agentsByAlias.get(name) ?? [],
    fanIn,
    dangling,
    disabled,
  }
}

function buildModelRows(context: ProjectionContext): readonly ModelRow[] {
  const rows: ModelRow[] = []
  if (context.space === 'merged') {
    for (const effective of context.snapshot.models) {
      rows.push(buildModelRow(
        context,
        effective,
        effective,
        'merged',
        effective.source,
        effective.path,
        context.modelRefsByName.get(effective.modelName) ?? [],
      ))
    }
    return rows
  }
  const layer = layerFor(context, context.space)
  if (layer === undefined) return []
  for (const declaration of layer.models) {
    const effective = context.modelsByName.get(declaration.modelName)
    if (effective === undefined) continue
    rows.push(buildModelRow(
      context,
      declaration,
      effective,
      context.space,
      layer.source,
      layer.path,
      context.modelRefsByName.get(declaration.modelName) ?? [],
    ))
  }
  return rows
}

function buildModelRow(
  context: ProjectionContext,
  declaration: ModelDeclaration,
  effective: ModelDefinition,
  space: RegistrySpace,
  source: AliasRegistrySource,
  path: string | undefined,
  refs: readonly DeclaredEntry<ModelDeclaration>[],
): ModelRow {
  const name = effective.modelName
  const winner = refs[0]
  const winnerDeclaredAvailable = winner?.declaration.available
  const declaredAvailable = space === 'merged' ? winnerDeclaredAvailable : declaration.available
  const declaredGroup = space === 'merged'
    ? (winner === undefined ? undefined : modelGroupOf(winner.declaration))
    : modelGroupOf(declaration)
  const readOnly = isReadOnlyModelEntry(effective)
  const effectiveDeclaration = space === 'merged' || source === effective.source
  const effectiveDisabledBy = effectiveDisabledByOf(effective.available, winnerDeclaredAvailable)
  const route: ModelRoute = { provider: declaration.provider, model: declaration.model }
  const effectiveRoute: ModelRoute = { provider: effective.provider, model: effective.model }
  const aliases = context.aliasesByModelName.get(name) ?? []
  const fanIn = context.routeAliases.get(routeKey(effectiveRoute)) ?? []
  const health = context.healthByName?.get(effective.modelName)
  const layer = space === 'merged'
    ? mergedRelation(refs, effective.source)
    : layerRelation(refs, source)
  return {
    key: rowKey('model', space, name),
    kind: 'model',
    space,
    name,
    source,
    ...(path === undefined ? {} : { path }),
    layer,
    readOnly,
    hasIssues: declaredAvailable === false || !effective.available,
    declaration,
    provider: declaration.provider,
    model: declaration.model,
    route,
    effectiveRoute,
    effective,
    available: effective.available,
    ...(declaredAvailable === undefined ? {} : { declaredAvailable }),
    ...(declaredGroup === undefined ? {} : { declaredGroup }),
    group: modelGroupOf(effective),
    effectiveDeclaration,
    editable: !readOnly && effectiveDeclaration,
    folded: effectiveDisabledBy === 'group',
    effectiveDisabledBy,
    synthesized: effective.synthesized === true,
    aliases,
    fanIn,
    reach: reachFor(context, [...aliases, ...fanIn]),
    ...(health === undefined ? {} : { health }),
  }
}

function buildGroups(context: ProjectionContext): Readonly<Record<string, GroupFacts>> {
  const byGroup = new Map<string, ModelDefinition[]>()
  for (const model of context.snapshot.models) {
    const key = modelGroupOf(model)
    const bucket = byGroup.get(key)
    if (bucket === undefined) byGroup.set(key, [model])
    else bucket.push(model)
  }
  const spaceSource = layerSourceOf(context.space)
  const groups: Record<string, GroupFacts> = {}
  for (const name of [...byGroup.keys()].sort(compareCodepoint)) {
    const models = byGroup.get(name) ?? []
    const members = models.map((model) => groupMemberOf(context, model, spaceSource))
      .sort((left, right) => compareCodepoint(left.name, right.name))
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
      triggers,
      opaque: members.filter((member) => member.declaredAvailable === undefined).map((member) => member.name),
    }
  }
  return groups
}

function groupMemberOf(
  context: ProjectionContext,
  model: ModelDefinition,
  spaceSource: AliasRegistryLayerSource | undefined,
): GroupMemberFacts {
  const winner = context.modelRefsByName.get(model.modelName)?.[0]
  const declaredAvailable = winner?.declaration.available
  const readOnly = isReadOnlyModelEntry(model)
  const effectiveDisabledBy = effectiveDisabledByOf(model.available, declaredAvailable)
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
    folded: effectiveDisabledBy === 'group',
    effectiveDisabledBy,
  }
}

function effectiveDisabledByOf(
  available: boolean,
  winnerDeclaredAvailable: boolean | undefined,
): 'declaration' | 'group' | null {
  if (available) return null
  return winnerDeclaredAvailable === false ? 'declaration' : 'group'
}

function evaluatePool(context: ProjectionContext, targets: readonly string[]): readonly AliasPoolEntry[] {
  let selected = false
  const pool: AliasPoolEntry[] = []
  targets.forEach((name, index) => {
    const model = context.modelsByName.get(name)
    if (model === undefined) {
      pool.push({ index, name, state: 'unknown-model' })
      return
    }
    const route: ModelRoute = { provider: model.provider, model: model.model }
    const health = context.healthByName?.get(model.modelName)
    let state: AliasPoolState
    if (!model.available) state = 'disabled'
    else if (!selected) {
      state = 'selected'
      selected = true
    } else {
      state = 'not-reached'
    }
    pool.push({
      index,
      name,
      state,
      model,
      route,
      available: model.available,
      ...(health === undefined ? {} : { health }),
    })
  })
  return pool
}

function reachFor(context: ProjectionContext, aliases: readonly AliasDefinition[]): readonly ReachAgent[] {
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

function layerFor(context: ProjectionContext, space: Exclude<RegistrySpace, 'merged'>): AliasRegistryLayerSnapshot | undefined {
  const source = layerSourceOf(space)
  return source === undefined ? undefined : context.layerBySource.get(source)
}

function layerSourceOf(space: RegistrySpace): AliasRegistryLayerSource | undefined {
  if (space === 'project') return 'project-dsh'
  if (space === 'user') return 'user-dsh'
  return undefined
}

function rowKey(kind: RegistryKind, space: RegistrySpace, name: string): string {
  return `${kind}:${space}:${name}`
}

function layerRefOf(ref: AliasRegistryLayerRef): LayerRef {
  return { source: ref.source, path: ref.path }
}

function noLayer(): LayerRelation {
  return { kind: 'none', count: 0 }
}

function relation(
  kind: LayerRelationKind,
  count: number,
  extra: {
    readonly coveredBy?: LayerRef | undefined
    readonly covered?: readonly LayerRef[] | undefined
    readonly takeover?: LayerRef | undefined
  } = {},
): LayerRelation {
  return {
    kind,
    count,
    ...(extra.coveredBy === undefined ? {} : { coveredBy: extra.coveredBy }),
    ...(extra.covered === undefined ? {} : { covered: extra.covered }),
    ...(extra.takeover === undefined ? {} : { takeover: extra.takeover }),
  }
}

function mergedRelation(refs: readonly AliasRegistryLayerRef[], winnerSource: AliasRegistrySource): LayerRelation {
  if (winnerSource === 'built-in') return noLayer()
  const winnerIndex = refs.findIndex((ref) => ref.source === winnerSource)
  if (winnerIndex < 0) return noLayer()
  const lower = refs.slice(winnerIndex + 1)
  const takeover = lower[0]
  if (takeover === undefined) return noLayer()
  return relation('shadows', lower.length, { takeover: layerRefOf(takeover) })
}

function layerRelation(refs: readonly AliasRegistryLayerRef[], source: AliasRegistrySource): LayerRelation {
  const index = refs.findIndex((ref) => ref.source === source)
  if (index < 0) return noLayer()
  if (source === 'project-dsh') {
    const lower = refs.slice(index + 1)
    const takeover = lower[0]
    if (takeover === undefined) return noLayer()
    return relation('covers', lower.length, {
      covered: lower.map(layerRefOf),
      takeover: layerRefOf(takeover),
    })
  }
  const higher = refs.slice(0, index)
  const winner = higher[0]
  if (winner === undefined) return noLayer()
  return relation('covered', higher.length, { coveredBy: layerRefOf(winner) })
}

function availabilityOf(context: ProjectionContext): RegistryAvailability {
  return {
    spaces: {
      merged: true,
      project: context.scope.projectRoot !== null,
      user: true,
    },
    layers: {
      'project-dsh': layerAvailabilityOf(context, 'project-dsh'),
      'user-dsh': layerAvailabilityOf(context, 'user-dsh'),
    },
  }
}

function layerAvailabilityOf(context: ProjectionContext, source: AliasRegistryLayerSource): RegistryLayerAvailability {
  const layer = context.layerBySource.get(source)
  const diagnostics = layer === undefined
    ? []
    : context.diagnostics.filter((diagnostic) => diagnostic.path === layer.path).map(diagnosticFact)
  return {
    present: layer !== undefined,
    models: layer?.models.length ?? 0,
    aliases: layer?.aliases.length ?? 0,
    dropped: diagnostics.length > 0,
    diagnostics,
  }
}

function diagnosticFact(diagnostic: AliasDiagnostic): RegistryLayerDiagnostic {
  return {
    code: diagnostic.code,
    ...(diagnostic.messageKey === undefined ? {} : { messageKey: diagnostic.messageKey }),
    ...(diagnostic.params === undefined ? {} : { params: diagnostic.params }),
  }
}

function spaceCounts(context: ProjectionContext): Readonly<Record<RegistrySpace, RegistrySpaceCount>> {
  const projectLayer = context.layerBySource.get('project-dsh')
  const userLayer = context.layerBySource.get('user-dsh')
  return {
    merged: { models: context.snapshot.models.length, aliases: context.snapshot.aliases.length },
    project: { models: projectLayer?.models.length ?? 0, aliases: projectLayer?.aliases.length ?? 0 },
    user: { models: userLayer?.models.length ?? 0, aliases: userLayer?.aliases.length ?? 0 },
  }
}

function evaluateQuery(rows: readonly RegistryRow[], query: RegistryViewQueryEcho): readonly RegistryRow[] {
  const text = query.text.toLowerCase()
  let result: readonly RegistryRow[] = rows
  if (text !== '') result = result.filter((row) => haystack(row).includes(text))
  if (query.onlyIssues) result = result.filter((row) => row.hasIssues)
  const direction = query.direction === 'desc' ? -1 : 1
  return [...result].sort((left, right) => {
    const byAxis = compareRows(query.sort, left, right) * direction
    if (byAxis !== 0) return byAxis
    const byName = compareName(left.name, right.name)
    return byName !== 0 ? byName : compareName(left.key, right.key)
  })
}

function refCount(row: RegistryRow): number {
  return row.kind === 'alias' ? row.users.length : row.aliases.length
}

function haystack(row: RegistryRow): string {
  if (row.kind === 'alias') {
    return [
      row.name,
      row.declaration.targets.join(' '),
      row.effective.targets.join(' '),
      row.target === undefined ? '' : `${row.target.provider}/${row.target.model} ${row.target.modelName}`,
      row.path ?? '',
      row.users.join(' '),
      row.source,
      ...row.fanIn.map((alias) => alias.alias),
    ].join('\n').toLowerCase()
  }
  return [
    row.name,
    `${row.provider}/${row.model}`,
    `${row.effective.provider}/${row.effective.model}`,
    row.path ?? '',
    ...row.aliases.map((alias) => alias.alias),
    ...row.fanIn.map((alias) => alias.alias),
    ...row.reach.map((reached) => `${reached.agent} ${reached.via.join(' ')}`),
    row.source,
  ].join('\n').toLowerCase()
}

function compareRows(
  sort: RegistryViewQueryEcho['sort'],
  left: RegistryRow,
  right: RegistryRow,
): number {
  switch (sort) {
    case 'name':
      return compareName(left.name, right.name)
    case 'refs':
      return refCount(left) - refCount(right)
    case 'layer':
      return sourceRankOf(left.source) - sourceRankOf(right.source)
  }
}

function sourceRankOf(source: AliasRegistrySource): number {
  return ALIAS_REGISTRY_SOURCE_ORDER.indexOf(source)
}

function compareName(left: string, right: string): number {
  return left.localeCompare(right, 'zh-CN')
}

function compareCodepoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
