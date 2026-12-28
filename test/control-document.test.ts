import { join } from 'node:path'

import { describe, expect, it } from 'vitest'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

import { parseAgentDocument } from '../src/catalog/index.ts'
import {
  ControlClientError,
  createControlCore,
  createControlHandler,
  createMemoryControlClient,
} from '../src/control/index.ts'
import {
  agentDocumentSourceMismatch,
  assembleAgentDocument,
  chunkPayloadOf,
  chunksPayloadOf,
  composeAgentDocument,
  DocumentContractError,
} from '../src/control/document/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/wire.ts'
import { createControlFixture } from './support/control-fixture.ts'
import { TEST_DIGESTS } from './support/digests.ts'

import type { ControlFileSystem } from '../src/catalog/ports.ts'
import type {
  AgentDefinition,
  AgentDiagnostic,
  AgentRegistry,
  AliasRegistry,
  ModelDefinition,
  PromptChunkDigest,
  PromptDigests,
} from '../src/contract/index.ts'

const PROJECT = '/doc-proj'
const HOME = '/doc-home'
const DOC_PATH = join(PROJECT, '.dsh', 'agents', 'alpha', 'alpha.agent.md')
const GOLDEN_EMPTY = {
  entryETag: 'b3s:goeO2KSA7kF3VjaCDgWpNMpcdHIjymQwZljuWYLmwic',
  chunkEtag: 'b3s:rxNJufX5oaagQE3qNtzJSZvLJcmtwRK3zJqTyuQfMmI',
} as const
const GOLDEN_HELLO = {
  entryETag: 'b3s:D3m_f0HhC4c-DyS3ARWbSVEDeWdSnRjcrMk5Ko-_UWM',
  chunkEtag: 'b3s:6o8WPbOGgpJeRJHF5Y1Ls1Bu-MFOt4qG6QjFYkpnIA8',
} as const

function definition(overrides: Partial<AgentDefinition> = {}): AgentDefinition {
  return {
    agentName: 'alpha',
    name: 'Alpha',
    description: '',
    body: 'body',
    digests: TEST_DIGESTS,
    source: 'project-dsh',
    origin: 'user',
    providerId: 'project-dsh',
    extra: {},
    path: DOC_PATH,
    ...overrides,
  }
}

function modelDefinition(overrides: Partial<ModelDefinition> = {}): ModelDefinition {
  return {
    modelName: 'chat',
    provider: 'openai',
    model: 'gpt-5',
    available: true,
    source: 'project-dsh',
    path: join(PROJECT, '.dsh', 'agents', 'registry.yaml'),
    ...overrides,
  }
}

interface FakeRegistriesOptions {
  readonly agents?: readonly AgentDefinition[] | undefined
  readonly models?: readonly ModelDefinition[] | undefined
  readonly fileText?: string | undefined
}

function fakeCore(options: FakeRegistriesOptions) {
  const calls = {
    list: 0,
    diagnostics: 0,
    snapshot: 0,
    fileReads: 0,
    agentInvalidated: [] as (string | undefined)[],
    aliasInvalidated: [] as (string | undefined)[],
  }
  const agentRegistry: AgentRegistry = {
    async list(): Promise<readonly AgentDefinition[]> {
      calls.list += 1
      return options.agents ?? []
    },
    async get(agentName: string): Promise<AgentDefinition | undefined> {
      return (options.agents ?? []).find((candidate) => candidate.agentName === agentName)
    },
    async diagnostics(): Promise<readonly AgentDiagnostic[]> {
      calls.diagnostics += 1
      return []
    },
    invalidate(key?: string): void {
      calls.agentInvalidated.push(key)
    },
  }
  const aliasRegistry: AliasRegistry = {
    async snapshot() {
      calls.snapshot += 1
      return { models: options.models ?? [], aliases: [] }
    },
    async layers() {
      return []
    },
    async getAlias() {
      return undefined
    },
    async getModel() {
      return undefined
    },
    async diagnostics() {
      return []
    },
    invalidate(key?: string): void {
      calls.aliasInvalidated.push(key)
    },
  }
  const fileSystem: ControlFileSystem = {
    async readTextFile() {
      calls.fileReads += 1
      return options.fileText
    },
    async ensureDirectory() {},
    async writeNewFile() {
      throw new Error('unused')
    },
    async renameFile() {},
    async removeFile() {},
  }
  const core = createControlCore({
    agentRegistry,
    aliasRegistry,
    fileSystem,
    resolveProjectRoot: () => PROJECT,
    resolveDshHome: () => HOME,
  })
  return { core, calls }
}

