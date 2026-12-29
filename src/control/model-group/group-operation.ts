/**
 * Group write operation vocabulary (#302 / #288 / #309), pure types owned by
 * the model-group subpackage. No runtime code lives here; browser-safe client
 * modules consume these types only through the matrix typeEntries grant.
 */

/** The five group-selection write operations (#233 / #234 / #265). */
export type GroupSelectionOperationKind = 'selectAll' | 'clear' | 'invert' | 'unlink' | 'deleteGroupState'

/**
 * One group-selection operation: either the operation kind directly (with an
 * optional top-level `entry` for `unlink`), or a discriminated object carrying
 * its own `entry`. The server normalizes both forms; members are never sent.
 */
export type GroupSelectionOperation =
  | GroupSelectionOperationKind
  | {
      readonly kind: GroupSelectionOperationKind
      readonly entry?: string | undefined
    }

/** The two group-availability actions (#240 / #266): enable the whole group or disable it. */
export type GroupAvailabilityAction = 'open' | 'close'
