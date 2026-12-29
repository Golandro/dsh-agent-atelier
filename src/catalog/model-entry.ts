/**
 * Shared model-entry write-landing rule (票 79 第 4 条, #208; moved to catalog
 * in #308 so write kernel, control writes, model-group and read projections
 * share one pure leaf without a control-layer dependency): one read-only
 * predicate and one landing resolver shared by the write path, the settings
 * views and the prompt inheritance projection.
 *
 * A model entry is user-editable exactly when a registry layer file declares
 * it: `setSysPrompt` / `setModelGroup` / `setAvailable` / `deleteModel` resolve the *effective*
 * declaration and splice that one file, so an entry with no file — the target
 * of the built-in pointer and the implicit `dsh-default` entry synthesised
 * when the default pair matches no declaration — has nowhere to land.
 * `modelLandingOf` returns the writable `{ source, path }` landing for a
 * file-layer entry with a path, or the machine read-only reason: `built-in`
 * for `source === 'built-in'` (checked first, even if a path is present),
 * `missing-path` for a file-layer entry without a path. `isReadOnlyModelEntry`
 * is its read-only projection. Callers use these rather than re-deriving the
 * rule, so a card's 只读 badge, the host's `read-only` refusal and the
 * projection's `writeTarget` can never disagree.
 */
import type { AliasRegistryLayerSource, ModelDefinition } from '../contract/index.ts'

/** Machine reason a model entry has no writable layer file. */
export type ModelLandingReadOnlyReason = 'built-in' | 'missing-path'

/** Shared base of one model entry's write landing decision. */
export interface ModelLandingBase {
  readonly kind: 'writable' | 'read-only'
}

/** One writable landing: the layer file the edit is spliced into. */
export interface WritableModelLanding extends ModelLandingBase {
  readonly kind: 'writable'
  readonly source: AliasRegistryLayerSource
  readonly path: string
}

/** One read-only outcome: no layer file may be written. */
export interface ReadOnlyModelLanding extends ModelLandingBase {
  readonly kind: 'read-only'
  readonly reason: ModelLandingReadOnlyReason
}

/** Where an existing model entry's edit lands, or why it cannot. */
export type ModelLanding = WritableModelLanding | ReadOnlyModelLanding

/**
 * Resolve one existing model entry's write landing (#208). The write path and
 * the prompt inheritance projection both call this, so the writable file and
 * the read-only reason have one source. Built-in entries (including the
 * synthesized `dsh-default`) have no file; any file-layer entry without a path
 * is just as unwritable.
 */
export function modelLandingOf(entry: Pick<ModelDefinition, 'source' | 'path'>): ModelLanding {
  if (entry.source === 'built-in') return { kind: 'read-only', reason: 'built-in' }
  if (entry.path === undefined) return { kind: 'read-only', reason: 'missing-path' }
  return { kind: 'writable', source: entry.source, path: entry.path }
}

/** Whether a model entry has no registry layer file to write. */
export function isReadOnlyModelEntry(entry: Pick<ModelDefinition, 'source' | 'path'>): boolean {
  return modelLandingOf(entry).kind === 'read-only'
}
