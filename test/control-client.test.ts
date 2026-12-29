import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  errorMessage,
  isAbortError,
} from '../src/control/client-contract/client-errors.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { ControlClientError, createControlHandler, createMemoryControlClient, isDiagnosticReadCapable } from '../src/control/index.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { AgentAtelierRpcNamespace, ControlClientWithCapabilities, ControlCore, RpcControlResult } from '../src/control/index.ts'
import type { PromptPreviewView } from '../src/contract/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const fixture = createControlFixture({ projectRoot: '/client-proj', dshHome: '/client-home' })
const {
  projectRoot: PROJECT,
  docPath: DOC,
  registryPath: REGISTRY,
  docText: DOC_TEXT,
  createCore,
} = fixture

const DESCRIPTION_EDIT = {
  kind: 'setFrontmatterField',
  agentName: 'alpha',
  field: 'description',
  value: 'second',
} as const

const BETA_DOC = join(fixture.agentsDir, 'beta', 'beta.agent.md')
const BETA_DOC_TEXT = '---\nname: Beta\ndescription: first\n---\nBeta body\n'
const BETA_EDIT = {
  kind: 'setFrontmatterField',
  agentName: 'beta',
  field: 'description',
  value: 'beta second',
} as const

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

interface AdapterPair {
  readonly memory: ControlClientWithCapabilities
  readonly http: ControlClientWithCapabilities
  readonly rpc: ControlClientWithCapabilities
  readonly memoryCore: InMemoryControlCore
  readonly httpCore: InMemoryControlCore
  readonly rpcCore: InMemoryControlCore
}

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
      planGroupSelection: (request, cwd, signal) => wrap(() => service.planGroupSelection(request, cwd, signal)),
      applyGroupSelection: (request, cwd, signal) => service.applyGroupSelection(request, cwd, signal),
      applyGroupAvailability: (request, cwd, signal) => wrap(() => service.applyGroupAvailability(request, cwd, signal)),
      planModelWrite: (modelName, edits, cwd, signal) =>
        wrap(() => service.planModelWrite(modelName, edits, cwd, signal)),
      applyModelWrite: (modelName, edits, base, cwd, signal) =>
        wrap(() => service.applyModelWrite(modelName, edits, base, cwd, signal)),
      planAliasWrite: (alias, edits, cwd, signal) =>
        wrap(() => service.planAliasWrite(alias, edits, cwd, signal)),
      applyAliasWrite: (alias, edits, base, cwd, signal) =>
        wrap(() => service.applyAliasWrite(alias, edits, base, cwd, signal)),
    },
  }
}

/** One fixture mounted behind all three adapters, each over its own files. */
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

const TWO_AGENT_FIXTURE = createControlFixture({
  projectRoot: PROJECT,
  dshHome: fixture.dshHome,
  extraFiles: { [BETA_DOC]: BETA_DOC_TEXT },
})

const ALPHA_PLAN_ENTRY = {
  agentName: 'alpha',
  file: DOC,
  content: '---\nname: Alpha\ndescription: second\n---\nAlpha body\n',
  blockIds: ['frontmatter'],
  baseText: DOC_TEXT,
}
const BETA_PLAN_ENTRY = {
  agentName: 'beta',
  file: BETA_DOC,
  content: '---\nname: Beta\ndescription: beta second\n---\nBeta body\n',
  blockIds: ['frontmatter'],
  baseText: BETA_DOC_TEXT,
}

const PLAN_CONTRACTS = [
  {
    name: 'unknown agent returns an unknown-agent rejection as data',
    lead: 'ghost',
    edits: [{ kind: 'setFrontmatterField', agentName: 'ghost', field: 'description', value: 'second' }] as const,
    expected: {
      entries: [],
      rejections: [{ code: 'unknown-agent', message: 'unknown agent: "ghost"', editIndex: 0 }],
    },
  },
  {
    name: 'a lead parameter that disagrees with the edit does not narrow the plan',
    lead: 'alpha',
    edits: [BETA_EDIT],
    expected: { entries: [BETA_PLAN_ENTRY], rejections: [] },
  },
  {
    name: 'mixed-agent edits plan one entry per document in edit order',
    lead: 'alpha',
    edits: [DESCRIPTION_EDIT, BETA_EDIT],
    expected: { entries: [ALPHA_PLAN_ENTRY, BETA_PLAN_ENTRY], rejections: [] },
  },
] as const

