/**
 * Shared pure success-response validation (#304).
 *
 * Browser-safe: zero runtime imports and only DTO types. HTTP success parsing
 * and the host strict result codec use the same field list and field-path
 * errors; transport semantics (status, headers, ETag/304, RPC envelopes) stay
 * in their adapters. Validation failures carry the offending field path.
 */
import type { AgentDetailPayload } from '../document/types.ts'
import type {
  AgentCollectionPayload,
  AgentResource,
  AliasCollectionPayload,
  ChunkPayload,
  ModelCollectionPayload,
  ModelDetailPayload,
  ModelResource,
} from './read-resources.ts'
import type { AliasDefinition } from '../../contract/index.ts'

/** A shape failure at one concrete field path. */
export class ResultValidationError extends Error {
  readonly path: string

  constructor(path: string, problem: string) {
    super(`${path} ${problem}`)
    this.name = 'ResultValidationError'
    this.path = path
  }
}

type JsonRecord = Record<string, unknown>

function recordOf(value: unknown, path: string): JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ResultValidationError(path, 'must be an object')
  }
  return value as JsonRecord
}

function readCwd(value: unknown, path: string): void {
  if (value !== null && typeof value !== 'string') {
    throw new ResultValidationError(path, 'must be a string or null')
  }
}

function readChunkSummary(value: unknown, path: string): void {
  const chunk = recordOf(value, path)
  if (typeof chunk.slot !== 'number' || !Number.isInteger(chunk.slot) || chunk.slot < 0) {
    throw new ResultValidationError(`${path}.slot`, 'must be a nonnegative integer')
  }
  if (typeof chunk.etag !== 'string' || chunk.etag.length === 0) {
    throw new ResultValidationError(`${path}.etag`, 'must be a nonempty string')
  }
}

function readChunkSummaries(value: unknown, path: string): void {
  if (!Array.isArray(value)) throw new ResultValidationError(path, 'must be an array')
  for (const [index, item] of value.entries()) readChunkSummary(item, `${path}[${index}]`)
}

function readDiagnosticsCounts(value: unknown, path: string): void {
  const diagnostics = recordOf(value, path)
  for (const field of ['errors', 'hints']) {
    const count = diagnostics[field]
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      throw new ResultValidationError(`${path}.${field}`, 'must be a nonnegative integer')
    }
  }
}

function readStringFields(result: JsonRecord, subject: string, fields: readonly string[]): void {
  for (const field of fields) {
    if (typeof result[field] !== 'string') {
      throw new ResultValidationError(`${subject}.${field}`, 'must be a string')
    }
  }
}

function rejectRepresentationFields(result: JsonRecord, subject: string, fields: readonly string[]): void {
  for (const field of fields) {
    if (result[field] !== undefined) {
      throw new ResultValidationError(`${subject}.${field}`, 'must be absent from a thin resource representation')
    }
  }
}

/** Validate one thin agent resource representation (#293 / #307). */
export function validateAgentResource(value: unknown, subject = 'agentResource'): AgentResource {
  const result = recordOf(value, subject)
  readStringFields(result, subject, ['agentName', 'name', 'description', 'source', 'origin', 'providerId', 'path'])
  if (typeof result.entryETag !== 'string') {
    throw new ResultValidationError(`${subject}.entryETag`, 'must be a string')
  }
  readChunkSummaries(result.chunks, `${subject}.chunks`)
  readDiagnosticsCounts(result.diagnostics, `${subject}.diagnostics`)
  recordOf(result.extra, `${subject}.extra`)
  rejectRepresentationFields(result, subject, ['body', 'digests', 'cwd', 'scope', 'framing', 'blocks'])
  return value as AgentResource
}

/** Validate one thin model resource representation (#293 / #307). */
export function validateModelResource(value: unknown, subject = 'modelResource'): ModelResource {
  const result = recordOf(value, subject)
  readStringFields(result, subject, ['modelName', 'provider', 'model', 'source'])
  if (typeof result.available !== 'boolean') {
    throw new ResultValidationError(`${subject}.available`, 'must be a boolean')
  }
  if (result.entryETag !== null && typeof result.entryETag !== 'string') {
    throw new ResultValidationError(`${subject}.entryETag`, 'must be a string or null')
  }
  readChunkSummaries(result.chunks, `${subject}.chunks`)
  for (const field of ['path', 'modelGroup', 'effort']) {
    if (result[field] !== undefined && typeof result[field] !== 'string') {
      throw new ResultValidationError(`${subject}.${field}`, 'must be a string')
    }
  }
  if (result.synthesized !== undefined && typeof result.synthesized !== 'boolean') {
    throw new ResultValidationError(`${subject}.synthesized`, 'must be a boolean')
  }
  rejectRepresentationFields(result, subject, ['sysPrompt', 'digests', 'cwd', 'scope'])
  return value as ModelResource
}