function chunkDigest(slot: number, etag = 'b3s:chunk'): PromptChunkDigest {
  return { slot, etag }
}

function digestsOf(chunks: readonly PromptChunkDigest[]): PromptDigests {
  return { entryETag: 'b3s:entry', chunks }
}

describe('document composition contracts', () => {
  it('reassembles blocks to the original bytes and trims to the definition body', () => {
    const cases: readonly { readonly baseText: string; readonly body: string }[] = [
      { baseText: '---\nname: Alpha\n---\n  Alpha body  \n', body: 'Alpha body' },
      { baseText: 'plain prose\n', body: 'plain prose' },
      { baseText: '---\r\nname: Alpha\r\n---\r\nbody\r\n', body: 'body' },
      { baseText: '---\nname: Empty\n---\n', body: '' },
    ]
    for (const { baseText, body } of cases) {
      const doc = composeAgentDocument(definition({ body }), baseText)
      const frontmatter = doc.blocks.find((block) => block.id === 'frontmatter')
      const prose = doc.blocks.find((block) => block.id === 'prose')
      const reassembled = doc.framing.kind === 'fenced'
        ? doc.framing.opening + (frontmatter?.text ?? '') + doc.framing.closing + (prose?.text ?? '')
        : (prose?.text ?? '')
      expect(reassembled).toBe(baseText)
      expect(assembleAgentDocument(doc, doc.frontmatterText, doc.bodyText)).toBe(baseText)
      expect(parseAgentDocument(reassembled).body).toBe(definition({ body }).body)
      expect(parseAgentDocument(reassembled).body).toBe(body)
    }
  })

  it('detects payload mismatches, parse problems and unterminated fences', () => {
    const base = definition({ body: 'body' })
    expect(agentDocumentSourceMismatch('---\nname: Alpha\n---\nbody\n', base)).toBeUndefined()
    expect(agentDocumentSourceMismatch('---\nname: Alpha\n---\nother\n', base)).toEqual({
      kind: 'payload-mismatch',
      expected: 'body',
      actual: 'other',
    })
    expect(agentDocumentSourceMismatch('---\nname: "oops\n---\nbody\n', base)).toMatchObject({ kind: 'parse-problems' })
    expect(agentDocumentSourceMismatch('---\nname: Alpha', base)).toEqual({ kind: 'unterminated-fence' })
  })
})

describe('document single-slot chunk contracts', () => {
  it('maps the one v1 slot to a payload with the same slot, etag and text', () => {
    const digests = [chunkDigest(0, 'b3s:single')]
    expect(chunksPayloadOf(digests, 'hello')).toEqual([{ slot: 0, etag: 'b3s:single', text: 'hello' }])
    expect(chunksPayloadOf(digests, '')).toEqual([{ slot: 0, etag: 'b3s:single', text: '' }])
    expect(chunkPayloadOf(digests, 'hello', 0)).toEqual({ slot: 0, etag: 'b3s:single', text: 'hello' })
    expect(chunkPayloadOf(digests, 'hello', 1)).toBeUndefined()
  })

  it.each([
    ['an empty summary', []],
    ['a multi-slot summary', [chunkDigest(0, 'b3s:a'), chunkDigest(1, 'b3s:b')]],
    ['a duplicate-slot summary', [chunkDigest(0, 'b3s:a'), chunkDigest(0, 'b3s:b')]],
    ['a non-zero slot', [chunkDigest(1, 'b3s:a')]],
  ] as const)('rejects %s as an internal document contract error', (_label, chunks) => {
    expect(() => chunksPayloadOf(chunks, 'hello')).toThrow(DocumentContractError)
    expect(() => chunkPayloadOf(chunks, 'hello', 0)).toThrow(DocumentContractError)
  })
})

