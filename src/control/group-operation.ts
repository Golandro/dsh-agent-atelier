/**
 * Group write operation vocabulary (#302 / #288), pure types in the parent
 * control layer. W4 moves these with the model-group subpackage; no runtime
 * code lives here.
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
