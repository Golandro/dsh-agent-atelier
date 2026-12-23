/**
 * Registry relation-view query domains (#212): the one ordered data table of
 * spaces, entry kinds, sort axes and sort directions.
 *
 * Contract data tables, not TS enums: consumers derive their types from these
 * frozen tuples and validate against the same arrays, so wire readers, strict
 * codecs and the projection cannot drift into separate literal lists.
 */

/** Registry relation-view spaces, in the published query order. */
export const REGISTRY_SPACES = Object.freeze(['merged', 'project', 'user'] as const)

/** Registry entry categories, in the published query order. */
export const REGISTRY_KINDS = Object.freeze(['alias', 'model'] as const)

/** Registry relation-view sort axes, in the published query order. */
export const REGISTRY_VIEW_SORTS = Object.freeze(['name', 'refs', 'layer'] as const)

/** Registry relation-view sort directions, in the published query order. */
export const REGISTRY_VIEW_DIRECTIONS = Object.freeze(['asc', 'desc'] as const)
