/**
 * v1 prompt-chunk read helpers (single-slot lock, #283 / #300).
 *
 * Every chunk read path maps through here: one prompt payload is exactly one
 * chunk at slot 0 (`PROMPT_CHUNK_SLOT` in the contract). A summary of any
 * other shape is an internal contract violation, never a 404 and never copied
 * across multiple slots. Unknown slots on a valid single-slot entry are left to
 * the caller, which maps them to `ResourceNotFoundError` (404).
 */
import type { PromptChunkDigest } from '../../contract/index.ts'
import type { ChunkPayload } from '../client-contract/read-resources.ts'
import { DocumentContractError } from './errors.ts'

/** v1 prompt payload slot, matching contract `PROMPT_CHUNK_SLOT` (0). */
const V1_PROMPT_CHUNK_SLOT = 0

/** Validate the v1 shape: exactly one chunk at slot 0. */
function singleSlotChunkOf(chunks: readonly PromptChunkDigest[]): PromptChunkDigest {
  if (chunks.length !== 1) {
    throw new DocumentContractError(`prompt chunk summary must contain exactly one slot, received ${chunks.length}`)
  }
  const chunk = chunks[0]
  if (chunk === undefined || chunk.slot !== V1_PROMPT_CHUNK_SLOT) {
    throw new DocumentContractError(`prompt chunk summary must be slot ${V1_PROMPT_CHUNK_SLOT}, received ${String(chunk?.slot)}`)
  }
  return chunk
}

/** All derived chunk payloads of one prompt payload; v1 yields one slot-0 payload. */
export function chunksPayloadOf(chunks: readonly PromptChunkDigest[], text: string): readonly ChunkPayload[] {
  const chunk = singleSlotChunkOf(chunks)
  return [{ slot: chunk.slot, etag: chunk.etag, text }]
}

/** One derived chunk payload at `slot`; returns `undefined` for an unknown slot. */
export function chunkPayloadOf(
  chunks: readonly PromptChunkDigest[],
  text: string,
  slot: number,
): ChunkPayload | undefined {
  const chunk = singleSlotChunkOf(chunks)
  if (slot !== chunk.slot) return undefined
  return { slot: chunk.slot, etag: chunk.etag, text }
}
