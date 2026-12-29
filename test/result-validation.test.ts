/**
 * Shared pure result validation (#304): the same field list and field-path
 * errors drive HTTP success parsing and the host strict result codec.
 */
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { ControlClientError, createControlHandler, createMemoryControlClient } from '../src/control/index.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import {
  ResultValidationError,
  validateAgentCollectionPayload,
  validateAgentDetailPayload,
  validateAliasCollectionPayload,
  validateChunkPayload,
  validateChunkPayloadList,
  validateModelCollectionPayload,
  validateModelDetailPayload,
} from '../src/control/client-contract/result-validation.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { TypertCodec } from '@deepseek-ai/dsh-typert-protocol'
import type { AgentResourceIdentity } from '../src/control/index.ts'

const PROJECT = '/validation-proj'
const HOME = '/validation-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const IDENTITY: AgentResourceIdentity = { providerId: 'project-dsh', origin: 'user', agentName: 'alpha' }
const SCOPE = { cwd: PROJECT, projectRoot: PROJECT }

function createCore() {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [join(AGENTS, 'registry.yaml')]: 'models:\n  fast:\n    provider: acme\n    model: chat\n',
      [join(AGENTS, 'alpha', 'alpha.agent.md')]: '---\nname: Alpha\n---\nAlpha body\n',
    },
  })
}

const validAgentDetail = {
  cwd: PROJECT,
  scope: SCOPE,
  entryETag: 'b3s:entry',
  chunks: [{ slot: 0, etag: 'b3s:chunk' }],
  diagnostics: { errors: 0, hints: 1 },
  framing: { kind: 'fenced', opening: '---\n', closing: '---\n' },
  blocks: [{ id: 'prose', kind: 'prose', file: '/p/alpha.agent.md', text: 'body' }],
}

const validModelDetail = {
  cwd: null,
  scope: { cwd: null, projectRoot: null },
  entryETag: null,
  chunks: [],
}

const validChunk = { slot: 0, etag: 'b3s:chunk', text: 'body' }
const validAgentCollection = { cwd: PROJECT, scope: SCOPE, agents: [{ diagnostics: { errors: 0, hints: 0 } }] }
const validModelCollection = { cwd: PROJECT, scope: SCOPE, models: [{}] }
const validAliasCollection = { cwd: PROJECT, scope: SCOPE, aliases: [{}] }

function expectInvalidPath(
  validate: (value: unknown) => unknown,
  value: unknown,
  path: string,
  message?: string,
): void {
  let caught: unknown
  try {
    validate(value)
  } catch (error) {
    caught = error
  }
  expect(caught, path).toBeInstanceOf(ResultValidationError)
  expect((caught as ResultValidationError).path, path).toBe(path)
  if (message !== undefined) expect((caught as Error).message, path).toContain(message)
}

function mutated<T extends object>(value: T, mutate: (draft: Record<string, unknown>) => void): Record<string, unknown> {
  const draft = structuredClone(value) as unknown as Record<string, unknown>
  mutate(draft)
  return draft
}

function encoderOf(codec: TypertCodec): (value: unknown) => unknown {
  if (codec.mode !== 'strict') throw new Error('expected a strict codec')
  const encode = codec.encode
  if (encode === undefined) throw new Error('expected a strict result codec with encode')
  return (value) => encode(value, () => null)
}

