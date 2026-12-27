/**
 * Three-state derivation for a model group's selection checkbox (#235 / #264).
 *
 * The server DTO carries only effective members E (`members`) and active
 * members A (`activeMembers`); it never stores or returns checkbox state, and
 * the client never re-evaluates selection rules to recover the mode. This
 * private registry-chunk pure module is the single count-based derivation:
 *
 * - checked:       E > 0 && A === E
 * - indeterminate: 0 < A < E
 * - unchecked:     A === 0, and E === 0 is empty / disabled and never checked
 */
export type GroupSelectionCheckState = 'checked' | 'indeterminate' | 'unchecked'

/** Derive the checkbox state from effective (E) and active (A) member counts only. */
export function groupSelectionCheckState(effectiveCount: number, activeCount: number): GroupSelectionCheckState {
  if (!(effectiveCount > 0) || !(activeCount > 0)) return 'unchecked'
  if (activeCount === effectiveCount) return 'checked'
  if (activeCount < effectiveCount) return 'indeterminate'
  return 'unchecked'
}

