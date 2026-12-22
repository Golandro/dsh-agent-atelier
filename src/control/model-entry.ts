/**
 * One read-only predicate for model entries, shared by the write path and the
 * settings views (票 79 第 4 条).
 *
 * A model entry is user-editable exactly when a registry layer file declares
 * it: `setSysPrompt` / `setAvailable` / `deleteModel` resolve the *effective*
 * declaration and splice that one file, so an entry with no file — the target
 * of the built-in pointer, and the implicit `dsh-default` entry synthesised
 * when the default pair matches no declaration — has nowhere to land.
 * `path === undefined` is that condition; `source === 'built-in'` is a subset
 * of it (the built-in entry carries no path), so keying on the source alone
 * drifts the moment a second no-file source appears. The views call this
 * rather than re-deriving the rule, so a card's 只读 badge and the host's
 * `read-only` refusal can never disagree.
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
