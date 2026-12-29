/**
 * Server-side prompt inheritance projection (#208): one pure computation over
 * the same-generation registry inputs. It returns every effective model entry
 * (including the synthesized `dsh-default`) with its layer declaration stack,
 * effective prompt facts, write landing, layer states and right-hand relation
 * facts. It never re-merges, re-folds, reads the clock, caches, writes, or calls
 * assembly / preview / observation surfaces.
 */
import {
  ALIAS_REGISTRY_LAYER_SOURCES,
} from '../contract/index.ts'

import type {
  AliasDiagnostic,
  AliasDefinition,
  AliasRegistryLayerRef,
  AliasRegistryLayerSnapshot,
  AliasRegistryLayerSource,
  AliasRegistrySource,
  ModelDeclaration,
  ModelDefinition,
  ModelRoute,
} from '../contract/index.ts'
import { modelLandingOf } from '../catalog/index.ts'
import type { ModelLandingReadOnlyReason } from '../catalog/index.ts'
import { modelGroupStateOf } from './model-group/read.ts'
import type { ModelEffectiveDisabledBy } from './model-group/read.ts'
import {
  compareName,
  createRegistryRelationContext,
  layerFactsOf,
  modelRelationOf,
  winnerModelDeclarationOf,
} from './registry-relation.ts'
import type {
  ReachAgent,
  RegistryRelationContext,
  RegistryRelationInput,
} from './registry-relation.ts'
import type { ControlScope } from './client-contract/read-contract.ts'

/** One file layer's state in this generation: never scanned, missing, empty, declaring, or dropped. */
export type PromptLineageLayerState = 'not-scanned' | 'missing' | 'empty' | 'declared' | 'dropped'

/** Raw declaration counts of one layer. */
export interface PromptLineageLayerCounts {
  readonly models: number
  readonly aliases: number
}

/** Response-level facts of one registry file layer, fixed order project-dsh → user-dsh. */
export interface PromptLineageLayer {
  readonly source: AliasRegistryLayerSource
  /** Scanned layer path; absent when the layer was not scanned in this read. */
  readonly path?: string | undefined
  readonly state: PromptLineageLayerState
  readonly counts: PromptLineageLayerCounts
  /** Dropped-layer diagnostics from the same load; `message` stays as the fallback. */
  readonly diagnostics: readonly AliasDiagnostic[]
}

/** Why one declaration row cannot be edited in place: shadowed, built-in, or no file path. */
export type PromptLineageDeclarationReadOnlyReason = ModelLandingReadOnlyReason | 'shadowed'

/** Stable declaration-row identity: `source:modelName` (never an array index or path). */
export type PromptLineageDeclarationKey = `${AliasRegistrySource}:${string}`

/** One model declaration in the inheritance stack, keyed `source:modelName`. */
export interface PromptLineageDeclaration {
  /** Stable identity `source:modelName`; never an array index or path. */
  readonly key: PromptLineageDeclarationKey
  readonly source: AliasRegistrySource
  /** Layer file path; absent for the built-in synthesized declaration. */
  readonly path?: string | undefined
  /** Raw declaration fields of this layer (for built-in, the synthesized entry). */
  readonly declaration: ModelDeclaration
  /** Whether this row is the merged snapshot winner. */
  readonly effective: boolean
  readonly editable: boolean
  readonly readOnlyReason?: PromptLineageDeclarationReadOnlyReason | undefined
  readonly synthesized: boolean
}

/** The writable landing of an effective model entry (`setSysPrompt` / `setModelGroup` / `setAvailable` / `deleteModel`). */
export interface PromptLineageWriteTarget extends AliasRegistryLayerRef {}

/** One effective model entry with its inheritance stack, write facts and relation facts. */
export interface PromptLineageModel {
  readonly name: string
  readonly route: ModelRoute
  /** Merged effective availability (after group folding). */
  readonly available: boolean
  /** Effective winning source (file layer, or `built-in` for the synthesized entry). */
  readonly source: AliasRegistrySource
  /** Effective layer file path; absent for the built-in synthesized entry. */
  readonly path?: string | undefined
  /** Configured raw `sysPrompt`; absent means no prompt, never defaulted to ''. */
  readonly sysPrompt?: string | undefined
  readonly readOnly: boolean
  readonly synthesized: boolean
  readonly writeTarget?: PromptLineageWriteTarget | undefined
  /** Declarations in fixed layer order: project-dsh → user-dsh → built-in. */
  readonly declarations: readonly PromptLineageDeclaration[]
  /** Winner declaration's raw `available`; absent for built-in / synthesized entries. */
  readonly declaredAvailable?: boolean | undefined
  /** Winner declaration's raw `modelGroup`; absent when undeclared (including built-in / synthesized entries). */
  readonly declaredGroup?: string | undefined
  /** Effective entry's raw `modelGroup` field; absent when the entry declares none. */
  readonly modelGroup?: string | undefined
  /** Effective group key via `modelGroupOf` (`modelGroup ?? modelName`). */
  readonly group: string
  /** True when `effectiveDisabledBy === 'group'` (group fold, not the entry's own switch). */
  readonly folded: boolean
  /** Which axis disabled the entry: its own declaration, its group fold, or nothing. */
  readonly effectiveDisabledBy: ModelEffectiveDisabledBy
  /** Effective entry's raw `effort` field; absent when the entry declares none. */
  readonly effort?: string | undefined
  readonly aliases: readonly AliasDefinition[]
  readonly fanIn: readonly AliasDefinition[]
  readonly reach: readonly ReachAgent[]
}