/** Validate one alias resource representation (#293 / #307). */
export function validateAliasResource(value: unknown, subject = 'aliasResource'): AliasDefinition {
  const result = recordOf(value, subject)
  readStringFields(result, subject, ['alias', 'source'])
  if (!Array.isArray(result.targets)) throw new ResultValidationError(`${subject}.targets`, 'must be an array')
  for (const [index, target] of result.targets.entries()) {
    if (typeof target !== 'string') {
      throw new ResultValidationError(`${subject}.targets[${index}]`, 'must be a string')
    }
  }
  if (result.path !== undefined && typeof result.path !== 'string') {
    throw new ResultValidationError(`${subject}.path`, 'must be a string')
  }
  rejectRepresentationFields(result, subject, ['cwd', 'scope'])
  return value as AliasDefinition
}

/** Validate one agent parent detail payload. */
export function validateAgentDetailPayload(value: unknown, subject = 'agentDetail'): AgentDetailPayload {
  const result = recordOf(value, subject)
  readCwd(result.cwd, `${subject}.cwd`)
  recordOf(result.scope, `${subject}.scope`)
  if (typeof result.entryETag !== 'string') {
    throw new ResultValidationError(`${subject}.entryETag`, 'must be a string')
  }
  readChunkSummaries(result.chunks, `${subject}.chunks`)
  readDiagnosticsCounts(result.diagnostics, `${subject}.diagnostics`)
  const framing = recordOf(result.framing, `${subject}.framing`)
  if (framing.kind !== 'plain' && framing.kind !== 'fenced') {
    throw new ResultValidationError(`${subject}.framing.kind`, 'must be plain or fenced')
  }
  if (framing.kind === 'fenced'
    && (typeof framing.opening !== 'string' || typeof framing.closing !== 'string')) {
    throw new ResultValidationError(`${subject}.framing`, 'must carry opening and closing strings')
  }
  if (!Array.isArray(result.blocks)) throw new ResultValidationError(`${subject}.blocks`, 'must be an array')
  for (const [index, raw] of result.blocks.entries()) {
    const block = recordOf(raw, `${subject}.blocks[${index}]`)
    if (typeof block.id !== 'string' || typeof block.kind !== 'string'
      || typeof block.file !== 'string' || typeof block.text !== 'string') {
      throw new ResultValidationError(`${subject}.blocks[${index}]`, 'must carry id/kind/file/text strings')
    }
  }
  return value as AgentDetailPayload
}

/** Validate one model detail payload (ETag/304 framing is transport, not data). */
export function validateModelDetailPayload(value: unknown, subject = 'modelDetail'): ModelDetailPayload {
  const result = recordOf(value, subject)
  readCwd(result.cwd, `${subject}.cwd`)
  recordOf(result.scope, `${subject}.scope`)
  if (result.entryETag !== null && typeof result.entryETag !== 'string') {
    throw new ResultValidationError(`${subject}.entryETag`, 'must be a string or null')
  }
  readChunkSummaries(result.chunks, `${subject}.chunks`)
  return value as ModelDetailPayload
}

/** Validate one chunk payload. */
export function validateChunkPayload(value: unknown, subject = 'chunk'): ChunkPayload {
  const result = recordOf(value, subject)
  if (typeof result.slot !== 'number' || !Number.isInteger(result.slot) || result.slot < 0) {
    throw new ResultValidationError(`${subject}.slot`, 'must be a nonnegative integer')
  }
  if (typeof result.etag !== 'string' || result.etag.length === 0) {
    throw new ResultValidationError(`${subject}.etag`, 'must be a nonempty string')
  }
  if (typeof result.text !== 'string') {
    throw new ResultValidationError(`${subject}.text`, 'must be a string')
  }
  return value as ChunkPayload
}

/** Validate one chunk array. */
export function validateChunkPayloadList(value: unknown, subject = 'chunks'): readonly ChunkPayload[] {
  if (!Array.isArray(value)) throw new ResultValidationError(subject, 'must be an array')
  for (const [index, item] of value.entries()) validateChunkPayload(item, `${subject}[${index}]`)
  return value as readonly ChunkPayload[]
}

function readCollection(value: unknown, subject: string, field: string): readonly unknown[] {
  const result = recordOf(value, subject)
  readCwd(result.cwd, `${subject}.cwd`)
  recordOf(result.scope, `${subject}.scope`)
  const items = result[field]
  if (!Array.isArray(items)) throw new ResultValidationError(`${subject}.${field}`, 'must be an array')
  return items
}

/** Validate the agent collection and each row's diagnostics counts. */
export function validateAgentCollectionPayload(value: unknown, subject = 'listAgents'): AgentCollectionPayload {
  const items = readCollection(value, subject, 'agents')
  for (const [index, raw] of items.entries()) {
    const agent = recordOf(raw, `${subject}.agents[${index}]`)
    readDiagnosticsCounts(agent.diagnostics, `${subject}.agents[${index}].diagnostics`)
  }
  return value as AgentCollectionPayload
}

/** Validate the model collection envelope and array. */
export function validateModelCollectionPayload(value: unknown, subject = 'listModels'): ModelCollectionPayload {
  readCollection(value, subject, 'models')
  return value as ModelCollectionPayload
}

/** Validate the alias collection envelope and array. */
export function validateAliasCollectionPayload(value: unknown, subject = 'listAliases'): AliasCollectionPayload {
  readCollection(value, subject, 'aliases')
  return value as AliasCollectionPayload
}
