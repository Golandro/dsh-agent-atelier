import { join } from 'node:path'
import { Buffer } from 'node:buffer'

import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

import { AGENT_CONTROL_SERVICE } from '../src/contract/index.ts'
import {
  EndpointUnavailableError,
  UnknownAgentError,
  createControlHandler,
} from '../src/control/index.ts'
import {
  AGENT_ENDPOINT_SERVICE,
  ENDPOINT_NAMESPACE,
  ENDPOINT_PACKAGE,
  buildInvocationDescriptor,
  createHostEndpoint,
} from '../src/dsh/host/endpoint.ts'
import { applyUiHost } from '../src/dsh/host/ui-host.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { InvocationDescriptor, TypertCodec } from '@deepseek-ai/dsh-typert-protocol'
import type {
  ControlPreviewRequest,
  ControlPreviewPort,
  ControlCore,
  DocumentEdit,
  RegistryEdit,
  WriteFailureCode,
  WriteReport,
} from '../src/control/index.ts'
import type {
  HostEndpointContribution,
  HostEndpointService,
} from '../src/dsh/host/endpoint.ts'
import type { InMemoryControlOptions } from './support/memory.ts'
import type { PromptPreviewResponse } from '../src/contract/index.ts'
import { PROMPT_PREVIEW_SIDE_EFFECTS } from '../src/contract/index.ts'
import { emptyPromptSegments } from '../src/assembly/index.ts'

const PROJECT = '/endpoint-proj'
const HOME = '/endpoint-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const REGISTRY = join(AGENTS, 'registry.yaml')
const DOC = join(AGENTS, 'alpha', 'alpha.agent.md')

const REGISTRY_TEXT = [
  'models:',
  '  chat:',
  '    provider: openai',
  '    model: gpt-5',
  '  off:',
  '    provider: vendor',
  '    model: retired',
  '    available: false',
  'aliases:',
  '  smart: [chat]',
].join('\n')

const DOC_TEXT = '---\nname: Alpha\ndescription: first\nmodelOrder: [smart]\n---\nAlpha body\n'

function createCore(overrides: Partial<InMemoryControlOptions> = {}) {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [REGISTRY]: REGISTRY_TEXT,
      [DOC]: DOC_TEXT,
    },
    ...overrides,
  })
}

const DESCRIPTION_EDIT: DocumentEdit = {
  kind: 'setFrontmatterField',
  agentName: 'alpha',
  field: 'description',
  value: 'second',
}

const AVAILABLE_EDIT: RegistryEdit = { kind: 'setAvailable', modelName: 'chat', available: false }

function descriptorOf(contribution: { readonly invocations: readonly InvocationDescriptor[] }, method: string): InvocationDescriptor {
  const descriptor = contribution.invocations.find((candidate) => candidate.method === method)
  if (descriptor === undefined) throw new Error(`no descriptor for ${method}`)
  return descriptor
}

function parserOf(codec: TypertCodec): (value: unknown) => unknown {
  if (codec.mode !== 'strict') throw new Error('expected a strict codec')
  return codec.create().parse
}

function encoderOf(codec: TypertCodec): (value: unknown) => unknown {
  if (codec.mode !== 'strict') throw new Error('expected a strict codec')
  const encode = codec.encode
  if (encode === undefined) throw new Error('expected a strict result codec with encode')
  return (value) => encode(value, () => null)
}

function parameterCodec(descriptor: InvocationDescriptor, name: string): TypertCodec {
  const parameter = descriptor.parameters.find((candidate) => candidate.name === name)
  if (parameter === undefined) throw new Error(`no parameter ${name}`)
  return parameter.codec
}

async function invoke(
  service: unknown,
  descriptor: InvocationDescriptor,
  args: Readonly<Record<string, unknown>>,
  signal: AbortSignal = new AbortController().signal,
): Promise<unknown> {
  const values: unknown[] = descriptor.parameters.map((parameter) => {
    if (!Object.hasOwn(args, parameter.wire)) {
      if (parameter.acceptsUndefined === true) return undefined
      throw new Error(`missing test argument ${parameter.wire}`)
    }
    const raw = args[parameter.wire]
    return parameter.codec.mode === 'strict' ? parameter.codec.create().parse(raw) : raw
  })
  if (descriptor.cancellation !== undefined) values.push(signal)
  const method = (service as Record<string, unknown>)[descriptor.implementation ?? descriptor.method]
  if (typeof method !== 'function') throw new Error(`no method ${descriptor.method}`)
  return await (method as (...callArgs: unknown[]) => Promise<unknown>).apply(service, values)
}

async function remoteFailureOf(promise: Promise<unknown>): Promise<{ readonly code: string; readonly message: string; readonly details: Record<string, unknown> }> {
  try {
    await promise
  } catch (error) {
    const failure = remoteErrorOf(error)
    if (failure === undefined) throw error
    return failure as unknown as { readonly code: string; readonly message: string; readonly details: Record<string, unknown> }
  }
  throw new Error('expected a rejected RemoteError')
}

function previewResponse(scanId: number): PromptPreviewResponse {
  return {
    cwd: null,
    scanId,
    assembledAt: '2026-01-01T00:00:00.000Z',
    ledger: [],
    segments: emptyPromptSegments(),
    sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS,
    notes: [],
  }
}