describe('shared result validation (#304)', () => {
  it('accepts valid fixtures and returns the same object', () => {
    expect(validateAgentDetailPayload(validAgentDetail, 'agentDetail')).toBe(validAgentDetail)
    expect(validateAgentDetailPayload({ ...validAgentDetail, framing: { kind: 'plain' } }, 'agentDetail')).toBeDefined()
    expect(validateModelDetailPayload(validModelDetail, 'modelDetail')).toBe(validModelDetail)
    expect(validateChunkPayload(validChunk, 'chunk')).toBe(validChunk)
    expect(validateChunkPayloadList([validChunk], 'chunks')).toEqual([validChunk])
    expect(validateAgentCollectionPayload(validAgentCollection, 'listAgents')).toBe(validAgentCollection)
    expect(validateModelCollectionPayload(validModelCollection, 'listModels')).toBe(validModelCollection)
    expect(validateAliasCollectionPayload(validAliasCollection, 'listAliases')).toBe(validAliasCollection)
  })

  it('reports every AgentDetailPayload field path', () => {
    const validate = (value: unknown): unknown => validateAgentDetailPayload(value, 'agentDetail')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.cwd = 7 }), 'agentDetail.cwd')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.scope = null }), 'agentDetail.scope')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.entryETag = null }), 'agentDetail.entryETag')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.chunks = 'no' }), 'agentDetail.chunks')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.chunks = [7] }), 'agentDetail.chunks[0]')
    for (const slot of [-1, 1.5, '0']) {
      expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.chunks = [{ slot, etag: 'b3s:chunk' }] }), 'agentDetail.chunks[0].slot', 'must be a nonnegative integer')
    }
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.chunks = [{ slot: 0, etag: '' }] }), 'agentDetail.chunks[0].etag', 'must be a nonempty string')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.diagnostics = 7 }), 'agentDetail.diagnostics')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.diagnostics = { errors: -1, hints: 0 } }), 'agentDetail.diagnostics.errors', 'must be a nonnegative integer')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.diagnostics = { errors: 0, hints: 1.5 } }), 'agentDetail.diagnostics.hints', 'must be a nonnegative integer')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.framing = null }), 'agentDetail.framing')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.framing = { kind: 'broken' } }), 'agentDetail.framing.kind')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.framing = { kind: 'fenced', opening: '---\n' } }), 'agentDetail.framing')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.framing = { kind: 'fenced', opening: '---\n', closing: 7 } }), 'agentDetail.framing')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.blocks = 'no' }), 'agentDetail.blocks')
    expectInvalidPath(validate, mutated(validAgentDetail, (b) => { b.blocks = [7] }), 'agentDetail.blocks[0]')
    for (const field of ['id', 'kind', 'file', 'text']) {
      expectInvalidPath(
        validate,
        mutated(validAgentDetail, (b) => {
          const block = (b.blocks as Record<string, unknown>[])[0]!
          block[field] = 7
        }),
        'agentDetail.blocks[0]',
        'must carry id/kind/file/text strings',
      )
    }
  })

  it('reports every ModelDetailPayload field path', () => {
    const validate = (value: unknown): unknown => validateModelDetailPayload(value, 'modelDetail')
    expectInvalidPath(validate, mutated(validModelDetail, (b) => { b.cwd = 7 }), 'modelDetail.cwd')
    expectInvalidPath(validate, mutated(validModelDetail, (b) => { b.scope = null }), 'modelDetail.scope')
    expectInvalidPath(validate, mutated(validModelDetail, (b) => { b.entryETag = 7 }), 'modelDetail.entryETag', 'must be a string or null')
    expectInvalidPath(validate, mutated(validModelDetail, (b) => { b.chunks = 'no' }), 'modelDetail.chunks')
    expectInvalidPath(validate, mutated(validModelDetail, (b) => { b.chunks = [{ slot: -1, etag: 'b3s:chunk' }] }), 'modelDetail.chunks[0].slot', 'must be a nonnegative integer')
    expectInvalidPath(validate, mutated(validModelDetail, (b) => { b.chunks = [{ slot: 0, etag: '' }] }), 'modelDetail.chunks[0].etag', 'must be a nonempty string')
  })

  it('reports every ChunkPayload and chunk-list field path', () => {
    const validateChunk = (value: unknown): unknown => validateChunkPayload(value, 'chunk')
    expectInvalidPath(validateChunk, { ...validChunk, slot: -1 }, 'chunk.slot', 'must be a nonnegative integer')
    expectInvalidPath(validateChunk, { ...validChunk, etag: '' }, 'chunk.etag', 'must be a nonempty string')
    expectInvalidPath(validateChunk, { ...validChunk, text: 7 }, 'chunk.text', 'must be a string')
    expectInvalidPath(validateChunk, 7, 'chunk', 'must be an object')

    const validateList = (value: unknown): unknown => validateChunkPayloadList(value, 'chunks')
    expectInvalidPath(validateList, { ...validChunk }, 'chunks', 'must be an array')
    expectInvalidPath(validateList, [{ ...validChunk, slot: 1.5 }], 'chunks[0].slot', 'must be a nonnegative integer')
    expectInvalidPath(validateList, [{ ...validChunk, etag: '' }], 'chunks[0].etag', 'must be a nonempty string')
    expectInvalidPath(validateList, [{ ...validChunk, text: 7 }], 'chunks[0].text', 'must be a string')
  })

  it('reports every read-collection field path', () => {
    const validateAgents = (value: unknown): unknown => validateAgentCollectionPayload(value, 'listAgents')
    expectInvalidPath(validateAgents, mutated(validAgentCollection, (b) => { b.cwd = 7 }), 'listAgents.cwd')
    expectInvalidPath(validateAgents, mutated(validAgentCollection, (b) => { b.scope = null }), 'listAgents.scope')
    expectInvalidPath(validateAgents, mutated(validAgentCollection, (b) => { b.agents = 'no' }), 'listAgents.agents')
    expectInvalidPath(validateAgents, mutated(validAgentCollection, (b) => { b.agents = [7] }), 'listAgents.agents[0]')
    expectInvalidPath(validateAgents, mutated(validAgentCollection, (b) => { b.agents = [{}] }), 'listAgents.agents[0].diagnostics')
    expectInvalidPath(validateAgents, mutated(validAgentCollection, (b) => { b.agents = [{ diagnostics: { errors: -1, hints: 0 } }] }), 'listAgents.agents[0].diagnostics.errors', 'must be a nonnegative integer')
    expectInvalidPath(validateAgents, mutated(validAgentCollection, (b) => { b.agents = [{ diagnostics: { errors: 0, hints: 1.5 } }] }), 'listAgents.agents[0].diagnostics.hints', 'must be a nonnegative integer')

    const validateModels = (value: unknown): unknown => validateModelCollectionPayload(value, 'listModels')
    expectInvalidPath(validateModels, mutated(validModelCollection, (b) => { b.cwd = 7 }), 'listModels.cwd')
    expectInvalidPath(validateModels, mutated(validModelCollection, (b) => { b.scope = null }), 'listModels.scope')
    expectInvalidPath(validateModels, mutated(validModelCollection, (b) => { b.models = 'no' }), 'listModels.models')

    const validateAliases = (value: unknown): unknown => validateAliasCollectionPayload(value, 'listAliases')
    expectInvalidPath(validateAliases, mutated(validAliasCollection, (b) => { b.cwd = 7 }), 'listAliases.cwd')
    expectInvalidPath(validateAliases, mutated(validAliasCollection, (b) => { b.scope = null }), 'listAliases.scope')
    expectInvalidPath(validateAliases, mutated(validAliasCollection, (b) => { b.aliases = 'no' }), 'listAliases.aliases')
  })

  it('rejects the same malformed 200 response and host codec result with the same path error', async () => {
    const valid = await createMemoryControlClient(createCore(), { cwd: PROJECT }).readAgentDetail(IDENTITY)
    const malformed = structuredClone(valid) as unknown as Record<string, unknown>
    malformed.diagnostics = { errors: 0, hints: 1.5 }

    const http = createHttpControlClient({
      baseUrl: 'http://host/agent-atelier',
      fetchImpl: async () => new Response(JSON.stringify(malformed), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
      cwd: PROJECT,
    })
    const httpError = await http.readAgentDetail(IDENTITY).catch((error: unknown) => error)
    expect(httpError).toBeInstanceOf(ControlClientError)
    expect((httpError as ControlClientError).status).toBe(500)
    expect((httpError as ControlClientError).code).toBe('internal')

    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    const descriptor = endpoint.contribution.invocations.find((candidate) => candidate.method === 'agentDetail')
    if (descriptor === undefined) throw new Error('agentDetail descriptor missing')
    const hostError = (() => {
      try {
        encoderOf(descriptor.result)(malformed)
      } catch (error) {
        return error
      }
      throw new Error('expected the host codec to reject the malformed result')
    })()
    expect(hostError).toBeInstanceOf(TypeError)
    expect((hostError as Error).message).toBe('agentDetail.diagnostics.hints must be a nonnegative integer')
    expect((httpError as Error).message).toBe((hostError as Error).message)
  })
})
