/**
 * Registry edit contract leaf (#302 / #288), pure types in the parent control
 * layer: the registry-edit union and its eight named variants. W3 moves this
 * leaf with the write kernel; no runtime code lives here.
 */
import type { AliasRegistryLayerSource } from '../contract/index.ts'

/** Discriminant of every registry tuning edit. */
export type RegistryEditKind =
  | 'setAvailable'
  | 'setSysPrompt'
  | 'setModelGroup'
  | 'remapAlias'
  | 'deleteAlias'
  | 'deleteModel'
  | 'addAlias'
  | 'addModel'

/** Shared base of every registry edit: the discriminant. */
export interface RegistryEditBase {
  readonly kind: RegistryEditKind
}

/** Shared base of edits that address an existing model entry by name. */
export interface ModelRegistryEditBase extends RegistryEditBase {
  readonly modelName: string
}

/** Shared base of edits that address an existing alias by name. */
export interface AliasRegistryEditBase extends RegistryEditBase {
  readonly alias: string
}

/** Shared base of the two add edits: each lands in a named layer file. */
export interface RegistryAddEditBase extends RegistryEditBase {
  /** Which layer file to write; the `built-in` pointer is not user-editable. */
  readonly source: AliasRegistryLayerSource
}

/** Flip one model entry's `available` switch. */
export interface SetAvailableRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'setAvailable'
  readonly available: boolean
}

/** Set or clear one model entry's system prompt. */
export interface SetSysPromptRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'setSysPrompt'
  readonly sysPrompt: string | undefined
}

/** Set or clear one model entry's model-group membership. */
export interface SetModelGroupRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'setModelGroup'
  readonly modelGroup: string | undefined
}

/** Point one alias at another model entry. */
export interface RemapAliasRegistryEdit extends AliasRegistryEditBase {
  readonly kind: 'remapAlias'
  readonly target: string
}

/** Delete one alias declaration. */
export interface DeleteAliasRegistryEdit extends AliasRegistryEditBase {
  readonly kind: 'deleteAlias'
}

/** Delete one model entry declaration. */
export interface DeleteModelRegistryEdit extends ModelRegistryEditBase {
  readonly kind: 'deleteModel'
}

/** Add one alias declaration to a named layer. */
export interface AddAliasRegistryEdit extends RegistryAddEditBase {
  readonly kind: 'addAlias'
  readonly alias: string
  readonly target: string
}

/** Add one model entry declaration to a named layer. */
export interface AddModelRegistryEdit extends RegistryAddEditBase {
  readonly kind: 'addModel'
  readonly modelName: string
  readonly provider: string
  readonly model: string
  readonly sysPrompt?: string | undefined
  /** Optional `modelGroup` membership declaration; absent or `''` writes no field. */
  readonly modelGroup?: string | undefined
  /** Absent means available, exactly as the reader defaults it. */
  readonly available?: boolean | undefined
}

/** A registry.yaml tuning edit; each kind lands in exactly one layer file. */
export type RegistryEdit =
  | SetAvailableRegistryEdit
  | SetSysPromptRegistryEdit
  | SetModelGroupRegistryEdit
  | RemapAliasRegistryEdit
  | DeleteAliasRegistryEdit
  | DeleteModelRegistryEdit
  | AddAliasRegistryEdit
  | AddModelRegistryEdit