describe('control handler (host-agnostic seam)', () => {
  it('emits stable content manifest tokens for reads; invalidate only clears caches', async () => {
    const core = createCore()
    let scan = 0
    const handler = createControlHandler({ core, nextScanId: () => ++scan })

    const first = await handler.state(PROJECT, { scanId: 1 })
    const second = await handler.state(PROJECT, { scanId: 2 })
    expect(first.etag).toMatch(/^b3s:[A-Za-z0-9_-]{43}$/u)
    expect(first.etag).toBe(second.etag)
    expect(first.value).toEqual({
      cwd: PROJECT,
      scope: { cwd: PROJECT, projectRoot: PROJECT },
    })
    expect(second.value).toEqual(first.value)

    const otherScope = await handler.state('relative/path', { scanId: 3 })
    expect(otherScope.value.cwd).toBeNull()
    expect(otherScope.etag).not.toBe(first.etag)

    const view = { space: 'merged' as const, kind: 'model' as const }
    const firstView = await handler.registryView(view, PROJECT, { scanId: 4 })
    const secondView = await handler.registryView(view, PROJECT, { scanId: 5 })
    expect(firstView.etag).toBe(secondView.etag)
    expect(firstView.etag).toMatch(/^b3s:[A-Za-z0-9_-]{43}$/u)
    expect(firstView.etag).not.toBe(first.etag)
    const otherView = await handler.registryView({ ...view, kind: 'alias' }, PROJECT, { scanId: 6 })
    expect(otherView.etag).not.toBe(firstView.etag)

    const firstLineage = await handler.promptLineage(PROJECT, { scanId: 10 })
    const secondLineage = await handler.promptLineage(PROJECT, { scanId: 11 })
    expect(firstLineage.etag).toMatch(/^b3s:[A-Za-z0-9_-]{43}$/u)
    expect(firstLineage.etag).toBe(secondLineage.etag)
    expect(firstLineage.value.cwd).toBe(PROJECT)
    expect(firstLineage.value.models.map((model) => model.name)).toContain('chat')
    expect(firstLineage.etag).not.toBe(first.etag)
    expect(firstLineage.etag).not.toBe(firstView.etag)

    const invalidated = await handler.invalidate(PROJECT, { scanId: 7 })
    expect(invalidated).toEqual({ ok: true, scanId: 7 })
    const afterState = await handler.state(PROJECT, { scanId: 8 })
    const afterView = await handler.registryView(view, PROJECT, { scanId: 9 })
    const afterLineage = await handler.promptLineage(PROJECT, { scanId: 12 })
    expect(afterState.etag).toBe(first.etag)
    expect(afterView.etag).toBe(firstView.etag)
    expect(afterLineage.etag).toBe(firstLineage.etag)
  })

  it('changes content tokens on a successful write, not on rejected/failed writes or invalidate', async () => {
    const core = createCore()
    const handler = createControlHandler({ core })
    const before = (await handler.state(PROJECT)).etag
    const beforeLineage = (await handler.promptLineage(PROJECT)).etag

    const committed = await handler.commit([DESCRIPTION_EDIT], PROJECT)
    expect(committed.kind).toBe('report')
    if (committed.kind !== 'report') throw new Error('expected a report')
    expect(committed.report.results).toEqual([{ ok: true, file: DOC }])
    const afterCommit = (await handler.state(PROJECT)).etag
    expect(afterCommit).toBe(before)
    const afterCommitLineage = (await handler.promptLineage(PROJECT)).etag
    // The document description is not part of the prompt-lineage projection.
    expect(afterCommitLineage).toBe(beforeLineage)

    const rejected = await handler.commit([{ ...DESCRIPTION_EDIT, agentName: 'ghost' }], PROJECT)
    expect(rejected.kind).toBe('plan-rejected')
    expect((await handler.state(PROJECT)).etag).toBe(afterCommit)
    expect((await handler.promptLineage(PROJECT)).etag).toBe(afterCommitLineage)

    const registry = await handler.registry(AVAILABLE_EDIT, PROJECT)
    expect(registry.cwd).toBe(PROJECT)
    expect(registry.report.results[0]).toMatchObject({ ok: true })
    const afterRegistry = (await handler.state(PROJECT)).etag
    expect(afterRegistry).toBe(afterCommit)
    const afterRegistryLineage = (await handler.promptLineage(PROJECT)).etag
    expect(afterRegistryLineage).not.toBe(afterCommitLineage)

    await handler.invalidate(PROJECT)
    expect((await handler.promptLineage(PROJECT)).etag).toBe(afterRegistryLineage)

    const failingCore: ControlCore = {
      ...createCore(),
      async commit() {
        return { results: [{ ok: false, file: DOC, code: 'conflict', message: 'file changed on disk' }], digests: [] }
      },
      async applyRegistryEdit() {
        return { results: [{ ok: false, file: REGISTRY, code: 'not-found', message: 'no such model' }], digests: [] }
      },
    }
    const failing = createControlHandler({ core: failingCore })
    const stable = (await failing.state(PROJECT)).etag
    const stableLineage = (await failing.promptLineage(PROJECT)).etag
    const failedCommit = await failing.commit([DESCRIPTION_EDIT], PROJECT)
    expect(failedCommit.kind).toBe('report')
    const failedRegistry = await failing.registry(AVAILABLE_EDIT, PROJECT)
    expect(failedRegistry.report.results[0]).toMatchObject({ ok: false })
    expect((await failing.state(PROJECT)).etag).toBe(stable)
    expect((await failing.promptLineage(PROJECT)).etag).toBe(stableLineage)
  })

  it('keeps soft cwd normalization, domain errors and commit rejections as data', async () => {
    const core = createCore()
    const handler = createControlHandler({ core })

    const malformed = await handler.state('relative/path')
    const missing = await handler.state(undefined)
    expect(malformed.value.cwd).toBeNull()
    expect(missing.value.cwd).toBeNull()
    expect(malformed.etag).toBe(missing.etag)

    await expect(handler.compose('ghost', PROJECT)).rejects.toBeInstanceOf(UnknownAgentError)
    const rejected = await handler.commit([{ ...DESCRIPTION_EDIT, agentName: 'ghost' }], PROJECT)
    expect(rejected.kind).toBe('plan-rejected')
    if (rejected.kind !== 'plan-rejected') throw new Error('expected a rejected plan')
    expect(rejected.rejections[0]?.code).toBe('unknown-agent')

    await expect(handler.promptPreview('alpha', PROJECT)).rejects.toBeInstanceOf(EndpointUnavailableError)

    const controller = new AbortController()
    controller.abort()
    await expect(handler.state(PROJECT, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('handles the preview port with normalized cwd, shared scan ids and per-call override', async () => {
    const core = createCore()
    const seen: ControlPreviewRequest[] = []
    const port: ControlPreviewPort = {
      async preview(request) {
        seen.push(request)
        return previewResponse(request.scanId)
      },
    }
    let scan = 0
    const handler = createControlHandler({ core, preview: port, nextScanId: () => ++scan })
    const state = await handler.state(PROJECT)
    expect(Object.keys(state.value).sort()).toEqual(['cwd', 'scope'])
    expect(state.etag).toMatch(/^b3s:/u)
    const response = await handler.promptPreview('alpha', 'relative/path')
    // `/state` no longer consumes a scan id; only invalidate / prompt-preview do.
    expect(response.scanId).toBe(1)
    expect(seen[0]).toMatchObject({ agentName: 'alpha', cwd: null, scanId: 1 })

    const override: ControlPreviewPort = {
      async preview(request) {
        seen.push(request)
        return previewResponse(77)
      },
    }
    const overridden = await handler.promptPreview('alpha', PROJECT, { scanId: 88, preview: override })
    expect(overridden.scanId).toBe(77)
    expect(seen[1]).toMatchObject({ cwd: PROJECT, scanId: 88 })
  })
})

describe('host endpoint factory', () => {
  it('binds the handwritten typertRemote binding and strict descriptors', () => {
    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    expect(endpoint.packageName).toBe(ENDPOINT_PACKAGE)
    expect(endpoint.namespace).toBe(ENDPOINT_NAMESPACE)
    expect(endpoint.serviceKey).toBe(AGENT_ENDPOINT_SERVICE)
    expect(endpoint.contribution.package).toBe(ENDPOINT_PACKAGE)
    expect(endpoint.contribution.face).toBe('host')
    expect(endpoint.contribution.schemas).toEqual([])
    expect(endpoint.contribution.model).toEqual({ services: [], events: [], objects: [] })

    const binding = endpoint.service.typertRemote
    expect(binding.service).toBe(endpoint.service)
    expect(binding.serviceKey).toBe(AGENT_ENDPOINT_SERVICE)
    expect(binding.namespace).toBe(ENDPOINT_NAMESPACE)
    expect(Object.keys(binding).sort()).toEqual(['namespace', 'service', 'serviceKey'])
    expect(Object.isFrozen(binding)).toBe(true)

    const invocations = endpoint.contribution.invocations
    expect(invocations.map((descriptor) => descriptor.method)).toEqual([
      'snapshot',
      'registryView',
      'compose',
      'chain',
      'plan',
      'commit',
      'applyRegistryEdit',
      'invalidate',
      'promptPreview',
      'promptLineage',
      'listAgents',
      'listModels',
      'listAliases',
      'agentDetail',
      'modelDetail',
      'agentChunk',
      'modelChunk',
      'agentChunks',
      'modelChunks',
      'findings',
      'assemblies',
      'registryLayers',
      'planAgentWrite',
      'applyAgentWrite',
      'planModelWrite',
      'applyModelWrite',
      'planAliasWrite',
      'applyAliasWrite',
      'planGroupSelection',
      'applyGroupSelection',
      'applyGroupAvailability',
      'agentChainReport',
      'agentPromptPreview',
    ])
    const expectedParameters: Readonly<Record<string, readonly string[]>> = {
      snapshot: ['cwd'],
      registryView: ['space', 'kind', 'text', 'onlyIssues', 'sort', 'direction', 'cwd'],
      compose: ['agentName', 'cwd'],
      chain: ['agentName', 'cwd'],
      plan: ['edits', 'cwd'],
      commit: ['edits', 'cwd'],
      applyRegistryEdit: ['edit', 'cwd'],
      invalidate: ['cwd'],
      promptPreview: ['agentName', 'cwd'],
      promptLineage: ['cwd'],
      listAgents: ['cwd'],
      listModels: ['cwd'],
      listAliases: ['cwd'],
      agentDetail: ['providerId', 'origin', 'agentName', 'cwd'],
      modelDetail: ['modelName', 'cwd'],
      agentChunk: ['providerId', 'origin', 'agentName', 'slot', 'cwd'],
      modelChunk: ['modelName', 'slot', 'cwd'],
      agentChunks: ['providerId', 'origin', 'agentName', 'cwd'],
      modelChunks: ['modelName', 'cwd'],
      findings: ['cwd'],
      assemblies: ['cwd'],
      registryLayers: ['cwd'],
      planAgentWrite: ['providerId', 'origin', 'agentName', 'edits', 'cwd'],
      applyAgentWrite: ['providerId', 'origin', 'agentName', 'edits', 'base', 'cwd'],
      planModelWrite: ['modelName', 'edits', 'cwd'],
      applyModelWrite: ['modelName', 'edits', 'base', 'cwd'],
      planAliasWrite: ['alias', 'edits', 'cwd'],
      applyAliasWrite: ['alias', 'edits', 'base', 'cwd'],
      planGroupSelection: ['request', 'cwd'],
      applyGroupSelection: ['request', 'cwd'],
      applyGroupAvailability: ['request', 'cwd'],
      agentChainReport: ['providerId', 'origin', 'agentName', 'cwd'],
      agentPromptPreview: ['providerId', 'origin', 'agentName', 'cwd'],
    }
    for (const descriptor of invocations) {
      expect(descriptor.id).toBe(`${ENDPOINT_PACKAGE}#${ENDPOINT_NAMESPACE}/${descriptor.method}`)
      expect(descriptor.service).toBe(AGENT_ENDPOINT_SERVICE)
      expect(descriptor.namespace).toBe(ENDPOINT_NAMESPACE)
      expect(descriptor.invocation).toEqual({ kind: 'direct' })
      expect(descriptor.cancellation).toEqual({ parameter: 'signal' })
      if (descriptor.method === 'applyGroupSelection') expect(descriptor.mode).toBe('stream')
      else expect(descriptor.mode).toBeUndefined()
      expect(descriptor.parameters.map((parameter) => parameter.name)).toEqual(expectedParameters[descriptor.method])
      expect(descriptor.result.mode).toBe('strict')
      expect(typeof (descriptor.result as Extract<TypertCodec, { mode: 'strict' }>).create).toBe('function')
      expect(typeof (descriptor.result as Extract<TypertCodec, { mode: 'strict' }>).encode).toBe('function')
      for (const parameter of descriptor.parameters) {
        expect(parameter.source).toBe('json')
        expect(parameter.codec.mode).toBe('strict')
        expect(typeof (parameter.codec as Extract<TypertCodec, { mode: 'strict' }>).create).toBe('function')
        expect(['ifNoneMatch', 'page', 'pageSize', 'limit', 'cursor', 'offset']).not.toContain(parameter.name)
        expect(['ifNoneMatch', 'page', 'pageSize', 'limit', 'cursor', 'offset']).not.toContain(parameter.wire)
      }
    }
    const registryView = descriptorOf(endpoint.contribution, 'registryView')
    expect(registryView.parameters.map((parameter) => [parameter.name, parameter.acceptsUndefined === true])).toEqual([
      ['space', false],
      ['kind', false],
      ['text', true],
      ['onlyIssues', true],
      ['sort', true],
      ['direction', true],
      ['cwd', true],
    ])
  })

  it('validates strict parameter codecs like the REST readers and encodes strict results', () => {
    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    const snapshot = descriptorOf(endpoint.contribution, 'snapshot')
    const parseCwd = parserOf(parameterCodec(snapshot, 'cwd'))
    expect(parseCwd('/work/alpha')).toBe('/work/alpha')
    expect(parseCwd('relative/path')).toBeNull()
    expect(parseCwd('')).toBeNull()
    expect(parseCwd(`/${'x'.repeat(5000)}`)).toBeNull()
    expect(parseCwd('a\0b')).toBeNull()
    expect(parseCwd(null)).toBeNull()
    expect(() => parseCwd(42)).toThrow(TypeError)

    const compose = descriptorOf(endpoint.contribution, 'compose')
    const parseAgentName = parserOf(parameterCodec(compose, 'agentName'))
    expect(parseAgentName('alpha')).toBe('alpha')
    expect(() => parseAgentName('a/b')).toThrow(TypeError)
    expect(() => parseAgentName('')).toThrow(TypeError)
    expect(() => parseAgentName('.')).toThrow(TypeError)
    expect(() => parseAgentName('a'.repeat(200))).toThrow(TypeError)

    const registryView = descriptorOf(endpoint.contribution, 'registryView')
    const parseSpace = parserOf(parameterCodec(registryView, 'space'))
    expect(parseSpace('merged')).toBe('merged')
    expect(() => parseSpace('all')).toThrow(TypeError)
    const parseText = parserOf(parameterCodec(registryView, 'text'))
    expect(parseText('needle')).toBe('needle')
    expect(() => parseText('a'.repeat(1025))).toThrow(TypeError)
    const parseOnlyIssues = parserOf(parameterCodec(registryView, 'onlyIssues'))
    expect(parseOnlyIssues(true)).toBe(true)
    expect(() => parseOnlyIssues('true')).toThrow(TypeError)
    const parseSort = parserOf(parameterCodec(registryView, 'sort'))
    expect(parseSort('refs')).toBe('refs')
    expect(() => parseSort('size')).toThrow(TypeError)
    const parseDirection = parserOf(parameterCodec(registryView, 'direction'))
    expect(parseDirection('desc')).toBe('desc')
    expect(() => parseDirection('up')).toThrow(TypeError)

    const plan = descriptorOf(endpoint.contribution, 'plan')
    const parseEdits = parserOf(parameterCodec(plan, 'edits'))
    expect(parseEdits([DESCRIPTION_EDIT])).toEqual([DESCRIPTION_EDIT])
    expect(() => parseEdits([{ ...DESCRIPTION_EDIT, field: 'nickname' }])).toThrow(TypeError)
    expect(() => parseEdits('not an array')).toThrow(TypeError)

    const registry = descriptorOf(endpoint.contribution, 'applyRegistryEdit')
    const parseEdit = parserOf(parameterCodec(registry, 'edit'))
    expect(parseEdit(AVAILABLE_EDIT)).toEqual(AVAILABLE_EDIT)
    expect(() => parseEdit({ kind: 'renameModel', modelName: 'chat' })).toThrow(TypeError)

    const snapshotResult = encoderOf(snapshot.result)
    const validRead = { value: { cwd: null, scope: { cwd: null, projectRoot: null } }, etag: 'b3s:abc' }
    expect(snapshotResult(validRead)).toBe(validRead)
    expect(() => snapshotResult({ value: {}, etag: 7 })).toThrow(TypeError)
    expect(() => snapshotResult({ value: { cwd: null }, etag: 'b3s:abc' })).toThrow(TypeError)
    const registryViewResult = encoderOf(registryView.result)
    expect(() => registryViewResult({ value: 7, etag: 'b3s:abc' })).toThrow(TypeError)
    const promptLineage = descriptorOf(endpoint.contribution, 'promptLineage')
    const parseLineageCwd = parserOf(parameterCodec(promptLineage, 'cwd'))
    expect(parseLineageCwd('/work/alpha')).toBe('/work/alpha')
    expect(parseLineageCwd('relative/path')).toBeNull()
    expect(() => parseLineageCwd(42)).toThrow(TypeError)
    const parseLineageResult = encoderOf(promptLineage.result)
    const validLineage = {
      value: { cwd: null, scope: { cwd: null, projectRoot: null }, layers: [], models: [] },
      etag: 'b3s:abc',
    }
    expect(parseLineageResult(validLineage)).toBe(validLineage)
    expect(() => parseLineageResult({
      value: { cwd: null, scope: {}, layers: 'no', models: [] },
      etag: 'b3s:abc',
    })).toThrow(TypeError)
    const modelDetail = descriptorOf(endpoint.contribution, 'modelDetail')
    const parseModelName = parserOf(parameterCodec(modelDetail, 'modelName'))
    expect(parseModelName('gpt5')).toBe('gpt5')
    expect(() => parseModelName('gpt/5')).toThrow(TypeError)
    const parseModelDetailResult = encoderOf(modelDetail.result)
    const validModelDetail = {
      value: {
        cwd: null,
        scope: { cwd: null, projectRoot: null },
        modelName: 'chat',
        provider: 'openai',
        model: 'gpt-5',
        available: true,
        source: 'project-dsh',
        path: '/project/.dsh/agents/registry.yaml',
        entryETag: 'b3s:entry',
        chunks: [{ slot: 0, etag: 'b3s:chunk' }],
      },
      etag: 'b3s:token',
    }
    expect(parseModelDetailResult(validModelDetail)).toBe(validModelDetail)
    expect(() => parseModelDetailResult({ ...validModelDetail, etag: '' })).toThrow(/modelDetail\.etag must be a nonempty string/u)
    expect(() => parseModelDetailResult({ ...validModelDetail, etag: 7 })).toThrow(TypeError)
    expect(() => parseModelDetailResult({ value: validModelDetail.value, etag: 'b3s:token', extra: true })).not.toThrow()
    expect(() => parseModelDetailResult({ ...validModelDetail, value: { ...validModelDetail.value, entryETag: 7 } })).toThrow(TypeError)
    expect(() => parseModelDetailResult({ ...validModelDetail, value: { ...validModelDetail.value, chunks: 'no' } })).toThrow(TypeError)
    expect(() => parseModelDetailResult(validModelDetail.value)).toThrow(TypeError)
    const agentDetail = descriptorOf(endpoint.contribution, 'agentDetail')
    const parseProviderId = parserOf(parameterCodec(agentDetail, 'providerId'))
    expect(parseProviderId('project-dsh')).toBe('project-dsh')
    expect(() => parseProviderId('a/b')).toThrow(TypeError)
    const parseOrigin = parserOf(parameterCodec(agentDetail, 'origin'))
    expect(parseOrigin('user')).toBe('user')
    expect(() => parseOrigin('other')).toThrow(TypeError)
    const agentChainReport = descriptorOf(endpoint.contribution, 'agentChainReport')
    expect(agentChainReport.parameters.map((parameter) => parameter.name)).toEqual(['providerId', 'origin', 'agentName', 'cwd'])
    expect(() => parserOf(parameterCodec(agentChainReport, 'providerId'))('a/b')).toThrow(TypeError)
    const parseAgentChainResult = encoderOf(agentChainReport.result)
    const validAgentChain = {
      cwd: null,
      report: {},
      exhausted: true,
      healthObservation: { status: 'unavailable' },
    }
    expect(parseAgentChainResult(validAgentChain)).toBe(validAgentChain)
    expect(() => parseAgentChainResult({ ...validAgentChain, exhausted: 'no' })).toThrow(TypeError)
    const agentPromptPreview = descriptorOf(endpoint.contribution, 'agentPromptPreview')
    expect(agentPromptPreview.parameters.map((parameter) => parameter.name)).toEqual(['providerId', 'origin', 'agentName', 'cwd'])
    const parseAgentPromptPreviewResult = encoderOf(agentPromptPreview.result)
    const validAgentPreview = {
      cwd: null,
      scanId: 1,
      assembledAt: '2026-01-01T00:00:00.000Z',
      ledger: [],
      sideEffects: [],
      notes: [],
      segments: { groups: [], segments: [] },
    }
    expect(parseAgentPromptPreviewResult(validAgentPreview)).toBe(validAgentPreview)
    expect(() => parseAgentPromptPreviewResult({ ...validAgentPreview, scanId: 'no' })).toThrow(TypeError)
    const modelChunk = descriptorOf(endpoint.contribution, 'modelChunk')
    const parseSlot = parserOf(parameterCodec(modelChunk, 'slot'))
    expect(parseSlot(0)).toBe(0)
    expect(() => parseSlot(-1)).toThrow(TypeError)
    expect(() => parseSlot('0')).toThrow(TypeError)
    const chunkResult = encoderOf(modelChunk.result)
    expect(chunkResult({ slot: 0, etag: 'b3s:abc', text: 'hi' })).toEqual({ slot: 0, etag: 'b3s:abc', text: 'hi' })
    expect(() => chunkResult({ slot: 0, etag: 'b3s:abc' })).toThrow(TypeError)
    const chunksResult = encoderOf(descriptorOf(endpoint.contribution, 'modelChunks').result)
    expect(chunksResult([{ slot: 0, etag: 'b3s:abc', text: 'hi' }])).toEqual([{ slot: 0, etag: 'b3s:abc', text: 'hi' }])
    expect(chunksResult([])).toEqual([])
    expect(() => chunksResult({ slot: 0, etag: 'b3s:abc', text: 'hi' })).toThrow(TypeError)
    expect(() => chunksResult([{ slot: 0, etag: '', text: 'hi' }])).toThrow(/modelChunks\[0\]\.etag must be a nonempty string/u)
    expect(() => chunksResult([{ slot: '0', etag: 'b3s:abc', text: 'hi' }])).toThrow(/modelChunks\[0\]\.slot must be a nonnegative integer/u)
    expect(() => chunksResult([{ slot: -1, etag: 'b3s:abc', text: 'hi' }])).toThrow(/modelChunks\[0\]\.slot must be a nonnegative integer/u)
    expect(() => chunksResult([{ slot: 1.5, etag: 'b3s:abc', text: 'hi' }])).toThrow(/modelChunks\[0\]\.slot must be a nonnegative integer/u)
    expect(() => chunksResult([{ slot: 0, etag: 'b3s:abc' }])).toThrow(/modelChunks\[0\]\.text must be a string/u)
    const commitResult = encoderOf(descriptorOf(endpoint.contribution, 'commit').result)
    expect(() => commitResult({ cwd: null, report: {} })).toThrow(TypeError)
  })

  it('builds invocation descriptors from supplied parameters, cancellation and mode', () => {
    const probe: TypertCodec = { mode: 'strict', typeSymbol: 'probe', create: () => ({ parse: (value) => value }) }
    const custom = buildInvocationDescriptor({
      packageName: 'pkg-name',
      namespace: 'pkg-ns',
      service: 'pkg-service',
      method: 'future',
      id: 'pkg-name#custom',
      parameters: [
        { name: 'first', codec: probe },
        { name: 'second', wire: 'secondWire', description: 'second argument', codec: probe, acceptsUndefined: true },
      ],
      cancellation: false,
      mode: 'stream',
      result: probe,
    })
    expect(custom).toMatchObject({
      id: 'pkg-name#custom',
      service: 'pkg-service',
      namespace: 'pkg-ns',
      method: 'future',
      invocation: { kind: 'direct' },
      mode: 'stream',
      result: probe,
    })
    expect(custom.parameters).toEqual([
      { name: 'first', wire: 'first', source: 'json', codec: probe },
      { name: 'second', wire: 'secondWire', description: 'second argument', source: 'json', codec: probe, acceptsUndefined: true },
    ])
    expect(custom.cancellation).toBeUndefined()

    const defaults = buildInvocationDescriptor({ method: 'probe', parameters: [], cancellation: true, result: probe })
    expect(defaults.id).toBe(`${ENDPOINT_PACKAGE}#${ENDPOINT_NAMESPACE}/probe`)
    expect(defaults.service).toBe(AGENT_ENDPOINT_SERVICE)
    expect(defaults.namespace).toBe(ENDPOINT_NAMESPACE)
    expect(defaults.cancellation).toEqual({ parameter: 'signal' })
    expect(defaults.mode).toBeUndefined()
  })

  it('translates domain failures into RemoteError at the RPC boundary', async () => {
    const endpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    const call = (method: string, args: Readonly<Record<string, unknown>>, signal?: AbortSignal) =>
      invoke(endpoint.service, descriptorOf(endpoint.contribution, method), args, signal)

    const unknown = await remoteFailureOf(call('compose', { agentName: 'ghost', cwd: PROJECT }))
    expect(unknown.code).toBe('agent-atelier/not-found')
    expect(unknown.message).toContain('ghost')
    expect(unknown.details).toEqual({ cwd: PROJECT })

    const rejected = await remoteFailureOf(call('commit', { edits: [{ ...DESCRIPTION_EDIT, agentName: 'ghost' }], cwd: PROJECT }))
    expect(rejected.code).toBe('agent-atelier/edit-rejected')
    expect(rejected.details.cwd).toBe(PROJECT)
    expect((rejected.details.rejections as { code: string }[])[0]?.code).toBe('unknown-agent')

    const missing = await remoteFailureOf(call('applyRegistryEdit', {
      edit: { kind: 'setAvailable', modelName: 'nope', available: false },
      cwd: PROJECT,
    }))
    expect(missing.code).toBe('agent-atelier/not-found')
    expect((missing.details.report as WriteReport).results[0]).toMatchObject({ ok: false })
    expect(missing.message).not.toHaveLength(0)

    const unavailableEndpoint = createHostEndpoint(createControlHandler({ core: createCore() }))
    const unavailable = await remoteFailureOf(
      invoke(unavailableEndpoint.service, descriptorOf(unavailableEndpoint.contribution, 'promptPreview'), { agentName: 'alpha', cwd: PROJECT }),
    )
    expect(unavailable.code).toBe('agent-atelier/unavailable')
    expect(unavailable.details).toEqual({ cwd: PROJECT })

    const controller = new AbortController()
    controller.abort()
    const aborted = await call('snapshot', { cwd: PROJECT }, controller.signal).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(aborted).toBeInstanceOf(Error)
    expect(remoteErrorOf(aborted)).toBeUndefined()
    expect((aborted as Error).name).toBe('AbortError')
  })

  it.each<readonly [WriteFailureCode, string]>([
    ['conflict', 'agent-atelier/conflict'],
    ['read-only', 'agent-atelier/read-only'],
    ['io-error', 'agent-atelier/internal'],
  ])('maps a failed write report (%s) to %s with its report in details', async (code, expected) => {
    const core: ControlCore = {
      ...createCore(),
      async commit() {
        return { results: [{ ok: false, file: DOC, code, message: `${code} failure` }], digests: [] }
      },
    }
    const endpoint = createHostEndpoint(createControlHandler({ core }))
    const failure = await remoteFailureOf(
      invoke(endpoint.service, descriptorOf(endpoint.contribution, 'commit'), { edits: [DESCRIPTION_EDIT], cwd: PROJECT }),
    )
    expect(failure.code).toBe(expected)
    expect(failure.message).toBe(`${code} failure`)
    expect(failure.details.cwd).toBe(PROJECT)
    expect((failure.details.report as WriteReport).results[0]).toMatchObject({ ok: false, code })
  })
})

interface HostRoute {
  readonly kind: 'exact' | 'prefix'
  readonly path: string
  readonly handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>
}

function fakeRequest(method: string, url: string, headers: Record<string, string> = {}, body?: string): IncomingMessage {
  const payload = body === undefined ? undefined : Buffer.from(body)
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      if (payload !== undefined) yield payload
    },
  } as unknown as IncomingMessage
}

function fakeResponse(): {
  readonly res: ServerResponse
  status(): number
  headers: Map<string, string>
  text(): string | undefined
  body(): unknown
} {
  const state = {
    status: 0,
    payload: undefined as string | undefined,
    headers: new Map<string, string>(),
    ended: false,
    headersSent: false,
  }
  const res = {
    get writableEnded() { return state.ended },
    get headersSent() { return state.headersSent },
    get statusCode() { return state.status },
    set statusCode(value: number) { state.status = value },
    setHeader(name: string, value: string) { state.headers.set(name.toLowerCase(), String(value)) },
    getHeader(name: string) { return state.headers.get(name.toLowerCase()) },
    on() {},
    off() {},
    destroy() {},
    end(text?: string) {
      if (text !== undefined) state.payload = text
      state.ended = true
      state.headersSent = true
    },
  } as unknown as ServerResponse
  return {
    res,
    status: () => state.status,
    headers: state.headers,
    text: () => state.payload,
    body: () => (state.payload === undefined ? undefined : JSON.parse(state.payload) as unknown),
  }
}

const JSON_HEADERS = { 'content-type': 'application/json', 'x-dsh-agent-atelier': '1' }

async function mountHost(options: { readonly withTypert?: boolean } = {}): Promise<{
  ctx: Context
  core: ReturnType<typeof createCore>
  routes: Map<string, HostRoute>
  registrations: HostEndpointContribution[]
  unregistered: string[]
  dispose: () => Promise<void>
}> {
  const ctx = new Context()
  const core = createCore()
  const routes = new Map<string, HostRoute>()
  const registrations: HostEndpointContribution[] = []
  const unregistered: string[] = []
  ctx.provide(AGENT_CONTROL_SERVICE, core)
  ctx.provide('webServer', {
    register(route: HostRoute) {
      routes.set(route.path, route)
      return () => {
        routes.delete(route.path)
      }
    },
  })
  if (options.withTypert === true) {
    ctx.provide('typert', {
      register(contribution: HostEndpointContribution) {
        registrations.push(contribution)
        return async () => {
          unregistered.push(contribution.package)
        }
      },
    })
  }
  const fork = await ctx.plugin({ apply: applyUiHost })
  return { ctx, core, routes, registrations, unregistered, dispose: () => fork.dispose() }
}

async function callRoute(
  route: HostRoute,
  method: string,
  url: string,
  options: { readonly headers?: Record<string, string> | undefined; readonly body?: string | undefined } = {},
): Promise<ReturnType<typeof fakeResponse>> {
  const headers = method === 'POST' && options.body !== undefined
    ? { ...JSON_HEADERS, ...options.headers }
    : { ...options.headers }
  const req = fakeRequest(method, url, headers, options.body)
  const res = fakeResponse()
  await route.handler(req, res.res)
  return res
}

describe('host row: one handler, two faces', () => {
  it('mounts the endpoint service and registers the strict contribution only when typert exists', async () => {
    const withTypert = await mountHost({ withTypert: true })
    expect(withTypert.registrations).toHaveLength(1)
    expect(withTypert.registrations[0]?.package).toBe(ENDPOINT_PACKAGE)
    expect(withTypert.registrations[0]?.face).toBe('host')
    expect(withTypert.registrations[0]?.invocations).toHaveLength(33)
    expect(withTypert.ctx.get(AGENT_ENDPOINT_SERVICE)).toBeDefined()
    expect(withTypert.routes.size).toBe(20)

    await withTypert.dispose()
    expect(withTypert.unregistered).toEqual([ENDPOINT_PACKAGE])
    expect(withTypert.ctx.get(AGENT_ENDPOINT_SERVICE)).toBeUndefined()
    expect(withTypert.routes.size).toBe(0)

    const withoutTypert = await mountHost()
    expect(withoutTypert.registrations).toEqual([])
    expect(withoutTypert.routes.size).toBe(20)
    expect(withoutTypert.routes.get('/agent-atelier/agents')?.kind).toBe('prefix')
    expect(withoutTypert.routes.get('/agent-atelier/models')?.kind).toBe('prefix')
    const route = withoutTypert.routes.get('/agent-atelier/state')
    if (route === undefined) throw new Error('state route missing')
    const state = await callRoute(route, 'GET', `/agent-atelier/state?cwd=${encodeURIComponent(PROJECT)}`)
    expect(state.status()).toBe(200)
    expect((state.body() as { cwd: string }).cwd).toBe(PROJECT)
    await withoutTypert.dispose()
  })

  it('returns the same read result and content token on REST and RPC, and 304s exact matches bodylessly', async () => {
    const mounted = await mountHost({ withTypert: true })
    const contribution = mounted.registrations[0]
    if (contribution === undefined) throw new Error('no typert contribution registered')
    const stateRoute = mounted.routes.get('/agent-atelier/state')
    const viewRoute = mounted.routes.get('/agent-atelier/registry-view')
    const lineageRoute = mounted.routes.get('/agent-atelier/prompt-lineage')
    const composeRoute = mounted.routes.get('/agent-atelier/compose')
    const modelsRoute = mounted.routes.get('/agent-atelier/models')
    if (stateRoute === undefined || viewRoute === undefined || lineageRoute === undefined || composeRoute === undefined || modelsRoute === undefined) throw new Error('routes missing')
    const service = mounted.ctx.get(AGENT_ENDPOINT_SERVICE) as HostEndpointService
    const snapshotDescriptor = descriptorOf(contribution, 'snapshot')
    const viewDescriptor = descriptorOf(contribution, 'registryView')
    const lineageDescriptor = descriptorOf(contribution, 'promptLineage')

    const stateUrl = `/agent-atelier/state?cwd=${encodeURIComponent(PROJECT)}`
    const restState = await callRoute(stateRoute, 'GET', stateUrl)
    expect(restState.status()).toBe(200)
    const etag = restState.headers.get('etag')
    expect(etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    const restStateBody = restState.body() as { cwd: string; scope: { cwd: string; projectRoot: string } }
    expect(Object.keys(restStateBody).sort()).toEqual(['cwd', 'scope'])

    const rpcState = await invoke(service, snapshotDescriptor, { cwd: PROJECT }) as {
      readonly value: { readonly cwd: string; readonly scope: unknown }
      readonly etag: string
    }
    expect(`"${rpcState.etag}"`).toBe(etag)
    expect(rpcState.value.cwd).toBe(restStateBody.cwd)
    expect(rpcState.value.scope).toEqual(restStateBody.scope)

    const viewQuery = { space: 'merged', kind: 'model', cwd: PROJECT }
    const viewUrl = `/agent-atelier/registry-view?space=merged&kind=model&cwd=${encodeURIComponent(PROJECT)}`
    const restView = await callRoute(viewRoute, 'GET', viewUrl)
    expect(restView.status()).toBe(200)
    const viewEtag = restView.headers.get('etag')
    expect(viewEtag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    expect(viewEtag).not.toBe(etag)
    const rpcView = await invoke(service, viewDescriptor, viewQuery) as { readonly value: unknown; readonly etag: string }
    expect(`"${rpcView.etag}"`).toBe(viewEtag)
    expect(rpcView.value).toEqual(restView.body())

    const lineageUrl = `/agent-atelier/prompt-lineage?cwd=${encodeURIComponent(PROJECT)}`
    const restLineage = await callRoute(lineageRoute, 'GET', lineageUrl)
    expect(restLineage.status()).toBe(200)
    const lineageEtag = restLineage.headers.get('etag')
    expect(lineageEtag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    expect(lineageEtag).not.toBe(etag)
    const rpcLineage = await invoke(service, lineageDescriptor, { cwd: PROJECT }) as { readonly value: unknown; readonly etag: string }
    expect(`"${rpcLineage.etag}"`).toBe(lineageEtag)
    expect(rpcLineage.value).toEqual(restLineage.body())

    const modelUrl = `/agent-atelier/models/chat?cwd=${encodeURIComponent(PROJECT)}`
    const restModel = await callRoute(modelsRoute, 'GET', modelUrl)
    expect(restModel.status()).toBe(200)
    const modelEtag = restModel.headers.get('etag')
    expect(modelEtag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)
    const rpcModel = await invoke(service, descriptorOf(contribution, 'modelDetail'), { modelName: 'chat', cwd: PROJECT }) as {
      readonly value: unknown
      readonly etag: string
    }
    expect(`"${rpcModel.etag}"`).toBe(modelEtag)
    expect(rpcModel.value).toEqual(restModel.body())
    const cachedModel = await callRoute(modelsRoute, 'GET', modelUrl, { headers: { 'if-none-match': modelEtag as string } })
    expect(cachedModel.status()).toBe(304)
    expect(cachedModel.text()).toBeUndefined()
    expect(cachedModel.headers.get('etag')).toBe(modelEtag)
    expect(cachedModel.headers.get('cache-control')).toBe('no-store')
    const agentDetailUrl = `/agent-atelier/agents/project-dsh/user/alpha?cwd=${encodeURIComponent(PROJECT)}`
    const agentsRoute = mounted.routes.get('/agent-atelier/agents')
    if (agentsRoute === undefined) throw new Error('agents route missing')
    const restAgent = await callRoute(agentsRoute, 'GET', agentDetailUrl, { headers: { 'if-none-match': '*' } })
    expect(restAgent.status()).toBe(200)
    expect(restAgent.headers.get('etag')).toBeUndefined()

    const restCompose = await callRoute(composeRoute, 'POST', '/agent-atelier/compose', {
      body: JSON.stringify({ agentName: 'alpha', cwd: PROJECT }),
    })
    expect(restCompose.status()).toBe(200)
    const rpcCompose = await invoke(service, descriptorOf(contribution, 'compose'), { agentName: 'alpha', cwd: PROJECT })
    expect(rpcCompose).toEqual(restCompose.body())

    const cached = await callRoute(stateRoute, 'GET', stateUrl, { headers: { 'if-none-match': etag as string } })
    expect(cached.status()).toBe(304)
    expect(cached.text()).toBeUndefined()
    expect(cached.headers.get('etag')).toBe(etag)
    expect(cached.headers.get('cache-control')).toBe('no-store')

    const unquoted = await callRoute(stateRoute, 'GET', stateUrl, { headers: { 'if-none-match': (etag as string).slice(1, -1) } })
    expect(unquoted.status()).toBe(200)

    const wildcard = await callRoute(stateRoute, 'GET', stateUrl, { headers: { 'if-none-match': '*' } })
    expect(wildcard.status()).toBe(200)

    const list = await callRoute(stateRoute, 'GET', stateUrl, { headers: { 'if-none-match': `${etag}, "b3s:other"` } })
    expect(list.status()).toBe(200)

    const weak = await callRoute(stateRoute, 'GET', stateUrl, { headers: { 'if-none-match': `W/${etag as string}` } })
    expect(weak.status()).toBe(200)

    const stale = await callRoute(stateRoute, 'GET', stateUrl, { headers: { 'if-none-match': 'W/"other"' } })
    expect(stale.status()).toBe(200)
    expect(stale.body()).toMatchObject({ cwd: restStateBody.cwd, scope: restStateBody.scope })

    const cachedLineage = await callRoute(lineageRoute, 'GET', lineageUrl, { headers: { 'if-none-match': lineageEtag as string } })
    expect(cachedLineage.status()).toBe(304)
    expect(cachedLineage.text()).toBeUndefined()
    expect(cachedLineage.headers.get('etag')).toBe(lineageEtag)
    expect(cachedLineage.headers.get('cache-control')).toBe('no-store')
    await mounted.dispose()
  })

  it('RPC writes change content tokens only where content changed; state stays stable across invalidate', async () => {
    const mounted = await mountHost({ withTypert: true })
    const contribution = mounted.registrations[0]
    if (contribution === undefined) throw new Error('no typert contribution registered')
    const stateRoute = mounted.routes.get('/agent-atelier/state')
    const lineageRoute = mounted.routes.get('/agent-atelier/prompt-lineage')
    if (stateRoute === undefined || lineageRoute === undefined) throw new Error('routes missing')
    const service = mounted.ctx.get(AGENT_ENDPOINT_SERVICE) as HostEndpointService
    const stateUrl = `/agent-atelier/state?cwd=${encodeURIComponent(PROJECT)}`
    const lineageUrl = `/agent-atelier/prompt-lineage?cwd=${encodeURIComponent(PROJECT)}`

    const before = await callRoute(stateRoute, 'GET', stateUrl)
    const beforeEtag = before.headers.get('etag')
    expect(before.status()).toBe(200)
    const beforeLineage = await callRoute(lineageRoute, 'GET', lineageUrl)
    const beforeLineageEtag = beforeLineage.headers.get('etag')
    expect(beforeLineage.status()).toBe(200)

    const written = await invoke(service, descriptorOf(contribution, 'applyRegistryEdit'), {
      edit: AVAILABLE_EDIT,
      cwd: PROJECT,
    }) as { readonly cwd: string; readonly report: WriteReport }
    expect(written.cwd).toBe(PROJECT)
    expect(written.report.results[0]).toMatchObject({ ok: true })

    const after = await callRoute(stateRoute, 'GET', stateUrl)
    expect(after.status()).toBe(200)
    const afterEtag = after.headers.get('etag')
    expect(afterEtag).toBe(beforeEtag)
    const afterLineage = await callRoute(lineageRoute, 'GET', lineageUrl)
    expect(afterLineage.status()).toBe(200)
    const afterLineageEtag = afterLineage.headers.get('etag')
    expect(afterLineageEtag).not.toBe(beforeLineageEtag)
    const rpcAfter = await invoke(service, descriptorOf(contribution, 'snapshot'), { cwd: PROJECT }) as { readonly etag: string }
    expect(`"${rpcAfter.etag}"`).toBe(afterEtag)
    const rpcLineageAfter = await invoke(service, descriptorOf(contribution, 'promptLineage'), { cwd: PROJECT }) as { readonly etag: string }
    expect(`"${rpcLineageAfter.etag}"`).toBe(afterLineageEtag)

    const stale = await callRoute(stateRoute, 'GET', stateUrl, { headers: { 'if-none-match': beforeEtag as string } })
    expect(stale.status()).toBe(304)
    expect(stale.headers.get('etag')).toBe(afterEtag)
    const staleLineage = await callRoute(lineageRoute, 'GET', lineageUrl, { headers: { 'if-none-match': beforeLineageEtag as string } })
    expect(staleLineage.status()).toBe(200)
    expect(staleLineage.headers.get('etag')).toBe(afterLineageEtag)
    expect(mounted.core.files.get(REGISTRY)).toContain('available: false')
    await mounted.dispose()
  })
})