/** Everything the pure inheritance projection consumes, already read from one generation. */
export interface PromptLineageInput extends RegistryRelationInput {
  readonly scope: ControlScope
  readonly cwd: string | null
}

/** One complete prompt inheritance projection read. */
export interface PromptLineageView {
  readonly cwd: string | null
  readonly scope: ControlScope
  readonly layers: readonly PromptLineageLayer[]
  readonly models: readonly PromptLineageModel[]
}

/** Pure projection entry: same inputs in, same answer out. */
export function projectPromptLineage(input: PromptLineageInput): PromptLineageView {
  const context = createRegistryRelationContext(input)
  return {
    cwd: input.cwd,
    scope: input.scope,
    layers: projectLayers(context),
    models: projectModels(context),
  }
}

function projectLayers(context: RegistryRelationContext): readonly PromptLineageLayer[] {
  return ALIAS_REGISTRY_LAYER_SOURCES.map((source) => {
    const facts = layerFactsOf(context, source)
    return {
      source,
      ...(facts.layer === undefined ? {} : { path: facts.layer.path }),
      state: layerStateOf(facts.layer, facts.dropped),
      counts: { models: facts.models, aliases: facts.aliases },
      diagnostics: facts.diagnostics,
    }
  })
}

function layerStateOf(
  layer: AliasRegistryLayerSnapshot | undefined,
  dropped: boolean,
): PromptLineageLayerState {
  if (layer === undefined) return 'not-scanned'
  if (dropped) return 'dropped'
  if (!layer.fileExists) return 'missing'
  if (layer.models.length === 0 && layer.aliases.length === 0) return 'empty'
  return 'declared'
}

function projectModels(context: RegistryRelationContext): readonly PromptLineageModel[] {
  return context.snapshot.models
    .map((model) => projectModel(context, model))
    .sort((left, right) => {
      const byName = compareName(left.name, right.name)
      if (byName !== 0) return byName
      const byProvider = compareName(left.route.provider, right.route.provider)
      return byProvider !== 0 ? byProvider : compareName(left.route.model, right.route.model)
    })
}

function projectModel(context: RegistryRelationContext, model: ModelDefinition): PromptLineageModel {
  const landing = modelLandingOf(model)
  const groupState = modelGroupStateOf(model, winnerModelDeclarationOf(context, model.modelName))
  const relation = modelRelationOf(context, model)
  return {
    name: model.modelName,
    route: { provider: model.provider, model: model.model },
    available: model.available,
    source: model.source,
    ...(model.path === undefined ? {} : { path: model.path }),
    ...(model.sysPrompt === undefined ? {} : { sysPrompt: model.sysPrompt }),
    readOnly: landing.kind === 'read-only',
    synthesized: model.synthesized === true,
    ...(landing.kind === 'writable' ? { writeTarget: { source: landing.source, path: landing.path } } : {}),
    declarations: declarationsOf(context, model),
    ...groupState,
    ...(model.modelGroup === undefined ? {} : { modelGroup: model.modelGroup }),
    ...(model.effort === undefined ? {} : { effort: model.effort }),
    aliases: relation.aliases,
    fanIn: relation.fanIn,
    reach: relation.reach,
  }
}

function declarationsOf(context: RegistryRelationContext, model: ModelDefinition): readonly PromptLineageDeclaration[] {
  const name = model.modelName
  const landing = modelLandingOf(model)
  const declarations: PromptLineageDeclaration[] = []
  for (const source of ALIAS_REGISTRY_LAYER_SOURCES) {
    const layer = context.layerBySource.get(source)
    if (layer === undefined) continue
    const declaration = layer.models.find((entry) => entry.modelName === name)
    if (declaration === undefined) continue
    const effective = model.source === source
    const editable = effective && landing.kind === 'writable'
    let readOnlyReason: PromptLineageDeclarationReadOnlyReason | undefined
    if (!effective) readOnlyReason = 'shadowed'
    else if (landing.kind === 'read-only') readOnlyReason = landing.reason
    declarations.push({
      key: declarationKeyOf(source, name),
      source,
      path: layer.path,
      declaration,
      effective,
      editable,
      ...(readOnlyReason === undefined ? {} : { readOnlyReason }),
      synthesized: false,
    })
  }
  if (model.source === 'built-in') {
    declarations.push({
      key: declarationKeyOf('built-in', name),
      source: 'built-in',
      declaration: builtInDeclarationOf(model),
      effective: true,
      editable: false,
      readOnlyReason: 'built-in',
      synthesized: model.synthesized === true,
    })
  }
  return declarations
}

function declarationKeyOf(source: AliasRegistrySource, name: string): PromptLineageDeclarationKey {
  return `${source}:${name}`
}

/**
 * The synthesized built-in entry's raw declaration: copy every declaration
 * field (future additions included) and reset `available` to true before any
 * group fold; `source` / `path` / `synthesized` are effective-entry metadata,
 * not declaration fields.
 */
function builtInDeclarationOf(model: ModelDefinition): ModelDeclaration {
  const { source: _source, path: _path, synthesized: _synthesized, ...declaration } = model
  return { ...declaration, available: true }
}
