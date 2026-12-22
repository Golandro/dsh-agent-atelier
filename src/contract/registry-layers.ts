/**
 * Registry source authority: the one ordered table of where alias / model
 * declarations can come from (decision #202 §6).
 *
 * Contract data tables, not TS enums: the ordered `as const` tuples carry both
 * membership and precedence, and every consumer (`catalog`, `control`, `wire`,
 * `client`) derives its source types and ordering from here. No consumer keeps
 * a local literal union, rank map, or second layer list.
 */

/**
 * Registry file layers in precedence order, highest first: the workspace layer
 * (`project-dsh`), then the global layer (`user-dsh`).
 */
export const ALIAS_REGISTRY_LAYER_SOURCES = Object.freeze(['project-dsh', 'user-dsh'] as const)

/** Registry file layer that can declare entries: the workspace and the global layer. */
export type AliasRegistryLayerSource = (typeof ALIAS_REGISTRY_LAYER_SOURCES)[number]

/**
 * Every declaration source in precedence order, highest first: the two file
 * layers, then the built-in pointer the merge appends last.
 */
export const ALIAS_REGISTRY_SOURCE_ORDER = Object.freeze([...ALIAS_REGISTRY_LAYER_SOURCES, 'built-in'] as const)

/** Registry layer a model entry or alias was declared in, highest precedence first. */
export type AliasRegistrySource = (typeof ALIAS_REGISTRY_SOURCE_ORDER)[number]
