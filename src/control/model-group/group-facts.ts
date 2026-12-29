/**
 * Pure model-group facts core (#264 / #295 / #296 / #308).
 *
 * Split out of the parent relation core so group state, group member / trigger
 * builders and group facts live in the model-group subpackage without the pure
 * relation projection importing any write or policy-management runtime. Group
 * keys come from catalog `modelGroupOf`; model write-landing read-only comes
 * from catalog `isReadOnlyModelEntry`. No I/O, no clock, no caching.
 */
import { isReadOnlyModelEntry, modelGroupOf } from '../../catalog/index.ts'

import type {
  AliasRegistryLayerSnapshot,
  AliasRegistryLayerSource,
  AliasRegistrySource,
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
} from '../../contract/index.ts'

/** How one effective model entry lost availability: its own switch, group fold, or not at all. */
export type ModelEffectiveDisabledBy = 'declaration' | 'group' | null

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

/** One declaration row that disables its group / carries group fields (structural layer ref). */
export interface GroupDeclaredModelRef {
  readonly source: AliasRegistrySource
  readonly path?: string | undefined
  readonly declaration: ModelDeclaration
}

/**
 * Index one declaration row per model name in layer order (first declaring
 * layer wins). Pure availability / write expansion consumes the winning row
 * without importing the parent relation projection.
 */
export function modelDeclarationRowsOf(
  registryLayers: readonly AliasRegistryLayerSnapshot[],
): ReadonlyMap<string, readonly GroupDeclaredModelRef[]> {
  const index = new Map<string, GroupDeclaredModelRef[]>()
  for (const layer of registryLayers) {
    for (const declaration of layer.models) {
      const entry: GroupDeclaredModelRef = { source: layer.source, path: layer.path, declaration }
      const bucket = index.get(declaration.modelName)
      if (bucket === undefined) index.set(declaration.modelName, [entry])
      else bucket.push(entry)
    }
  }
  return index
}

/** Narrow pure input of {@link buildGroups}: effective models plus their declaration rows. */
export interface GroupFactsBuildInput {
  readonly models: readonly ModelDefinition[]
  readonly modelRefsByName: ReadonlyMap<string, readonly GroupDeclaredModelRef[]>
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
 * Effective availability / group facts for one merged model entry. Callers pass
 * the narrowed inputs: the effective model entry, its winning declaration and
 * optionally the row's own declaration (for a layer row); disabled attribution
 * always compares the winner declaration with the effective availability.
 */
export function modelGroupStateOf(
  model: ModelDefinition,
  winner: ModelDeclaration | undefined,
  declared?: ModelDeclaration,
): ModelGroupState {
  return modelGroupFactsFrom(model, declared ?? winner, winner)
}

/**
 * Build one effective group member fact from the pure model entry and its
 * winning declaration row; member order / active filtering belongs to the
 * caller.
 */
export function groupMemberOf(
  input: GroupFactsBuildInput,
  model: ModelDefinition,
  spaceSource: AliasRegistryLayerSource | undefined,
): Omit<GroupMemberFacts, 'active'> {
  const winner = input.modelRefsByName.get(model.modelName)?.[0]
  const { declaredAvailable, folded, effectiveDisabledBy } = modelGroupStateOf(model, winner?.declaration)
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

/** Build trigger facts from effective group members; order follows member order. */
export function groupTriggersOf(members: readonly GroupMemberFacts[]): readonly GroupTriggerFacts[] {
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
  return triggers
}

/** Complete model-group facts; a query filter never narrows this map. */
export function buildGroups(
  input: GroupFactsBuildInput,
  spaceSource: AliasRegistryLayerSource | undefined,
  reads?: RegistryGroupReads | undefined,
): Readonly<Record<string, GroupFacts>> {
  const byGroup = new Map<string, ModelDefinition[]>()
  for (const model of input.models) {
    const key = modelGroupOf(model)
    const bucket = byGroup.get(key)
    if (bucket === undefined) byGroup.set(key, [model])
    else bucket.push(model)
  }
  const groups: Record<string, GroupFacts> = {}
  for (const name of [...byGroup.keys()].sort(compareCodepoint)) {
    const models = byGroup.get(name) ?? []
    const baseMembers = models.map((model) => groupMemberOf(input, model, spaceSource))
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
    groups[name] = {
      name,
      available: members.every((member) => member.available),
      members,
      activeMembers,
      selection,
      management: reads?.facts[name]?.management ?? { kind: 'generic', status: 'linked' },
      ...(selectionSource === undefined ? {} : { selectionSource }),
      triggers: groupTriggersOf(members),
      opaque: members.filter((member) => member.declaredAvailable === undefined).map((member) => member.name),
      diagnostics: resolved?.diagnostics ?? [],
    }
  }
  return groups
}

/** Stable codepoint order for group keys, trigger order and `via` lists. */
export function compareCodepoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