describe('agent detail same-source reads', () => {
  it('invalidates once, retries the whole same-generation read and returns consistent blocks and chunks', async () => {
    const oldText = '---\nname: Alpha\n---\nold body\n'
    const newText = '---\nname: Alpha\n---\nhello\n'
    const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, docText: oldText })
    const core = fixture.createCore()
    const before = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(before.blocks.find((block) => block.id === 'prose')?.text).toBe('old body\n')

    core.files.set(fixture.docPath, newText)
    const detail = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(detail.blocks).toEqual([
      { id: 'frontmatter', kind: 'frontmatter', file: fixture.docPath, text: 'name: Alpha\n' },
      { id: 'prose', kind: 'prose', file: fixture.docPath, text: 'hello\n' },
    ])
    expect(detail.framing).toEqual({ kind: 'fenced', opening: '---\n', closing: '---\n' })
    const [frontmatter, prose] = detail.blocks
    expect(detail.framing.kind === 'fenced'
      ? detail.framing.opening + (frontmatter?.text ?? '') + detail.framing.closing + (prose?.text ?? '')
      : (prose?.text ?? '')).toBe(newText)
    expect(parseAgentDocument(newText).body).toBe('hello')
    expect(detail.entryETag).toBe(GOLDEN_HELLO.entryETag)
    expect(detail.chunks).toEqual([{ slot: 0, etag: GOLDEN_HELLO.chunkEtag }])

    expect(await core.agentChunks('project-dsh', 'user', 'alpha', { cwd: PROJECT })).toEqual([
      { slot: 0, etag: GOLDEN_HELLO.chunkEtag, text: 'hello' },
    ])
    expect(await core.agentChunk('project-dsh', 'user', 'alpha', 0, { cwd: PROJECT })).toEqual({
      slot: 0,
      etag: GOLDEN_HELLO.chunkEtag,
      text: 'hello',
    })
  })

  it('retries in the user-global scope when the project root is null', async () => {
    const oldText = '---\nname: Beta\n---\nold body\n'
    const newText = '---\nname: Beta\n---\nhello\n'
    const userDoc = join(HOME, 'agents', 'beta', 'beta.agent.md')
    const fixture = createControlFixture({
      projectRoot: PROJECT,
      dshHome: HOME,
      extraFiles: { [userDoc]: oldText },
    })
    const core = fixture.createCore()
    await core.agentDetail('user-dsh', 'user', 'beta', { cwd: null })
    core.files.set(userDoc, newText)
    const detail = await core.agentDetail('user-dsh', 'user', 'beta', { cwd: null })
    expect(detail.blocks.find((block) => block.id === 'prose')?.text).toBe('hello\n')
    expect(detail.entryETag).toBe(GOLDEN_HELLO.entryETag)
  })

  it('throws an explicit internal error after one failed retry with no second retry or partial answer', async () => {
    const stale = definition({ body: 'registered body', digests: digestsOf([chunkDigest(0)]) })
    const raw = '---\nname: Alpha\n---\ndisk body\n'
    const fake = fakeCore({ agents: [stale], fileText: raw })
    const error = await fake.core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT }).catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(DocumentContractError)
    expect(error instanceof Error && error.message).toMatch(/source mismatch/)
    expect(fake.calls.list).toBe(2)
    expect(fake.calls.diagnostics).toBe(2)
    expect(fake.calls.snapshot).toBe(2)
    expect(fake.calls.fileReads).toBe(2)
    expect(fake.calls.agentInvalidated).toEqual([PROJECT])
    expect(fake.calls.aliasInvalidated).toEqual([PROJECT])
  })

  it('invalidates the user-global key when projectRoot is null and the retry still mismatches', async () => {
    const stale = definition({ agentName: 'beta', name: 'Beta', providerId: 'user-dsh', source: 'user-dsh', body: 'registered body' })
    const raw = '---\nname: Beta\n---\ndisk body\n'
    const fake = fakeCore({ agents: [stale], fileText: raw })
    await expect(fake.core.agentDetail('user-dsh', 'user', 'beta', { cwd: null })).rejects.toBeInstanceOf(DocumentContractError)
    expect(fake.calls.agentInvalidated).toEqual([''])
    expect(fake.calls.aliasInvalidated).toEqual([''])
  })

  it('maps the persistent mismatch to 500 internal across memory, HTTP and RPC faces', async () => {
    const stale = definition({ body: 'registered body' })
    const raw = '---\nname: Alpha\n---\ndisk body\n'
    const fake = fakeCore({ agents: [stale], fileText: raw })
    const memory = createMemoryControlClient(fake.core, { cwd: PROJECT })
    const memoryFailure = await memory.readAgentDetail({ providerId: 'project-dsh', origin: 'user', agentName: 'alpha' }).catch((failure: unknown) => failure)
    expect(memoryFailure).toBeInstanceOf(ControlClientError)
    expect(memoryFailure).toMatchObject({ status: 500, code: 'internal' })

    const http = await dispatchControlRequest({
      control: fake.core,
      method: 'GET',
      pathname: '/agent-atelier/agents/project-dsh/user/alpha',
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      bodyText: null,
      scanId: 1,
    })
    expect(http.status).toBe(500)
    expect((http.body as { error?: { code?: string } }).error?.code).toBe('internal')

    const service = createHostEndpoint(createControlHandler({ core: fake.core })).service
    const rpcFailure = await service.agentDetail('project-dsh', 'user', 'alpha', PROJECT).catch((failure: unknown) => failure)
    expect(remoteErrorOf(rpcFailure)?.code).toBe('agent-atelier/internal')
  })

  it('concurrent detail reads after an external edit all converge on the same new generation', async () => {
    const oldText = '---\nname: Alpha\n---\nold body\n'
    const newText = '---\nname: Alpha\n---\nhello\n'
    const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, docText: oldText })
    const core = fixture.createCore()
    await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    core.files.set(fixture.docPath, newText)
    const details = await Promise.all([
      core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT }),
      core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT }),
      core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT }),
    ])
    expect(details[1]).toEqual(details[0])
    expect(details[2]).toEqual(details[0])
    expect(details[0]?.blocks.find((block) => block.id === 'prose')?.text).toBe('hello\n')
    expect(details[0]?.entryETag).toBe(GOLDEN_HELLO.entryETag)
    expect(details[0]?.chunks).toEqual([{ slot: 0, etag: GOLDEN_HELLO.chunkEtag }])
  })

  it.each([
    ['parse problems', '---\nname: "unterminated\n---\nhello\n', /frontmatter problems/],
    ['an unterminated fence', '---\nname: Alpha', /unterminated frontmatter fence/],
  ] as const)('retries once and throws an explicit internal mismatch for %s', async (_label, raw, message) => {
    const stale = definition({ body: 'hello', digests: digestsOf([chunkDigest(0)]) })
    const fake = fakeCore({ agents: [stale], fileText: raw })
    const error = await fake.core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT }).catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(DocumentContractError)
    expect(error instanceof Error && error.message).toMatch(message)
    expect(fake.calls).toMatchObject({ list: 2, diagnostics: 2, snapshot: 2, fileReads: 2 })
    expect(fake.calls.agentInvalidated).toEqual([PROJECT])
  })

  it('keeps the frontmatter-metadata lag boundary when only frontmatter changed and payload is unchanged', async () => {
    const firstText = '---\nname: Alpha\ndescription: first\n---\nhello\n'
    const secondText = '---\nname: Alpha\ndescription: second\n---\nhello\n'
    const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, docText: firstText })
    const core = fixture.createCore()
    const before = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(before.description).toBe('first')
    core.files.set(fixture.docPath, secondText)
    const after = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(after.blocks).toEqual([
      { id: 'frontmatter', kind: 'frontmatter', file: fixture.docPath, text: 'name: Alpha\ndescription: second\n' },
      { id: 'prose', kind: 'prose', file: fixture.docPath, text: 'hello\n' },
    ])
    // The blocks are read fresh, while the same-generation metadata/digest index
    // stays at the previous registry generation until an explicit invalidate.
    expect(after.description).toBe('first')
    expect(after.entryETag).toBe(before.entryETag)
    expect(after.chunks).toEqual(before.chunks)
  })

  it('chunk-only reads keep the cached generation until the next detail check refreshes it', async () => {
    const oldText = '---\nname: Alpha\n---\nold body\n'
    const newText = '---\nname: Alpha\n---\nhello\n'
    const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, docText: oldText })
    const core = fixture.createCore()
    await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    core.files.set(fixture.docPath, newText)

    const staleChunks = await core.agentChunks('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(staleChunks).toEqual([{ slot: 0, etag: expect.any(String), text: 'old body' }])

    const detail = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(detail.entryETag).toBe(GOLDEN_HELLO.entryETag)
    expect(await core.agentChunks('project-dsh', 'user', 'alpha', { cwd: PROJECT })).toEqual([
      { slot: 0, etag: GOLDEN_HELLO.chunkEtag, text: 'hello' },
    ])
  })
})

