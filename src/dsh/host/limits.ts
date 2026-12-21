/**
 * Transport-boundary limits shared by the REST wrapper and the Typert strict
 * codecs (#199): one table so both faces refuse the same oversize input.
 * The cwd cap lives with the control seam because `cwd` normalization is
 * part of the soft workspace boundary (#37).
 */
export { MAX_CWD_LENGTH } from '../../control/index.ts'

/** Largest JSON request body accepted (bytes). */
export const MAX_BODY_BYTES = 1024 * 1024
/** Largest number of document edits accepted in one plan/commit request. */
export const MAX_EDITS = 200
/** Largest agent name accepted. */
export const MAX_AGENT_NAME_LENGTH = 128
/** Largest raw text value (block / system prompt) accepted. */
export const MAX_TEXT_LENGTH = 512 * 1024
/** Largest single field value accepted in a field edit. */
export const MAX_FIELD_VALUE_LENGTH = 64 * 1024
/** Largest number of entries accepted in one list-valued field edit. */
export const MAX_FIELD_ITEMS = 64
/** Largest registry-view search text accepted (after URL decoding, before trim). */
export const MAX_QUERY_TEXT_LENGTH = 1024
