/**
 * Catalog-private prompt digest helper (map #241, implementation #254).
 *
 * This is the only module allowed to import `@napi-rs/blake-hash` (the import
 * matrix narrows the exception to this file). The native binding is imported
 * statically once; there is no WASM/pure-JS fallback, no dynamic per-request
 * import, no warm-up and no background task. Loading failures, unsupported
 * platforms and hashing failures surface as explicit errors and never produce
 * a partial or empty ETag.
 *
 * A prompt payload is hashed as its exact UTF-8 bytes:
 *   chunkDigest = BLAKE3(payload bytes)
 *   entryDigest = BLAKE3(concat(raw32(chunkDigest_i)))
 * The entry formula takes an ordered list of n >= 1 chunk digests, so a single
 * chunk is still assembled and a single-chunk entry ETag differs from its
 * chunk ETag. The wire value is unquoted `b3s:` + 43-char base64url.
 *
 * Digest state is plain in-memory per-load data owned by the two catalog
 * registries. It records version, resource identity, slot identity, raw32
 * chunk digest and entry ETag; it never keeps a payload copy, never touches the
 * filesystem and never checks mtime/stat. A missing, corrupt or version-mismatched
 * record is discarded and rebuilt from the caller's payload bytes.
 */
import { blake3 } from '@napi-rs/blake-hash'
import {
  DIGEST_BYTE_LENGTH,
  DIGEST_ETAG_PREFIX,
  PROMPT_CHUNK_SLOT,
  type PromptChunkDigest,
  type PromptDigests,
} from '../contract/index.ts'

const DIGEST_STATE_VERSION = 1
const BASE64URL_DIGEST_LENGTH = 43
const ETAG_PATTERN = new RegExp(`^${DIGEST_ETAG_PREFIX}[A-Za-z0-9_-]{${BASE64URL_DIGEST_LENGTH}}$`)
const RAW_HEX_PATTERN = /^[0-9a-f]{64}$/

/** Explicit failure of the BLAKE3 digest backend (never a silent fallback). */
export class DigestError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DigestError'
  }
}

/** Injectable BLAKE3 backend; production always uses the static native import. */
export type Blake3Hash = (input: Uint8Array) => Uint8Array

/** One memoised chunk digest record. */
export interface StoredChunkDigest {
  readonly slot: number
  /** Raw 32-byte digest as lowercase hex, used to assemble the entry digest. */
  readonly raw: string
  readonly etag: string
}

/** One memoised prompt digest record, keyed by resource identity in a state map. */
export interface StoredPromptDigest {
  readonly version: number
  readonly resourceId: string
  readonly chunks: readonly StoredChunkDigest[]
  /** Raw 32-byte entry digest as lowercase hex. */
  readonly entryRaw: string
  readonly entryETag: string
}

/** In-memory digest state for one registry load generation. */
export type PromptDigestState = Map<string, StoredPromptDigest>

/** Create an empty digest state for one generation. */
export function createPromptDigestState(): PromptDigestState {
  return new Map()
}

function payloadBytes(payload: string | Uint8Array): Uint8Array {
  return typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload
}

function hashBytes(bytes: Uint8Array, hash: Blake3Hash): Uint8Array {
  let digest: Uint8Array
  try {
    digest = hash(bytes)
  } catch (error) {
    throw new DigestError('BLAKE3 digest backend failed', { cause: error })
  }
  if (!(digest instanceof Uint8Array) || digest.length !== DIGEST_BYTE_LENGTH) {
    const got = digest instanceof Uint8Array ? `${digest.length} bytes` : typeof digest
    throw new DigestError(`BLAKE3 digest backend returned ${got}; expected ${DIGEST_BYTE_LENGTH} bytes`)
  }
  return digest
}

/** Raw 32-byte BLAKE3 hash of a payload's exact UTF-8 bytes. */
export function chunkDigestOf(payload: string | Uint8Array, hash: Blake3Hash = blake3): Uint8Array {
  return hashBytes(payloadBytes(payload), hash)
}

/** Raw 32-byte entry digest from an ordered, non-empty list of raw chunk digests. */
export function entryDigestOf(
  chunkDigests: readonly Uint8Array[],
  hash: Blake3Hash = blake3,
): Uint8Array {
  if (chunkDigests.length === 0) {
    throw new DigestError('entry digest requires at least one chunk digest')
  }
  const parts: Buffer[] = []
  for (const [index, digest] of chunkDigests.entries()) {
    if (!(digest instanceof Uint8Array) || digest.length !== DIGEST_BYTE_LENGTH) {
      throw new DigestError(`chunk digest [${index}] must be ${DIGEST_BYTE_LENGTH} bytes`)
    }
    parts.push(Buffer.from(digest))
  }
  return hashBytes(Buffer.concat(parts), hash)
}

/** Format one raw 32-byte digest as the unquoted wire ETag `b3s:` + base64url. */
export function formatDigestEtag(digest: Uint8Array): string {
  if (!(digest instanceof Uint8Array) || digest.length !== DIGEST_BYTE_LENGTH) {
    const got = digest instanceof Uint8Array ? `${digest.length} bytes` : typeof digest
    throw new DigestError(`digest ETag requires ${DIGEST_BYTE_LENGTH} bytes, got ${got}`)
  }
  const encoded = Buffer.from(digest).toString('base64url')
  if (encoded.length !== BASE64URL_DIGEST_LENGTH) {
    throw new DigestError(`base64url digest must be ${BASE64URL_DIGEST_LENGTH} characters, got ${encoded.length}`)
  }
  return `${DIGEST_ETAG_PREFIX}${encoded}`
}

