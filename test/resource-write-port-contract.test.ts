import { describe, expect, it } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  ControlClientError,
  createControlHandler,
  createMemoryControlClient,
  isAbortError,
} from '../src/control/index.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type {
  AgentAtelierRpcNamespace,
  AgentResourceIdentity,
  ControlClientWithCapabilities,
  DocumentEdit,
  RegistryEdit,
  RpcControlResult,
  WritePlan,
  WriteReport,
  WriteResult,
} from '../src/control/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/write-proj'
const HOME = '/write-home'
const DOC_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'
const REGISTRY_TEXT = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n  kimi:\n    provider: moonshot\n    model: kimi-2\n    available: false\naliases:\n  smart: [gpt5]\n'
const fixture = createControlFixture({
  projectRoot: PROJECT,
  dshHome: HOME,
  docText: DOC_TEXT,
  registryText: REGISTRY_TEXT,
})
const { docPath: DOC, registryPath: REGISTRY, createCore } = fixture
const ALPHA: AgentResourceIdentity = { providerId: 'project-dsh', origin: 'user', agentName: 'alpha' }
const STALE_PLAN_MESSAGE = 'the write plan base does not match the current read set'
const DESCRIPTION_EDIT: DocumentEdit = { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' }

interface FailureLike {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

function isFailureLike(value: unknown): value is FailureLike {
  return typeof value === 'object' && value !== null
    && typeof (value as { code?: unknown }).code === 'string'
    && typeof (value as { message?: unknown }).message === 'string'
}

/** A fetch double that forwards to the real wire dispatcher. */
function bridge(core: InMemoryControlCore): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    const result = await dispatchControlRequest({
      control: core,
      method: init?.method ?? 'GET',
      pathname: url.pathname,
      search: url.searchParams,
      headers,
      bodyText: typeof init?.body === 'string' ? init.body : null,
      signal: init?.signal ?? undefined,
      scanId: 1,
    })
    return new Response(result.text ?? (result.body === undefined ? null : JSON.stringify(result.body)), {
      status: result.status,
      headers: result.text === undefined
        ? { 'content-type': 'application/json', ...(result.headers ?? {}) }
        : { ...(result.headers ?? {}) },
    })
  }
}

