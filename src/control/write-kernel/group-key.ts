/**
 * Dependency-free group-key validation leaf (#262 / #292 / #306).
 *
 * The single source of the accepted model-group key shape, shared by the
 * write kernel's registry planner, the parent group writes and the read
 * projections: arbitrary non-empty strings are legal (including quotes and
 * newlines) up to the length cap; NUL bytes are rejected. Keeping this leaf
 * inside the write-kernel sublayer lets registry-edit planning depend on it
 * without a child-to-parent runtime edge.
 */

/** Maximum accepted group-key length; any non-empty string otherwise round-trips. */
export const MAX_GROUP_KEY_LENGTH = 4096

/** Why a group key is invalid, when it is. Arbitrary non-empty strings are legal (including quotes/newlines). */
export function groupKeyProblem(group: string): 'empty' | 'tooLong' | 'containsNul' | undefined {
  if (group.length === 0) return 'empty'
  if (group.length > MAX_GROUP_KEY_LENGTH) return 'tooLong'
  if (group.includes('\0')) return 'containsNul'
  return undefined
}
