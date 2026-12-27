/**
 * Shared prompt-digest contract (map #241; implementation #254).
 *
 * A prompt payload's content identity is its BLAKE3-256 digest over the exact
 * UTF-8 bytes. Every wire ETag is the `b3s:` prefix plus the 43-character
 * unpadded base64url digest; HTTP quotes belong to the transport layer only.
 * Prompt digests are computed by the catalog registries and projected on their
 * read models; consumers must read these fields instead of hashing or keeping
 * digest state themselves.
 */

/** Fixed prefix of every BLAKE3 prompt ETag; the prefix is the v1 format marker. */
export const DIGEST_ETAG_PREFIX = 'b3s:'

/** Full BLAKE3 prompt digest length in bytes (256 bits). */
export const DIGEST_BYTE_LENGTH = 32

/** v1 chunk slot for the single chunk of an existing prompt payload. */
export const PROMPT_CHUNK_SLOT = 0

/** One prompt chunk digest: its slot identity and unquoted wire ETag. */
export interface PromptChunkDigest {
  /** Chunk slot within the entry; v1 always `PROMPT_CHUNK_SLOT`. */
  readonly slot: number
  /** Unquoted `b3s:` + base64url(BLAKE3(chunk bytes)). */
  readonly etag: string
}

/** Prompt payload digests exposed by the catalog read models. */
export interface PromptDigests {
  /**
   * Unquoted `b3s:` + base64url(BLAKE3(concatenated raw 32-byte chunk
   * digests)). A single chunk is still assembled through this formula.
   */
  readonly entryETag: string
  /** Ordered chunk digests of the payload; never empty when present. */
  readonly chunks: readonly PromptChunkDigest[]
}

/**
 * Resource id carried by a write report's digest entry: the stable business
 * identity of an edited Agent or model entry (never a path or a chunk slot).
 */
export type PromptResourceId = `agent:${string}` | `model:${string}`

/**
 * One `WriteReport.digests` entry (RPC / legacy write methods, #249). Only a
 * successfully written prompt-bearing target gets an entry; a model with no
 * effective sysPrompt still gets an entry with `entryETag: null` and no
 * chunks, while an Agent with an empty body gets an entry with a 0-byte chunk.
 * New REST resource writes do NOT use `WriteReport`: per #228 they return the
 * updated resource representation/status, and that routing/representation
 * wiring belongs to #259.
 */
export interface WriteReportDigest {
  readonly resourceId: PromptResourceId
  /** Unquoted `b3s:` entry ETag, or `null` when the model has no sysPrompt. */
  readonly entryETag: string | null
  /** Ordered chunk digests; always empty when `entryETag` is `null`. */
  readonly chunks: readonly PromptChunkDigest[]
}