/** A direct-client Remote double over the real host endpoint factory. */
function rpcRemoteOf(core: InMemoryControlCore): { readonly 'agent-atelier': AgentAtelierRpcNamespace } {
  const service = createHostEndpoint(createControlHandler({ core })).service
  const wrap = async <T>(run: () => Promise<T>): Promise<RpcControlResult<T>> => {
    try {
      return { ok: true, value: await run() }
    } catch (error) {
      if (isFailureLike(error)) {
        return { ok: false, error: { code: error.code, message: error.message, details: error.details } }
      }
      throw error
    }
  }
  return {
    'agent-atelier': {
      snapshot: (cwd, signal) => wrap(() => service.snapshot(cwd, signal)),
      registryView: (space, kind, text, onlyIssues, sort, direction, cwd, signal) =>
        wrap(() => service.registryView(space, kind, text, onlyIssues, sort, direction, cwd, signal)),
      compose: (agentName, cwd, signal) => wrap(() => service.compose(agentName, cwd, signal)),
      chain: (agentName, cwd, signal) => wrap(() => service.chain(agentName, cwd, signal)),
      agentChainReport: (providerId, origin, agentName, cwd, signal) =>
        wrap(() => service.agentChainReport(providerId, origin, agentName, cwd, signal)),
      plan: (edits, cwd, signal) => wrap(() => service.plan(edits, cwd, signal)),
      commit: (edits, cwd, signal) => wrap(() => service.commit(edits, cwd, signal)),
      applyRegistryEdit: (edit, cwd, signal) => wrap(() => service.applyRegistryEdit(edit, cwd, signal)),
      invalidate: (cwd, signal) => wrap(() => service.invalidate(cwd, signal)),
      promptPreview: (agentName, cwd, signal) => wrap(() => service.promptPreview(agentName, cwd, signal)),
      agentPromptPreview: (providerId, origin, agentName, cwd, signal) =>
        wrap(() => service.agentPromptPreview(providerId, origin, agentName, cwd, signal)),
      promptLineage: (cwd, signal) => wrap(() => service.promptLineage(cwd, signal)),
      listAgents: (cwd, signal) => wrap(() => service.listAgents(cwd, signal)),
      listModels: (cwd, signal) => wrap(() => service.listModels(cwd, signal)),
      listAliases: (cwd, signal) => wrap(() => service.listAliases(cwd, signal)),
      agentDetail: (providerId, origin, agentName, cwd, signal) => wrap(() => service.agentDetail(providerId, origin, agentName, cwd, signal)),
      modelDetail: (modelName, cwd, signal) => wrap(() => service.modelDetail(modelName, cwd, signal)),
      agentChunk: (providerId, origin, agentName, slot, cwd, signal) => wrap(() => service.agentChunk(providerId, origin, agentName, slot, cwd, signal)),
      modelChunk: (modelName, slot, cwd, signal) => wrap(() => service.modelChunk(modelName, slot, cwd, signal)),
      agentChunks: (providerId, origin, agentName, cwd, signal) => wrap(() => service.agentChunks(providerId, origin, agentName, cwd, signal)),
      modelChunks: (modelName, cwd, signal) => wrap(() => service.modelChunks(modelName, cwd, signal)),
      findings: (cwd, signal) => wrap(() => service.findings(cwd, signal)),
      assemblies: (cwd, signal) => wrap(() => service.assemblies(cwd, signal)),
      registryLayers: (cwd, signal) => wrap(() => service.registryLayers(cwd, signal)),
      planAgentWrite: (providerId, origin, agentName, edits, cwd, signal) =>
        wrap(() => service.planAgentWrite(providerId, origin, agentName, edits, cwd, signal)),
      applyAgentWrite: (providerId, origin, agentName, edits, base, cwd, signal) =>
        wrap(() => service.applyAgentWrite(providerId, origin, agentName, edits, base, cwd, signal)),
      planModelWrite: (modelName, edits, cwd, signal) => wrap(() => service.planModelWrite(modelName, edits, cwd, signal)),
      applyModelWrite: (modelName, edits, base, cwd, signal) => wrap(() => service.applyModelWrite(modelName, edits, base, cwd, signal)),
      planAliasWrite: (alias, edits, cwd, signal) => wrap(() => service.planAliasWrite(alias, edits, cwd, signal)),
      applyAliasWrite: (alias, edits, base, cwd, signal) => wrap(() => service.applyAliasWrite(alias, edits, base, cwd, signal)),
      planGroupSelection: (req, cwd, signal) => wrap(() => service.planGroupSelection(req, cwd, signal)),
      applyGroupSelection: (req, cwd, signal) => service.applyGroupSelection(req, cwd, signal),
      applyGroupAvailability: (request, cwd, signal) => wrap(() => service.applyGroupAvailability(request, cwd, signal)),
    },
  }
}

interface AdapterPair {
  readonly memory: ControlClientWithCapabilities
  readonly http: ControlClientWithCapabilities
  readonly rpc: ControlClientWithCapabilities
  readonly memoryCore: InMemoryControlCore
  readonly httpCore: InMemoryControlCore
  readonly rpcCore: InMemoryControlCore
}

function adapters(createCoreFn: () => InMemoryControlCore = createCore): AdapterPair {
  const memoryCore = createCoreFn()
  const httpCore = createCoreFn()
  const rpcCore = createCoreFn()
  return {
    memory: createMemoryControlClient(memoryCore, { cwd: PROJECT }),
    http: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: bridge(httpCore), cwd: PROJECT }),
    rpc: createRpcControlClient({ remote: rpcRemoteOf(rpcCore), cwd: PROJECT }),
    memoryCore,
    httpCore,
    rpcCore,
  }
}

