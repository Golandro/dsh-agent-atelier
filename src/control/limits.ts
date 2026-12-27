/**
 * Control-owned write limits shared by the REST/RPC readers and the resource
 * write kernel (#226/#228). One source: `MAX_EDITS` lives here, not in the
 * host layer, so every entry enforces the same cap.
 */

/** Largest number of edits accepted in one plan/commit/resource write request. */
export const MAX_EDITS = 200