describe('control client adapters', () => {
  it('snapshot returns the same domain data through both adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([pair.memory.snapshot(), pair.http.snapshot(), pair.rpc.snapshot()])

    expect(memory.agents.map((agent) => agent.agentName)).toEqual(['alpha'])
    expect(http.agents.map((agent) => agent.agentName)).toEqual(['alpha'])
    expect(rpc.agents.map((agent) => agent.agentName)).toEqual(['alpha'])
    expect(http.models.map((model) => model.modelName)).toEqual(memory.models.map((model) => model.modelName))
    expect(rpc.models.map((model) => model.modelName)).toEqual(memory.models.map((model) => model.modelName))
    expect(http.findings).toEqual(memory.findings)
    expect(rpc.findings).toEqual(memory.findings)
  })

  it('compose returns the byte-exact document through both adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([pair.memory.compose('alpha'), pair.http.compose('alpha'), pair.rpc.compose('alpha')])

    expect(http.agentName).toBe(memory.agentName)
    expect(rpc.agentName).toBe(memory.agentName)
    expect(http.frontmatterText).toBe(memory.frontmatterText)
    expect(rpc.frontmatterText).toBe(memory.frontmatterText)
    expect(http.bodyText).toBe(memory.bodyText)
    expect(rpc.bodyText).toBe(memory.bodyText)
    expect(http.baseText).toBe(memory.baseText)
    expect(rpc.baseText).toBe(memory.baseText)
  })

  it('chainReport returns the same report and exhaustion through both adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([pair.memory.chainReport('alpha'), pair.http.chainReport('alpha'), pair.rpc.chainReport('alpha')])

    expect(http).toEqual(memory)
    expect(rpc).toEqual(memory)
    expect(memory.exhausted).toBe(true)
    expect(memory.report.selectedBy).toBe('none')
  })

  it('promptLineage returns the same projected view through all three adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.promptLineage(),
      pair.http.promptLineage(),
      pair.rpc.promptLineage(),
    ])

    expect(http).toEqual(memory)
    expect(rpc).toEqual(memory)
    expect(memory.cwd).toBe(PROJECT)
    expect(memory.models.map((model) => model.name)).toEqual(['gpt5'])
    expect(memory.layers.map((layer) => layer.source)).toEqual(['project-dsh', 'user-dsh'])

    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.promptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.promptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.promptLineage({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })

  it('memory promptPreview passes the normalized cwd to the injected read face', async () => {
    const seen: (string | undefined)[] = []
    const memory = createMemoryControlClient(createCore(), {
      preview: async (_agentName, options) => {
        seen.push(options?.cwd)
        return { agentName: 'alpha' } as unknown as PromptPreviewView
      },
    })

    await memory.promptPreview('alpha', { cwd: 'relative/path' })
    await memory.promptPreview('alpha', { cwd: '' })
    await memory.promptPreview('alpha', { cwd: '/abs/ok' })
    await memory.promptPreview('alpha')
    expect(seen).toEqual([undefined, undefined, '/abs/ok', undefined])
  })

  it('readPromptLineage returns fresh tokens through all adapters and honours abort', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.readPromptLineage(),
      pair.http.readPromptLineage(),
      pair.rpc.readPromptLineage(),
    ])

    expect(memory.kind).toBe('fresh')
    expect(http.kind).toBe('fresh')
    expect(rpc.kind).toBe('fresh')
    if (memory.kind !== 'fresh' || http.kind !== 'fresh' || rpc.kind !== 'fresh') throw new Error('expected fresh lineage reads')
    expect(memory.token).toBe(http.token)
    expect(rpc.token).toBe(http.token)
    expect(memory.value).toEqual(http.value)
    expect(rpc.value).toEqual(http.value)

    const cached = await pair.http.readPromptLineage({ ifNoneMatch: http.token })
    expect(cached).toEqual({ kind: 'not-modified', token: http.token })

    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.readPromptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.readPromptLineage({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.readPromptLineage({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })

  it('changes the content manifest token on successful writes but invalidate only clears caches', async () => {
    const pair = adapters()
    const tokenOf = async (): Promise<string> => {
      const read = await pair.memory.readPromptLineage()
      if (read.kind !== 'fresh') throw new Error('expected a fresh memory lineage read')
      return read.token
    }
    const before = await tokenOf()

    await expect(pair.memory.applyRegistryEdit({ kind: 'setAvailable', modelName: 'ghost', available: false }))
      .rejects.toMatchObject({ status: 404, code: 'not-found' })
    expect(await tokenOf()).toBe(before)

    await pair.memory.applyRegistryEdit({ kind: 'setAvailable', modelName: 'gpt5', available: false })
    const afterWrite = await tokenOf()
    expect(afterWrite).not.toBe(before)

    await pair.memory.invalidate()
    expect(await tokenOf()).toBe(afterWrite)
  })

  it('invalidate(options?) clears the requested cwd scope or user-global through all three adapters', async () => {
    const secondProject = '/client-proj-b'
    const files = {
      ...fixture.files,
      [join(secondProject, '.git')]: '',
      [join(secondProject, '.dsh', 'agents', 'registry.yaml')]: 'models:\n  beta:\n    provider: p\n    model: m\n',
    }
    const makeCore = () => fixture.createCore({ files })
    const memoryCore = makeCore()
    const httpCore = makeCore()
    const rpcCore = makeCore()
    const adapters = [
      { client: createMemoryControlClient(memoryCore), core: memoryCore },
      { client: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: bridge(httpCore) }), core: httpCore },
      { client: createRpcControlClient({ remote: rpcRemoteOf(rpcCore) }), core: rpcCore },
    ]
    const addAgent = (core: InMemoryControlCore, root: string, name: string): void => {
      core.files.set(join(root, name, `${name}.agent.md`), `---\nname: ${name}\n---\nbody\n`)
    }
    const names = async (client: (typeof adapters)[number]['client'], cwd?: string): Promise<string[]> =>
      (await client.listAgents(cwd === undefined ? undefined : { cwd })).agents.map((agent) => agent.agentName)

    for (const { client, core } of adapters) {
      await names(client, secondProject)
      await names(client, PROJECT)
      await names(client)
      addAgent(core, join(secondProject, '.dsh', 'agents'), 'extra-b')
      addAgent(core, fixture.agentsDir, 'extra-a')
      addAgent(core, join(fixture.dshHome, 'agents'), 'extra-user')

      await client.invalidate({ cwd: secondProject })
      expect(await names(client, secondProject)).toContain('extra-b')
      expect(await names(client, PROJECT)).not.toContain('extra-a')
      expect(await names(client)).not.toContain('extra-user')

      addAgent(core, fixture.agentsDir, 'extra-a-2')
      addAgent(core, join(fixture.dshHome, 'agents'), 'extra-user-2')
      await client.invalidate()
      expect(await names(client)).toContain('extra-user-2')
      expect(await names(client, PROJECT)).not.toContain('extra-a-2')
    }
  })

  it('readSnapshot returns the state payload {cwd, scope} and the same content token through all adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.readSnapshot(),
      pair.http.readSnapshot(),
      pair.rpc.readSnapshot(),
    ])
    for (const read of [memory, http, rpc]) {
      expect(read.kind).toBe('fresh')
      if (read.kind !== 'fresh') throw new Error('expected fresh state read')
      expect(read.value).toEqual({ cwd: PROJECT, scope: { cwd: PROJECT, projectRoot: PROJECT } })
      expect(read.token).toMatch(/^b3s:[A-Za-z0-9_-]{43}$/u)
    }
    if (memory.kind !== 'fresh' || http.kind !== 'fresh' || rpc.kind !== 'fresh') throw new Error('expected fresh state reads')
    expect(memory.token).toBe(http.token)
    expect(rpc.token).toBe(http.token)
  })

  it('diagnostic read port returns the same findings / assemblies / models / aliases through all three adapters', async () => {
    const pair = adapters()
    const [memoryFindings, httpFindings, rpcFindings] = await Promise.all([
      pair.memory.readFindings(),
      pair.http.readFindings(),
      pair.rpc.readFindings(),
    ])
    expect(httpFindings).toEqual(memoryFindings)
    expect(rpcFindings).toEqual(memoryFindings)
    expect(memoryFindings.findings.length).toBeGreaterThan(0)

    const [memoryAssemblies, httpAssemblies, rpcAssemblies] = await Promise.all([
      pair.memory.readAssemblies(),
      pair.http.readAssemblies(),
      pair.rpc.readAssemblies(),
    ])
    expect(httpAssemblies).toEqual(memoryAssemblies)
    expect(rpcAssemblies).toEqual(memoryAssemblies)

    const [memoryModels, httpModels, rpcModels] = await Promise.all([
      pair.memory.readModels(),
      pair.http.readModels(),
      pair.rpc.readModels(),
    ])
    expect(httpModels).toEqual(memoryModels)
    expect(rpcModels).toEqual(memoryModels)
    expect(memoryModels.models.map((model) => model.modelName)).toEqual(['gpt5'])

    const [memoryAliases, httpAliases, rpcAliases] = await Promise.all([
      pair.memory.readAliases(),
      pair.http.readAliases(),
      pair.rpc.readAliases(),
    ])
    expect(httpAliases).toEqual(memoryAliases)
    expect(rpcAliases).toEqual(memoryAliases)
    for (const client of [pair.memory, pair.http, pair.rpc]) expect(isDiagnosticReadCapable(client)).toBe(true)

    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.readFindings({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.readFindings({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.readFindings({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) expect(isAbortError(error)).toBe(true)
  })

  it('plan previews identical entries and rejections without writing', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.plan('alpha', [DESCRIPTION_EDIT]),
      pair.http.plan('alpha', [DESCRIPTION_EDIT]),
      pair.rpc.plan('alpha', [DESCRIPTION_EDIT]),
    ])

    expect(http.entries).toEqual(memory.entries)
    expect(rpc.entries).toEqual(memory.entries)
    expect(http.rejections).toEqual(memory.rejections)
    expect(rpc.rejections).toEqual(memory.rejections)
    expect(pair.memoryCore.files.get(DOC)).toBe(DOC_TEXT)
    expect(pair.httpCore.files.get(DOC)).toBe(DOC_TEXT)
    expect(pair.rpcCore.files.get(DOC)).toBe(DOC_TEXT)
  })

  it.each(PLAN_CONTRACTS)('plan contract across memory / http / rpc: $name', async ({ lead, edits, expected }) => {
    const pair = adapters(() => TWO_AGENT_FIXTURE.createCore())
    const outcomes = await Promise.allSettled([
      pair.memory.plan(lead, edits),
      pair.http.plan(lead, edits),
      pair.rpc.plan(lead, edits),
    ])

    // All three adapters take the same Promise branch and return the same plan.
    for (const outcome of outcomes) {
      expect(outcome.status).toBe('fulfilled')
      if (outcome.status === 'fulfilled') expect(outcome.value).toEqual(expected)
    }
    const [memory, http, rpc] = outcomes.map((outcome) => outcome.status === 'fulfilled' ? outcome.value : undefined)
    expect(http?.entries).toEqual(memory?.entries)
    expect(rpc?.entries).toEqual(memory?.entries)
    expect(http?.rejections).toEqual(memory?.rejections)
    expect(rpc?.rejections).toEqual(memory?.rejections)

    // Planning is a preview: no adapter touches the workspace files.
    for (const core of [pair.memoryCore, pair.httpCore, pair.rpcCore]) {
      expect(core.files.get(DOC)).toBe(DOC_TEXT)
      expect(core.files.get(BETA_DOC)).toBe(BETA_DOC_TEXT)
    }
  })

  it('commit writes identical bytes through both adapters', async () => {
    const pair = adapters()
    const [memory, http, rpc] = await Promise.all([
      pair.memory.commit([DESCRIPTION_EDIT]),
      pair.http.commit([DESCRIPTION_EDIT]),
      pair.rpc.commit([DESCRIPTION_EDIT]),
    ])

    expect(http).toEqual(memory)
    expect(rpc).toEqual(memory)
    expect(pair.memoryCore.files.get(DOC)).toBe(pair.httpCore.files.get(DOC))
    expect(pair.rpcCore.files.get(DOC)).toBe(pair.httpCore.files.get(DOC))
    expect(pair.httpCore.files.get(DOC)).toContain('description: second')
  })

  it('applyRegistryEdit lands the same registry bytes through both adapters', async () => {
    const pair = adapters()
    const edit = { kind: 'setAvailable', modelName: 'gpt5', available: false } as const
    const [memory, http, rpc] = await Promise.all([
      pair.memory.applyRegistryEdit(edit),
      pair.http.applyRegistryEdit(edit),
      pair.rpc.applyRegistryEdit(edit),
    ])

    expect(http).toEqual(memory)
    expect(rpc).toEqual(memory)
    expect(pair.memoryCore.files.get(REGISTRY)).toBe(pair.httpCore.files.get(REGISTRY))
    expect(pair.rpcCore.files.get(REGISTRY)).toBe(pair.httpCore.files.get(REGISTRY))
    expect(pair.httpCore.files.get(REGISTRY)).toContain('available: false')
  })

  it('keeps plan rejections as data but rejects a commit that would drop edits', async () => {
    const pair = adapters()
    const unknown = [{ ...DESCRIPTION_EDIT, agentName: 'ghost' }]

    const planned = await Promise.all([
      pair.memory.plan('ghost', unknown),
      pair.http.plan('ghost', unknown),
      pair.rpc.plan('ghost', unknown),
    ])
    for (const plan of planned) {
      expect(plan.entries).toEqual([])
      expect(plan.rejections.map((rejection) => rejection.code)).toEqual(['unknown-agent'])
    }

    await expect(pair.memory.commit(unknown)).rejects.toMatchObject({ status: 400, code: 'edit-rejected' })
    await expect(pair.http.commit(unknown)).rejects.toMatchObject({ status: 400, code: 'edit-rejected' })
    await expect(pair.rpc.commit(unknown)).rejects.toMatchObject({ status: 400, code: 'edit-rejected' })
  })

  it('maps an unknown agent to a 404 client error through both adapters', async () => {
    const pair = adapters()
    const memory = pair.memory.compose('ghost')
    const http = pair.http.compose('ghost')
    const rpc = pair.rpc.compose('ghost')
    await expect(memory).rejects.toBeInstanceOf(ControlClientError)
    await expect(memory).rejects.toMatchObject({ status: 404, code: 'not-found' })
    await expect(http).rejects.toMatchObject({ status: 404, code: 'not-found' })
    await expect(rpc).rejects.toMatchObject({ status: 404, code: 'not-found' })

    await expect(pair.memory.chainReport('ghost')).rejects.toMatchObject({ status: 404, code: 'not-found' })
    await expect(pair.http.chainReport('ghost')).rejects.toMatchObject({ status: 404, code: 'not-found' })
    await expect(pair.rpc.chainReport('ghost')).rejects.toMatchObject({ status: 404, code: 'not-found' })
  })

  it('maps a read-only refusal to the same 409 code through both adapters', async () => {
    const readOnly: ControlCore['commit'] = async () => ({ results: [{ ok: false, file: DOC, code: 'read-only', message: 'file is read-only' }], digests: [] })
    const memory = createMemoryControlClient({ ...createCore(), commit: readOnly }, { cwd: PROJECT })
    const http = createHttpControlClient({
      baseUrl: 'http://host/agent-atelier',
      fetchImpl: bridge({ ...createCore(), commit: readOnly }),
      cwd: PROJECT,
    })
    const rpc = createRpcControlClient({
      remote: rpcRemoteOf({ ...createCore(), commit: readOnly }),
      cwd: PROJECT,
    })

    await expect(memory.commit([DESCRIPTION_EDIT])).rejects.toMatchObject({ status: 409, code: 'read-only' })
    await expect(http.commit([DESCRIPTION_EDIT])).rejects.toMatchObject({ status: 409, code: 'read-only' })
    await expect(rpc.commit([DESCRIPTION_EDIT])).rejects.toMatchObject({ status: 409, code: 'read-only' })
  })

  it('sends the shared mutation marker the wire enforces, on mutations only', async () => {
    const sent: Record<string, string>[] = []
    const core = createCore()
    const recording: typeof fetch = async (input, init) => {
      sent.push(Object.fromEntries(new Headers(init?.headers).entries()))
      return await bridge(core)(input, init)
    }
    const http = createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl: recording, cwd: PROJECT })

    await expect(http.compose('alpha')).resolves.toMatchObject({ agentName: 'alpha' })
    await http.snapshot()
    expect(sent[0]?.[CLIENT_MARKER_HEADER]).toBe(CLIENT_MARKER_VALUE)
    expect(sent[1]?.[CLIENT_MARKER_HEADER]).toBeUndefined()
  })

  it('rejects pre-aborted calls with the same abort name and message through both adapters', async () => {
    const pair = adapters()
    const controller = new AbortController()
    controller.abort()
    const errors = await Promise.all([
      pair.memory.snapshot({ signal: controller.signal }).catch((error: unknown) => error),
      pair.http.snapshot({ signal: controller.signal }).catch((error: unknown) => error),
      pair.rpc.snapshot({ signal: controller.signal }).catch((error: unknown) => error),
    ])
    for (const error of errors) {
      expect(isAbortError(error)).toBe(true)
      expect(errorMessage(error)).toBe('The operation was aborted')
    }
  })

  it('maps an RPC cancelled result and an in-flight abort to the shared AbortError', async () => {
    const base = rpcRemoteOf(createCore())['agent-atelier']
    const cancelled = createRpcControlClient({
      remote: {
        'agent-atelier': {
          ...base,
          snapshot: async () => ({ ok: false, error: { code: 'gateway/cancelled', message: 'cancelled' } }),
        },
      },
    })
    await expect(cancelled.snapshot()).rejects.toMatchObject({ name: 'AbortError' })

    const controller = new AbortController()
    const pending = createRpcControlClient({
      remote: {
        'agent-atelier': {
          ...base,
          compose: (_agentName, _cwd, signal) => new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => {
              const error = new Error('The operation was aborted')
              error.name = 'AbortError'
              reject(error)
            }, { once: true })
          }),
        },
      },
    }).compose('alpha', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})