function clients(pair: AdapterPair): readonly ControlClientWithCapabilities[] {
  return [pair.memory, pair.http, pair.rpc]
}

function cores(pair: AdapterPair): readonly InMemoryControlCore[] {
  return [pair.memoryCore, pair.httpCore, pair.rpcCore]
}

async function rejectionOf(promise: Promise<unknown>): Promise<ControlClientError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ControlClientError) return error
    throw error
  }
  throw new Error('expected the resource write to reject')
}

function errorShape(error: ControlClientError) {
  return {
    status: error.status,
    code: error.code,
    message: error.message,
    ...(error.rejections === undefined ? {} : { rejections: error.rejections }),
    ...(error.report === undefined ? {} : { report: error.report }),
  }
}

function coreWithApplyOutcome(core: InMemoryControlCore, outcome: unknown): InMemoryControlCore {
  return { ...core, applyResourcePlan: async () => outcome as never }
}

function coreWithApplyFailure(core: InMemoryControlCore): InMemoryControlCore {
  return { ...core, applyResourcePlan: async () => { throw new Error('post-write digest read failed') } }
}

function allEqual<Value>(values: readonly Value[]): void {
  expect(values[1]).toEqual(values[0])
  expect(values[2]).toEqual(values[0])
}

async function allPlans(pair: AdapterPair, calls: (client: ControlClientWithCapabilities) => Promise<WritePlan>): Promise<readonly WritePlan[]> {
  return await Promise.all(clients(pair).map(calls))
}