describe('single-slot chunk reads across the control faces', () => {
  it('serves an empty agent body as one 0-byte slot 0 chunk and keeps unknown slots at 404', async () => {
    const fixture = createControlFixture({
      projectRoot: PROJECT,
      dshHome: HOME,
      docText: '---\nname: Alpha\n---\n',
    })
    const core = fixture.createCore()
    const detail = await core.agentDetail('project-dsh', 'user', 'alpha', { cwd: PROJECT })
    expect(detail.entryETag).toBe(GOLDEN_EMPTY.entryETag)
    expect(detail.chunks).toEqual([{ slot: 0, etag: GOLDEN_EMPTY.chunkEtag }])
    expect(await core.agentChunks('project-dsh', 'user', 'alpha', { cwd: PROJECT })).toEqual([
      { slot: 0, etag: GOLDEN_EMPTY.chunkEtag, text: '' },
    ])
    expect(await core.agentChunk('project-dsh', 'user', 'alpha', 0, { cwd: PROJECT })).toEqual({
      slot: 0,
      etag: GOLDEN_EMPTY.chunkEtag,
      text: '',
    })
    await expect(core.agentChunk('project-dsh', 'user', 'alpha', 1, { cwd: PROJECT })).rejects.toMatchObject({ name: 'ResourceNotFoundError' })
  })

  it('serves model chunk text and etag from the same slot and handles missing or empty sysPrompt', async () => {
    const fixture = createControlFixture({
      projectRoot: PROJECT,
      dshHome: HOME,
      registryText: [
        'models:',
        '  chat:',
        '    provider: openai',
        '    model: gpt-5',
        '    sysPrompt: hello',
        '  empty:',
        '    provider: openai',
        '    model: gpt-4o-mini',
        '    sysPrompt: ""',
        '  none:',
        '    provider: vendor',
        '    model: retired',
      ].join('\n'),
    })
    const core = fixture.createCore()
    const detail = await core.modelDetail('chat', { cwd: PROJECT })
    expect(detail.entryETag).toBe(GOLDEN_HELLO.entryETag)
    expect(detail.chunks).toEqual([{ slot: 0, etag: GOLDEN_HELLO.chunkEtag }])
    expect(await core.modelChunks('chat', { cwd: PROJECT })).toEqual([
      { slot: 0, etag: GOLDEN_HELLO.chunkEtag, text: 'hello' },
    ])
    expect(await core.modelChunk('chat', 0, { cwd: PROJECT })).toEqual({
      slot: 0,
      etag: GOLDEN_HELLO.chunkEtag,
      text: 'hello',
    })
    await expect(core.modelChunk('chat', 1, { cwd: PROJECT })).rejects.toMatchObject({ name: 'ResourceNotFoundError' })

    for (const name of ['empty', 'none']) {
      const modelDetail = await core.modelDetail(name, { cwd: PROJECT })
      expect(modelDetail.entryETag).toBeNull()
      expect(modelDetail.chunks).toEqual([])
      expect(await core.modelChunks(name, { cwd: PROJECT })).toEqual([])
      await expect(core.modelChunk(name, 0, { cwd: PROJECT })).rejects.toMatchObject({ name: 'ResourceNotFoundError' })
    }
  })

  it.each([
    ['an empty summary', []],
    ['a multi-slot summary', [chunkDigest(0, 'b3s:a'), chunkDigest(1, 'b3s:b')]],
    ['a non-zero slot', [chunkDigest(2, 'b3s:a')]],
  ] as const)('throws 500 internal for a malformed agent digest shape (%s)', async (_label, chunks) => {
    const agent = definition({ body: 'hello', digests: digestsOf(chunks) })
    const fake = fakeCore({ agents: [agent], fileText: '---\nname: Alpha\n---\nhello\n' })
    await expect(fake.core.agentChunks('project-dsh', 'user', 'alpha', { cwd: PROJECT })).rejects.toBeInstanceOf(DocumentContractError)
    await expect(fake.core.agentChunk('project-dsh', 'user', 'alpha', 0, { cwd: PROJECT })).rejects.toBeInstanceOf(DocumentContractError)

    const http = await dispatchControlRequest({
      control: fake.core,
      method: 'GET',
      pathname: '/agent-atelier/agents/project-dsh/user/alpha/chunks',
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      bodyText: null,
      scanId: 1,
    })
    expect(http.status).toBe(500)
    expect((http.body as { error?: { code?: string } }).error?.code).toBe('internal')

    const slotHttp = await dispatchControlRequest({
      control: fake.core,
      method: 'GET',
      pathname: '/agent-atelier/agents/project-dsh/user/alpha/chunks/0',
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      bodyText: null,
      scanId: 1,
    })
    expect(slotHttp.status).toBe(500)
    expect((slotHttp.body as { error?: { code?: string } }).error?.code).toBe('internal')

    const service = createHostEndpoint(createControlHandler({ core: fake.core })).service
    const rpcFailure = await service.agentChunks('project-dsh', 'user', 'alpha', PROJECT).catch((failure: unknown) => failure)
    expect(remoteErrorOf(rpcFailure)?.code).toBe('agent-atelier/internal')
  })

  it.each([
    ['an empty summary', []],
    ['a multi-slot summary', [chunkDigest(0, 'b3s:a'), chunkDigest(1, 'b3s:b')]],
    ['a non-zero slot', [chunkDigest(3, 'b3s:a')]],
  ] as const)('throws 500 internal for a malformed model digest shape (%s)', async (_label, chunks) => {
    const model = modelDefinition({ sysPrompt: 'hello', digests: digestsOf(chunks) })
    const fake = fakeCore({ models: [model] })
    await expect(fake.core.modelChunks('chat', { cwd: PROJECT })).rejects.toBeInstanceOf(DocumentContractError)
    await expect(fake.core.modelChunk('chat', 0, { cwd: PROJECT })).rejects.toBeInstanceOf(DocumentContractError)

    const http = await dispatchControlRequest({
      control: fake.core,
      method: 'GET',
      pathname: '/agent-atelier/models/chat/chunks',
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      bodyText: null,
      scanId: 1,
    })
    expect(http.status).toBe(500)
    expect((http.body as { error?: { code?: string } }).error?.code).toBe('internal')

    const service = createHostEndpoint(createControlHandler({ core: fake.core })).service
    const rpcFailure = await service.modelChunk('chat', 0, PROJECT).catch((failure: unknown) => failure)
    expect(remoteErrorOf(rpcFailure)?.code).toBe('agent-atelier/internal')
  })
})