/** Chunk ETag of one payload's exact UTF-8 bytes. */
export function chunkEtagOf(payload: string | Uint8Array, hash: Blake3Hash = blake3): string {
  return formatDigestEtag(chunkDigestOf(payload, hash))
}

/** Entry ETag assembled from an ordered, non-empty list of raw chunk digests. */
export function entryEtagOf(chunkDigests: readonly Uint8Array[], hash: Blake3Hash = blake3): string {
  return formatDigestEtag(entryDigestOf(chunkDigests, hash))
}

/** Compute both digests for one v1 prompt payload (single chunk, still assembled). */
export function promptDigestsOf(payload: string | Uint8Array, hash: Blake3Hash = blake3): PromptDigests {
  const chunkDigest = chunkDigestOf(payload, hash)
  return {
    entryETag: formatDigestEtag(entryDigestOf([chunkDigest], hash)),
    chunks: [{ slot: PROMPT_CHUNK_SLOT, etag: formatDigestEtag(chunkDigest) }],
  }
}

function isStoredChunkDigest(value: unknown): value is StoredChunkDigest {
  if (typeof value !== 'object' || value === null) return false
  const chunk = value as Partial<StoredChunkDigest>
  if (typeof chunk.slot !== 'number' || !Number.isInteger(chunk.slot) || chunk.slot < 0) return false
  if (typeof chunk.raw !== 'string' || !RAW_HEX_PATTERN.test(chunk.raw)) return false
  if (typeof chunk.etag !== 'string' || !ETAG_PATTERN.test(chunk.etag)) return false
  const raw = Buffer.from(chunk.raw, 'hex')
  return chunk.etag === formatDigestEtag(raw)
}

function isUsableRecord(record: StoredPromptDigest | undefined, resourceId: string): record is StoredPromptDigest {
  if (record === undefined || typeof record !== 'object' || record === null) return false
  if (record.version !== DIGEST_STATE_VERSION || record.resourceId !== resourceId) return false
  if (!Array.isArray(record.chunks) || record.chunks.length !== 1) return false
  const chunk = record.chunks[0]
  if (!isStoredChunkDigest(chunk) || chunk.slot !== PROMPT_CHUNK_SLOT) return false
  if (typeof record.entryRaw !== 'string' || !RAW_HEX_PATTERN.test(record.entryRaw)) return false
  if (typeof record.entryETag !== 'string' || !ETAG_PATTERN.test(record.entryETag)) return false
  return record.entryETag === formatDigestEtag(Buffer.from(record.entryRaw, 'hex'))
}

function exposeRecord(record: StoredPromptDigest): PromptDigests {
  const chunks: PromptChunkDigest[] = record.chunks.map((chunk) => ({ slot: chunk.slot, etag: chunk.etag }))
  return { entryETag: record.entryETag, chunks }
}

function buildRecord(resourceId: string, payload: string, hash: Blake3Hash): StoredPromptDigest {
  const chunkDigest = chunkDigestOf(payload, hash)
  const entryDigest = entryDigestOf([chunkDigest], hash)
  return {
    version: DIGEST_STATE_VERSION,
    resourceId,
    chunks: [{
      slot: PROMPT_CHUNK_SLOT,
      raw: Buffer.from(chunkDigest).toString('hex'),
      etag: formatDigestEtag(chunkDigest),
    }],
    entryRaw: Buffer.from(entryDigest).toString('hex'),
    entryETag: formatDigestEtag(entryDigest),
  }
}

/**
 * Return the digests for one resource, reusing a valid state record or
 * rebuilding it from the payload when the record is missing, corrupt or from
 * another state version. Hash-backend failures propagate; no partial record is
 * stored.
 */
export function promptDigestsFor(
  state: PromptDigestState,
  resourceId: string,
  payload: string,
  hash: Blake3Hash = blake3,
): PromptDigests {
  const cached = state.get(resourceId)
  if (isUsableRecord(cached, resourceId)) return exposeRecord(cached)
  const record = buildRecord(resourceId, payload, hash)
  state.set(resourceId, record)
  return exposeRecord(record)
}

/**
 * Canonical JSON for one read-face manifest: object keys sorted by code unit,
 * arrays keep their order, undefined object properties are omitted (JSON
 * semantics), and non-JSON values or cycles fail explicitly.
 */
export function canonicalManifestJson(value: unknown): string {
  return canonicalJsonValue(value, new Set())
}

/** Content token of a canonical JSON manifest: `b3s:` + base64url(BLAKE3(UTF-8 bytes)). */
export function contentTokenOf(manifest: unknown): string {
  const canonical = canonicalManifestJson(manifest)
  return formatDigestEtag(chunkDigestOf(canonical))
}

function canonicalJsonValue(value: unknown, seen: Set<object>): string {
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DigestError('manifest JSON does not allow non-finite numbers')
    return JSON.stringify(value)
  }
  if (typeof value !== 'object') {
    throw new DigestError(`manifest JSON does not allow ${typeof value} values`)
  }
  if (seen.has(value)) throw new DigestError('manifest JSON must not contain cycles')
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item) => item === undefined ? 'null' : canonicalJsonValue(item, seen)).join(',')}]`
    }
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJsonValue(record[key], seen)}`).join(',')}}`
  } finally {
    seen.delete(value)
  }
}