describe('resource write port contract across memory / HTTP / RPC', () => {
  it('plans agent, model and alias resources identically and writes nothing', async () => {
    const pair = adapters()
    const agentEdits: readonly DocumentEdit[] = [DESCRIPTION_EDIT]
    const modelEdits: readonly RegistryEdit[] = [{ kind: 'setAvailable', modelName: 'gpt5', available: false }]
    const aliasEdits: readonly RegistryEdit[] = [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }]

    const agentPlans = await allPlans(pair, (client) => client.planAgentWrite(ALPHA, agentEdits))
    const modelPlans = await allPlans(pair, (client) => client.planModelWrite('gpt5', modelEdits))
    const aliasPlans = await allPlans(pair, (client) => client.planAliasWrite('smart', aliasEdits))
    for (const plans of [agentPlans, modelPlans, aliasPlans]) {
      allEqual(plans)
      expect(plans[0]?.base).toMatch(/^wbase:v1:b3s:[A-Za-z0-9_-]{43}$/u)
      expect(plans[0]?.rejections).toEqual([])
      expect(plans[0]?.entries).toHaveLength(1)
    }
    expect(agentPlans[0]?.entries[0]?.file).toBe(DOC)
    expect(modelPlans[0]?.entries[0]?.file).toBe(REGISTRY)
    expect(aliasPlans[0]?.entries[0]?.file).toBe(REGISTRY)
    for (const core of cores(pair)) {
      expect(core.files.get(DOC)).toBe(DOC_TEXT)
      expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)
    }
  })

  it('returns plan rejections as data and keeps the envelope of unknown resources invalid-request', async () => {
    const pair = adapters()
    const rejectedEdits: readonly RegistryEdit[] = [{ kind: 'remapAlias', alias: 'smart', target: 'ghost' }]
    const plans = await allPlans(pair, (client) => client.planAliasWrite('smart', rejectedEdits))
    allEqual(plans)
    expect(plans[0]?.entries).toEqual([])
    expect(plans[0]?.rejections).toEqual([
      expect.objectContaining({ code: 'invalid-edit', messageKey: 'diagnostic.write.invalidEdit.aliasTargetUnknown', editIndex: 0 }),
    ])
    for (const core of cores(pair)) {
      expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)
    }

    const wrongIdentity: AgentResourceIdentity = { providerId: 'project-dsh', origin: 'built-in', agentName: 'alpha' }
    const invalidCases: readonly (readonly [(client: ControlClientWithCapabilities) => Promise<unknown>, string])[] = [
      [(client) => client.planAgentWrite(wrongIdentity, [DESCRIPTION_EDIT]), 'wrong agent identity'],
      [(client) => client.planModelWrite('ghost', [{ kind: 'setAvailable', modelName: 'ghost', available: false }]), 'unknown model'],
      [(client) => client.planAliasWrite('ghost', [{ kind: 'remapAlias', alias: 'ghost', target: 'gpt5' }]), 'unknown alias'],
      [(client) => client.planModelWrite('gpt5', [{ kind: 'setBlockText', agentName: 'gpt5', blockId: 'prose', text: 'x' }] as unknown as RegistryEdit[]), 'disallowed kind'],
    ]
    for (const [call, label] of invalidCases) {
      const errors = await Promise.all(clients(pair).map(async (client) => errorShape(await rejectionOf(call(client)))))
      for (const error of errors) {
        expect(error.status, label).toBe(400)
        expect(error.code, label).toBe('invalid-request')
        expect(error, label).not.toHaveProperty('rejections')
        expect(error, label).not.toHaveProperty('report')
      }
    }
  })

  it('applies agent writes identically and reports net-zero as unchanged', async () => {
    const pair = adapters()
    const outcomes = await Promise.all(clients(pair).map((client) => client.applyAgentWrite(ALPHA, [DESCRIPTION_EDIT])))
    allEqual(outcomes)
    expect(outcomes[0]).toMatchObject({ status: 200, unchanged: false })
    expect(outcomes[0]?.resource?.agentName).toBe('alpha')
    expect(outcomes[0]?.resource?.entryETag).toMatch(/^b3s:/u)
    expect(outcomes[0]?.resource?.chunks).toEqual([{ slot: 0, etag: expect.any(String) }])
    expect('report' in (outcomes[0] as object)).toBe(false)
    for (const core of cores(pair)) {
      expect(core.files.get(DOC)).toContain('description: second')
    }

    const netZero: readonly DocumentEdit[] = [{ kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' }]
    const unchangedOutcomes = await Promise.all(clients(pair).map((client) => client.applyAgentWrite(ALPHA, netZero)))
    allEqual(unchangedOutcomes)
    expect(unchangedOutcomes[0]).toMatchObject({ status: 200, unchanged: true })
    expect(unchangedOutcomes[0]?.resource).toEqual(outcomes[0]?.resource)
    for (const core of cores(pair)) {
      expect(core.files.get(DOC)).toContain('description: second')
    }
  })

  it('does not follow up with agentDetail, modelDetail or listAliases after resource apply', async () => {
    let representationReads = 0
    const pair = adapters(() => {
      const core = createCore()
      const withSpy = {
        ...core,
        agentDetail: async (...args: Parameters<InMemoryControlCore['agentDetail']>) => {
          representationReads += 1
          return await core.agentDetail(...args)
        },
        modelDetail: async (...args: Parameters<InMemoryControlCore['modelDetail']>) => {
          representationReads += 1
          return await core.modelDetail(...args)
        },
        listAliases: async (...args: Parameters<InMemoryControlCore['listAliases']>) => {
          representationReads += 1
          return await core.listAliases(...args)
        },
      }
      return withSpy
    })
    await Promise.all(clients(pair).map((client) => client.applyAgentWrite(ALPHA, [DESCRIPTION_EDIT])))
    await Promise.all(clients(pair).map((client) => client.applyModelWrite('gpt5', [{
      kind: 'setAvailable', modelName: 'gpt5', available: false,
    }])))
    await Promise.all(clients(pair).map((client) => client.applyAliasWrite('smart', [{
      kind: 'remapAlias', alias: 'smart', target: 'kimi',
    }])))
    expect(representationReads).toBe(0)
  })

  it('creates, updates and deletes model resources with 201 / 200 / 204 and post-write digests', async () => {
    const createPair = adapters()
    const createEdits: readonly RegistryEdit[] = [{
      kind: 'addModel',
      modelName: 'fresh',
      provider: 'vendor',
      model: 'm',
      sysPrompt: 'Hi',
      source: 'project-dsh',
    }]
    const created = await Promise.all(clients(createPair).map((client) => client.applyModelWrite('fresh', createEdits)))
    allEqual(created)
    expect(created[0]).toMatchObject({ status: 201, unchanged: false })
    expect(created[0]?.resource?.modelName).toBe('fresh')
    expect(created[0]?.resource?.entryETag).toMatch(/^b3s:/u)
    for (const core of cores(createPair)) {
      expect(core.files.get(REGISTRY)).toContain('fresh:')
    }

    const updatePair = adapters()
    const updated = await Promise.all(clients(updatePair).map((client) => client.applyModelWrite('gpt5', [{
      kind: 'setAvailable',
      modelName: 'gpt5',
      available: false,
    }])))
    allEqual(updated)
    expect(updated[0]).toMatchObject({ status: 200, unchanged: false })
    expect(updated[0]?.resource?.available).toBe(false)
    for (const core of cores(updatePair)) {
      expect(core.files.get(REGISTRY)).toContain('available: false')
    }
    const unchangedModel = await Promise.all(clients(updatePair).map((client) => client.applyModelWrite('gpt5', [{
      kind: 'setAvailable',
      modelName: 'gpt5',
      available: false,
    }])))
    allEqual(unchangedModel)
    expect(unchangedModel[0]).toMatchObject({ status: 200, unchanged: true })
    expect(unchangedModel[0]?.resource).toMatchObject({ modelName: 'gpt5', available: false })

    const deletePair = adapters()
    const deleted = await Promise.all(clients(deletePair).map((client) => client.applyModelWrite('kimi', [{
      kind: 'deleteModel',
      modelName: 'kimi',
    }])))
    allEqual(deleted)
    expect(deleted[0]).toEqual({ status: 204, unchanged: false })
    expect(deleted[0]?.resource).toBeUndefined()
    for (const core of cores(deletePair)) {
      expect(core.files.get(REGISTRY)).not.toContain('kimi:')
    }
  })

  it('creates, updates and deletes alias resources identically', async () => {
    const createPair = adapters()
    const created = await Promise.all(clients(createPair).map((client) => client.applyAliasWrite('fast', [{
      kind: 'addAlias',
      alias: 'fast',
      target: 'gpt5',
      source: 'project-dsh',
    }])))
    allEqual(created)
    expect(created[0]).toMatchObject({ status: 201, unchanged: false })
    expect(created[0]?.resource).toMatchObject({ alias: 'fast', targets: ['gpt5'] })
    for (const core of cores(createPair)) {
      expect(core.files.get(REGISTRY)).toContain('fast: [gpt5]')
    }

    const updatePair = adapters()
    const updated = await Promise.all(clients(updatePair).map((client) => client.applyAliasWrite('smart', [{
      kind: 'remapAlias',
      alias: 'smart',
      target: 'kimi',
    }])))
    allEqual(updated)
    expect(updated[0]).toMatchObject({ status: 200, unchanged: false })
    expect(updated[0]?.resource).toMatchObject({ alias: 'smart', targets: ['kimi'] })
    for (const core of cores(updatePair)) {
      expect(core.files.get(REGISTRY)).toContain('smart: [kimi]')
    }
    const unchangedAlias = await Promise.all(clients(updatePair).map((client) => client.applyAliasWrite('smart', [{
      kind: 'remapAlias',
      alias: 'smart',
      target: 'kimi',
    }])))
    allEqual(unchangedAlias)
    expect(unchangedAlias[0]).toMatchObject({ status: 200, unchanged: true })
    expect(unchangedAlias[0]?.resource).toMatchObject({ alias: 'smart', targets: ['kimi'] })

    const deletePair = adapters()
    const deleted = await Promise.all(clients(deletePair).map((client) => client.applyAliasWrite('smart', [{
      kind: 'deleteAlias',
      alias: 'smart',
    }])))
    allEqual(deleted)
    expect(deleted[0]).toEqual({ status: 204, unchanged: false })
    expect(deleted[0]?.resource).toBeUndefined()
    for (const core of cores(deletePair)) {
      expect(core.files.get(REGISTRY)).not.toContain('smart:')
    }
  })

  it('checks the base before plan rejections and answers 409 stale-plan with zero writes and no report', async () => {
    const pair = adapters()
    const edits: readonly RegistryEdit[] = [{ kind: 'remapAlias', alias: 'smart', target: 'kimi' }]
    const plans = await allPlans(pair, (client) => client.planAliasWrite('smart', edits))
    const base = plans[0]?.base
    if (base === undefined) throw new Error('expected a plan base')
    const withoutSmart = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n  kimi:\n    provider: moonshot\n    model: kimi-2\n    available: false\n'
    for (const core of cores(pair)) core.files.set(REGISTRY, withoutSmart)
    const staleErrors = await Promise.all(clients(pair).map(async (client) => errorShape(await rejectionOf(client.applyAliasWrite('smart', edits, { base })))))
    allEqual(staleErrors)
    expect(staleErrors[0]).toEqual({ status: 409, code: 'stale-plan', message: STALE_PLAN_MESSAGE })
    for (const core of cores(pair)) expect(core.files.get(REGISTRY)).toBe(withoutSmart)

    const rejectedErrors = await Promise.all(clients(pair).map(async (client) => errorShape(await rejectionOf(client.applyAliasWrite('smart', edits)))))
    allEqual(rejectedErrors)
    for (const error of rejectedErrors) {
      expect(error).toMatchObject({ status: 400, code: 'edit-rejected' })
      expect(error).toHaveProperty('rejections')
      expect(error).not.toHaveProperty('report')
    }
  })

  it('maps plan rejections, write-stage failures and post-write digest failures consistently', async () => {
    const rejectedPair = adapters()
    const rejected = await Promise.all(clients(rejectedPair).map(async (client) => errorShape(await rejectionOf(client.applyAliasWrite('smart', [{
      kind: 'remapAlias',
      alias: 'smart',
      target: 'ghost',
    }])))))
    allEqual(rejected)
    for (const error of rejected) {
      expect(error).toMatchObject({ status: 400, code: 'edit-rejected' })
      expect(error).toHaveProperty('rejections')
      expect(error).not.toHaveProperty('report')
    }
    for (const core of cores(rejectedPair)) expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)

    const conflictReport: WriteReport = {
      results: [{ ok: false, file: DOC, code: 'conflict', message: 'file changed on disk since it was composed' } satisfies WriteResult],
      digests: [],
    }
    const conflictPair = adapters(() => coreWithApplyOutcome(createCore(), { kind: 'report', report: conflictReport }))
    const conflicts = await Promise.all(clients(conflictPair).map(async (client) => errorShape(await rejectionOf(client.applyAgentWrite(ALPHA, [DESCRIPTION_EDIT])))))
    allEqual(conflicts)
    for (const error of conflicts) {
      expect(error).toMatchObject({ status: 409, code: 'conflict', message: 'file changed on disk since it was composed', report: conflictReport })
      expect(error).not.toHaveProperty('rejections')
    }
    for (const core of cores(conflictPair)) expect(core.files.get(DOC)).toBe(DOC_TEXT)

    const partialReport: WriteReport = {
      results: [
        { ok: true, file: DOC },
        { ok: false, file: REGISTRY, code: 'io-error', message: 'disk full' },
      ],
      digests: [],
    }
    const partialPair = adapters(() => coreWithApplyOutcome(createCore(), { kind: 'report', report: partialReport }))
    const partial = await Promise.all(clients(partialPair).map(async (client) => errorShape(await rejectionOf(client.applyModelWrite('gpt5', [{
      kind: 'setAvailable',
      modelName: 'gpt5',
      available: false,
    }])))))
    allEqual(partial)
    for (const error of partial) {
      expect(error).toMatchObject({ status: 500, code: 'internal', message: 'disk full', report: partialReport })
    }

    const failedPair = adapters(() => coreWithApplyFailure(createCore()))
    const failures = await Promise.all(clients(failedPair).map(async (client) => errorShape(await rejectionOf(client.applyAgentWrite(ALPHA, [DESCRIPTION_EDIT])))))
    allEqual(failures)
    for (const error of failures) {
      expect(error).toMatchObject({ status: 500, code: 'internal' })
      expect(error).not.toHaveProperty('report')
    }
  })

  it('rejects missing/malformed non-DELETE representations and a DELETE carrying one', async () => {
    const successReport: WriteReport = { results: [{ ok: true, file: DOC }], digests: [] }
    const missingPair = adapters(() => coreWithApplyOutcome(createCore(), { kind: 'report', report: successReport }))
    const missing = await Promise.all(clients(missingPair).map(async (client) => errorShape(await rejectionOf(client.applyAgentWrite(ALPHA, [DESCRIPTION_EDIT])))))
    for (const error of missing) {
      expect(error).toMatchObject({ status: 500, code: 'internal' })
      expect(error).not.toHaveProperty('report')
      expect(error).not.toHaveProperty('rejections')
    }

    const malformedPair = adapters(() => coreWithApplyOutcome(createCore(), {
      kind: 'report',
      report: successReport,
      resource: { agentName: 'alpha', framing: { kind: 'plain' } },
    }))
    const malformed = await Promise.all(clients(malformedPair).map(async (client) => errorShape(await rejectionOf(client.applyAgentWrite(ALPHA, [DESCRIPTION_EDIT])))))
    for (const error of malformed) {
      expect(error).toMatchObject({ status: 500, code: 'internal' })
      expect(error).not.toHaveProperty('report')
      expect(error).not.toHaveProperty('rejections')
    }

    const deleteReport: WriteReport = { results: [{ ok: true, file: REGISTRY }], digests: [] }
    const deletePair = adapters(() => coreWithApplyOutcome(createCore(), {
      kind: 'report',
      report: deleteReport,
      resource: { modelName: 'kimi', provider: 'moonshot', model: 'kimi-2', available: false, source: 'project-dsh', entryETag: null, chunks: [] },
    }))
    const deletes = await Promise.all(clients(deletePair).map(async (client) => errorShape(await rejectionOf(client.applyModelWrite('kimi', [{
      kind: 'deleteModel', modelName: 'kimi',
    }])))))
    for (const error of deletes) {
      expect(error).toMatchObject({ status: 500, code: 'internal' })
      expect(error).not.toHaveProperty('report')
      expect(error).not.toHaveProperty('rejections')
    }
  })

  it('rejects pre-aborted plan and apply calls with the shared AbortError', async () => {
    const pair = adapters()
    const controller = new AbortController()
    controller.abort()
    const calls = [
      ...clients(pair).map((client) => client.planAgentWrite(ALPHA, [DESCRIPTION_EDIT], { signal: controller.signal })),
      ...clients(pair).map((client) => client.applyModelWrite('gpt5', [{ kind: 'setAvailable', modelName: 'gpt5', available: false }], { signal: controller.signal })),
    ]
    const outcomes = await Promise.allSettled(calls)
    for (const outcome of outcomes) {
      expect(outcome.status).toBe('rejected')
      if (outcome.status === 'rejected') expect(isAbortError(outcome.reason)).toBe(true)
    }
    for (const core of cores(pair)) {
      expect(core.files.get(DOC)).toBe(DOC_TEXT)
      expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)
    }
  })

  it('HTTP adapter sends PATCH / POST / DELETE with non-GET marker fences and passes server digests through', async () => {
    const requests: { readonly url: URL; readonly method: string; readonly headers: Record<string, string>; readonly body: Record<string, unknown> }[] = []
    const plan: WritePlan = { entries: [], rejections: [], base: 'wbase:v1:b3s:opaque' }
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      requests.push({
        url,
        method: init?.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {},
      })
      const path = url.pathname
      if (path.endsWith('/write-plans')) {
        return new Response(JSON.stringify(plan), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (path.includes('/agents/')) {
        const representation = {
          agentName: 'alpha',
          name: 'Alpha',
          description: 'first',
          source: 'project-dsh',
          origin: 'user',
          providerId: 'project-dsh',
          path: DOC,
          extra: {},
          entryETag: 'b3s:opaque',
          chunks: [{ slot: 0, etag: 'b3s:opaque' }],
          diagnostics: { errors: 0, hints: 0 },
          unchanged: true,
        }
        return new Response(JSON.stringify(representation), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return new Response(JSON.stringify({
        modelName: 'fresh',
        provider: 'vendor',
        model: 'm',
        available: true,
        source: 'project-dsh',
        path: REGISTRY,
        entryETag: 'b3s:model',
        chunks: [{ slot: 0, etag: 'b3s:model' }],
      }), { status: 201, headers: { 'content-type': 'application/json' } })
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: fakeFetch, cwd: PROJECT })

    const planned = await http.planAgentWrite(ALPHA, [DESCRIPTION_EDIT])
    expect(planned).toEqual(plan)
    expect(requests[0]?.method).toBe('POST')
    expect(requests[0]?.url.pathname).toBe('/agent-atelier/agents/project-dsh/user/alpha/write-plans')
    expect(requests[0]?.url.searchParams.get('cwd')).toBe(PROJECT)
    expect(requests[0]?.body).toEqual({ edits: [DESCRIPTION_EDIT] })
    expect(requests[0]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
    expect(requests[0]?.headers['content-type']).toBe('application/json')

    const applied = await http.applyAgentWrite(ALPHA, [DESCRIPTION_EDIT])
    expect(applied).toEqual({
      status: 200,
      resource: {
        agentName: 'alpha',
        name: 'Alpha',
        description: 'first',
        source: 'project-dsh',
        origin: 'user',
        providerId: 'project-dsh',
        path: DOC,
        extra: {},
        entryETag: 'b3s:opaque',
        chunks: [{ slot: 0, etag: 'b3s:opaque' }],
        diagnostics: { errors: 0, hints: 0 },
      },
      unchanged: true,
    })
    expect(requests[1]?.method).toBe('PATCH')
    expect(requests[1]?.url.pathname).toBe('/agent-atelier/agents/project-dsh/user/alpha')
    expect(requests[1]?.body).toEqual({ edits: [DESCRIPTION_EDIT] })
    expect(requests[1]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
    expect(requests[1]?.headers['content-type']).toBe('application/json')

    const created = await http.applyModelWrite('fresh', [{ kind: 'addModel', modelName: 'fresh', provider: 'vendor', model: 'm', source: 'project-dsh' }])
    expect(created.status).toBe(201)
    expect(requests[2]?.method).toBe('POST')
    expect(requests[2]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
    expect(requests[2]?.headers['content-type']).toBe('application/json')

    const deleted = await http.applyModelWrite('kimi', [{ kind: 'deleteModel', modelName: 'kimi' }])
    expect(deleted).toEqual({ status: 204, unchanged: false })
    expect(requests[3]?.method).toBe('DELETE')
    expect(requests[3]?.url.pathname).toBe('/agent-atelier/models/kimi')
    expect(requests[3]?.url.searchParams.get('cwd')).toBe(PROJECT)
    expect(requests[3]?.body).toEqual({ edits: [{ kind: 'deleteModel', modelName: 'kimi' }] })
    expect(requests[3]?.headers[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
    expect(requests[3]?.headers['content-type']).toBe('application/json')
  })
})
