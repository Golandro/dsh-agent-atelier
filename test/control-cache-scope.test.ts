import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createAgentRegistryService, createAliasRegistryService, findProjectRoot } from '../src/catalog/index.ts'
import { createControlCore, createGenericPolicyManager, createPolicyManagers } from '../src/control/index.ts'
import { CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE } from '../src/control/client-contract/client-errors.ts'
import { createControlHandler } from '../src/control/index.ts'
import { dispatchControlRequest } from '../src/dsh/host/wire.ts'
import { createAgentProviders } from '../src/providers/index.ts'
import { createFileSystemAgentProvider } from '../src/providers/fs/index.ts'
import { createMemoryFileSystem } from './support/memory.ts'

import type { AgentRegistry } from '../src/contract/index.ts'

const PROJ_A = resolve('/cache-proj-a')
const PROJ_B = resolve('/cache-proj-b')
const HOME = resolve('/cache-home')
const A_AGENTS = join(PROJ_A, '.dsh', 'agents')
const B_AGENTS = join(PROJ_B, '.dsh', 'agents')
const USER_AGENTS = join(HOME, 'agents')
const A_REGISTRY = join(A_AGENTS, 'registry.yaml')
const B_REGISTRY = join(B_AGENTS, 'registry.yaml')
const USER_REGISTRY = join(USER_AGENTS, 'registry.yaml')
const A_DOC = join(A_AGENTS, 'alpha', 'alpha.agent.md')

const DOC_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'

const A_REGISTRY_TEXT = `models:
  shared:
    provider: p
    model: m-a
    modelGroup: team
  team-a:
    provider: p
    model: m-team-a
    modelGroup: team
  proj-only:
    provider: p
    model: m-proj-only
    modelGroup: proj-only
`

const B_REGISTRY_TEXT = `models:
  shared:
    provider: p
    model: m-b
`

const USER_REGISTRY_TEXT = `models:
  user-only:
    provider: p
    model: m-u
  team-u:
    provider: p
    model: m-team-u
    modelGroup: team
`

function agentDoc(name: string): string {
  return `---\nname: ${name}\n---\nbody\n`
}

interface Calls {
  readonly agent: (string | undefined)[]
  readonly alias: (string | undefined)[]
}

function createHarness(agentsHome: string = join(HOME, '.agents')) {
  const initial = {
    [join(PROJ_A, '.git')]: '',
    [join(PROJ_B, '.git')]: '',
    [A_DOC]: DOC_TEXT,
    [A_REGISTRY]: A_REGISTRY_TEXT,
    [B_REGISTRY]: B_REGISTRY_TEXT,
    [USER_REGISTRY]: USER_REGISTRY_TEXT,
  }
  const { files, fileSystem } = createMemoryFileSystem(initial)
  const providers = createAgentProviders()
  providers.registerAgentProvider(() =>
    createFileSystemAgentProvider({
      id: 'project-dsh',
      source: 'project-dsh',
      rank: 0,
      trust: 'untrusted',
      origin: 'user',
      resolveRoot: (root) => (root === undefined ? undefined : join(root, '.dsh', 'agents')),
      selectFileSystem: () => fileSystem,
    }),
  )
  providers.registerAgentProvider(() =>
    createFileSystemAgentProvider({
      id: 'user-dsh',
      source: 'user-dsh',
      rank: 1,
      trust: 'untrusted',
      origin: 'user',
      resolveRoot: () => join(HOME, 'agents'),
      selectFileSystem: () => fileSystem,
    }),
  )
  providers.registerAgentProvider(() =>
    createFileSystemAgentProvider({
      id: 'user-agents',
      source: 'user-agents',
      rank: 2,
      trust: 'untrusted',
      origin: 'user',
      resolveRoot: () => join(agentsHome, 'agents'),
      selectFileSystem: () => fileSystem,
    }),
  )
  const agentReal = createAgentRegistryService({ providers, nodeFileSystem: fileSystem })
  const aliasReal = createAliasRegistryService({ nodeFileSystem: fileSystem }, { dshHome: HOME })
  const calls: Calls = { agent: [], alias: [] }
  const agentRegistry: AgentRegistry = {
    ...agentReal,
    invalidate(key?: string) {
      calls.agent.push(key)
      agentReal.invalidate(key)
    },
  }
  const aliasRegistry = {
    ...aliasReal,
    invalidate(key?: string) {
      calls.alias.push(key)
      aliasReal.invalidate(key)
    },
  }
  const policyManagers = createPolicyManagers(createGenericPolicyManager({ fileSystem }))
  const core = createControlCore({
    agentRegistry,
    aliasRegistry,
    fileSystem,
    resolveProjectRoot: () => PROJ_A,
    resolveProjectRootFor: async (cwd) => await findProjectRoot(resolve(cwd), fileSystem),
    resolveDshHome: () => HOME,
    resolveAgentsHome: () => agentsHome,
    resolvePolicyManagers: () => policyManagers,
    policyManagers,
  })
  const resetCalls = (): void => {
    calls.agent.length = 0
    calls.alias.length = 0
  }
  const agentNamesOf = async (cwd: string | null | undefined): Promise<string[]> =>
    (await core.listAgents({ cwd })).agents.map((agent) => agent.agentName)
  const addAgent = (root: string, name: string): void => {
    files.set(join(root, name, `${name}.agent.md`), agentDoc(name))
  }
  return { core, files, calls, resetCalls, agentNamesOf, addAgent }
}

function markerHeaders(): Record<string, string> {
  return { [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE }
}

function jsonHeaders(): Record<string, string> {
  return { [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE, 'content-type': 'application/json' }
}

async function callCache(
  core: ReturnType<typeof createHarness>['core'],
  search: URLSearchParams,
) {
  return await dispatchControlRequest({
    control: core,
    method: 'DELETE',
    pathname: '/agent-atelier/cache',
    search,
    headers: markerHeaders(),
    bodyText: null,
    scanId: 1,
  })
}

describe('cache scope partitioning and invalidation (#277)', () => {
  it('DELETE /cache?cwd= clears only the resolved project key and validates the query', async () => {
    const h = createHarness()
    await h.agentNamesOf(PROJ_A)
    await h.agentNamesOf(PROJ_B)
    await h.agentNamesOf(null)

    h.addAgent(A_AGENTS, 'extra-a')
    h.addAgent(B_AGENTS, 'extra-b')
    h.addAgent(USER_AGENTS, 'extra-user')
    h.files.set(join(PROJ_A, 'sub', 'keep'), 'x')

    const cleared = await callCache(h.core, new URLSearchParams({ cwd: join(PROJ_A, 'sub') }))
    expect(cleared.status).toBe(204)
    expect(cleared.body).toBeUndefined()
    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a')
    expect(await h.agentNamesOf(PROJ_B)).not.toContain('extra-b')
    expect(await h.agentNamesOf(PROJ_B)).not.toContain('extra-user')
    expect(await h.agentNamesOf(null)).not.toContain('extra-user')

    // Bad / missing / nonexistent cwd all fall back to the user-global key.
    for (const search of [
      new URLSearchParams(),
      new URLSearchParams({ cwd: 'relative/path' }),
      new URLSearchParams({ cwd: join(PROJ_A, 'missing') }),
      new URLSearchParams({ cwd: '/abs\u0000bad' }),
    ]) {
      const suffix = String([...search.keys()].length)
      h.addAgent(USER_AGENTS, `extra-user-${suffix}-${search.get('cwd') === null ? 'none' : 'set'}`)
      const response = await callCache(h.core, search)
      expect(response.status).toBe(204)
      expect(await h.agentNamesOf(null)).toContain('extra-user')
    }

    const duplicate = await callCache(h.core, new URLSearchParams([['cwd', PROJ_A], ['cwd', PROJ_A]]))
    expect(duplicate.status).toBe(400)
    expect((duplicate.body as { error: { code: string } }).error.code).toBe('invalid-request')
    const unknown = await callCache(h.core, new URLSearchParams({ other: '1' }))
    expect(unknown.status).toBe(400)
    expect((unknown.body as { error: { code: string } }).error.code).toBe('invalid-request')
  })

  it('legacy POST /invalidate keeps the full-clear behavior across every scope', async () => {
    const h = createHarness()
    await h.agentNamesOf(PROJ_A)
    await h.agentNamesOf(PROJ_B)
    await h.agentNamesOf(null)

    h.addAgent(A_AGENTS, 'extra-a')
    h.addAgent(B_AGENTS, 'extra-b')
    h.addAgent(USER_AGENTS, 'extra-user')
    const handler = createControlHandler({ core: h.core })
    const response = await dispatchControlRequest({
      control: h.core,
      handler,
      method: 'POST',
      pathname: '/agent-atelier/invalidate',
      search: new URLSearchParams(),
      headers: jsonHeaders(),
      bodyText: '{}',
      scanId: 5,
    })
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ ok: true, scanId: 5 })

    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a')
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-b')
    expect(await h.agentNamesOf(null)).toContain('extra-user')
  })

  it('project-layer writes clear only their project key; user-layer writes cascade every scope', async () => {
    const h = createHarness()
    await h.agentNamesOf(PROJ_A)
    await h.agentNamesOf(PROJ_B)
    await h.agentNamesOf(null)
    h.addAgent(A_AGENTS, 'extra-a')
    h.addAgent(B_AGENTS, 'extra-b')
    h.addAgent(USER_AGENTS, 'extra-user')
    h.resetCalls()

    const projectWrite = await h.core.applyRegistryEdit(
      { kind: 'setAvailable', modelName: 'shared', available: false },
      { cwd: PROJ_A },
    )
    expect(projectWrite.results[0]).toMatchObject({ ok: true })
    expect(h.calls.agent).toEqual([PROJ_A])
    expect(h.calls.alias).toEqual([PROJ_A])
    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a')
    expect(await h.agentNamesOf(PROJ_B)).not.toContain('extra-b')
    expect(await h.agentNamesOf(null)).not.toContain('extra-user')

    h.resetCalls()
    h.addAgent(B_AGENTS, 'extra-b-2')
    h.addAgent(USER_AGENTS, 'extra-user-2')
    const userWrite = await h.core.applyRegistryEdit(
      { kind: 'setAvailable', modelName: 'user-only', available: false },
      { cwd: PROJ_A },
    )
    expect(userWrite.results[0]).toMatchObject({ ok: true })
    expect(h.calls.agent).toEqual([undefined])
    expect(h.calls.alias).toEqual([undefined])
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-b-2')
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-user-2')
    expect(await h.agentNamesOf(null)).toContain('extra-user-2')
  })

  it('legacy commit and resource writes follow the same project/user cascade', async () => {
    const h = createHarness()
    await h.agentNamesOf(PROJ_A)
    await h.agentNamesOf(PROJ_B)
    h.addAgent(A_AGENTS, 'extra-a')
    h.addAgent(B_AGENTS, 'extra-b')

    const doc = await h.core.compose('alpha', { cwd: PROJ_A })
    const plan = h.core.plan(doc, [{ kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' }])
    h.resetCalls()
    const committed = await h.core.commit(plan, { cwd: PROJ_A })
    expect(committed.results[0]).toMatchObject({ ok: true })
    expect(h.calls.agent).toEqual([PROJ_A])
    expect(h.calls.alias).toEqual([PROJ_A])
    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a')
    expect(await h.agentNamesOf(PROJ_B)).not.toContain('extra-b')

    h.addAgent(A_AGENTS, 'extra-a-2')
    h.addAgent(B_AGENTS, 'extra-b-2')
    h.resetCalls()
    const resourcePlan = await h.core.planResource({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [{ kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'third' }],
    }, { cwd: PROJ_A })
    const applied = await h.core.applyResourcePlan({
      resource: { kind: 'agent', name: 'alpha' },
      edits: [{ kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'third' }],
      base: resourcePlan.base,
    }, { cwd: PROJ_A })
    expect(applied.kind).toBe('report')
    expect(h.calls.agent).toEqual([PROJ_A])
    expect(h.calls.alias).toEqual([PROJ_A])
    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a-2')
    expect(await h.agentNamesOf(PROJ_B)).not.toContain('extra-b-2')

    // A user-layer resource write from the user-global scope cascades all.
    h.addAgent(B_AGENTS, 'extra-b-3')
    h.resetCalls()
    const userModelPlan = await h.core.planResource({
      resource: { kind: 'model', name: 'user-only' },
      edits: [{ kind: 'setAvailable', modelName: 'user-only', available: false }],
    }, { cwd: null })
    const userModelApplied = await h.core.applyResourcePlan({
      resource: { kind: 'model', name: 'user-only' },
      edits: [{ kind: 'setAvailable', modelName: 'user-only', available: false }],
      base: userModelPlan.base,
    }, { cwd: null })
    expect(userModelApplied.kind).toBe('report')
    expect(h.calls.agent).toEqual([undefined])
    expect(h.calls.alias).toEqual([undefined])
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-b-3')
  })

  it('group selection clears the request scope at entry and cascades by the manager target layer', async () => {
    const h = createHarness()
    await h.agentNamesOf(PROJ_A)
    await h.agentNamesOf(PROJ_B)
    await h.agentNamesOf(null)
    h.addAgent(A_AGENTS, 'extra-a')
    h.addAgent(B_AGENTS, 'extra-b')
    h.addAgent(USER_AGENTS, 'extra-user')
    h.resetCalls()

    const projectPlan = await h.core.planGroupSelection({
      cwd: PROJ_A,
      group: 'team',
      layer: 'project-dsh',
      operation: 'clear',
    })
    const projectApplied = await h.core.applyGroupSelection({
      cwd: PROJ_A,
      group: 'team',
      layer: 'project-dsh',
      operation: 'clear',
      base: projectPlan.base,
    })
    expect(projectApplied.kind).toBe('report')
    expect(h.calls.agent).toEqual([PROJ_A, PROJ_A])
    expect(h.calls.alias).toEqual([PROJ_A, PROJ_A])
    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a')
    expect(await h.agentNamesOf(PROJ_B)).not.toContain('extra-b')
    expect(await h.agentNamesOf(null)).not.toContain('extra-user')

    h.resetCalls()
    h.addAgent(B_AGENTS, 'extra-b-2')
    h.addAgent(USER_AGENTS, 'extra-user-2')
    const userPlan = await h.core.planGroupSelection({
      cwd: PROJ_A,
      group: 'user-only',
      layer: 'user-dsh',
      operation: 'clear',
    })
    const userApplied = await h.core.applyGroupSelection({
      cwd: PROJ_A,
      group: 'user-only',
      layer: 'user-dsh',
      operation: 'clear',
      base: userPlan.base,
    })
    expect(userApplied.kind).toBe('report')
    expect(h.calls.agent).toEqual([PROJ_A, undefined])
    expect(h.calls.alias).toEqual([PROJ_A, undefined])
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-b-2')
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-user-2')
  })

  it('group availability clears the request scope at entry and cascades for cross-layer writes', async () => {
    const h = createHarness()
    await h.agentNamesOf(PROJ_A)
    await h.agentNamesOf(PROJ_B)
    await h.agentNamesOf(null)
    h.addAgent(A_AGENTS, 'extra-a')
    h.addAgent(B_AGENTS, 'extra-b')
    h.addAgent(USER_AGENTS, 'extra-user')
    h.resetCalls()

    const projectOnly = await h.core.applyGroupAvailability({
      cwd: PROJ_A,
      group: 'proj-only',
      action: 'close',
    })
    expect(projectOnly.kind).toBe('report')
    expect(h.calls.agent).toEqual([PROJ_A, PROJ_A])
    expect(h.calls.alias).toEqual([PROJ_A, PROJ_A])
    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a')
    expect(await h.agentNamesOf(PROJ_B)).not.toContain('extra-b')
    expect(await h.agentNamesOf(null)).not.toContain('extra-user')

    h.resetCalls()
    h.addAgent(B_AGENTS, 'extra-b-2')
    h.addAgent(USER_AGENTS, 'extra-user-2')
    const crossLayer = await h.core.applyGroupAvailability({
      cwd: PROJ_A,
      group: 'team',
      action: 'close',
    })
    expect(crossLayer.kind).toBe('report')
    expect(h.calls.agent).toEqual([PROJ_A, undefined])
    expect(h.calls.alias).toEqual([PROJ_A, undefined])
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-b-2')
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-user-2')
  })

  it('treats a user-agents root overlapping the project .agents/agents root as a user layer', async () => {
    const agentsHome = join(PROJ_A, '.agents')
    const userAgentsRoot = join(agentsHome, 'agents')
    const h = createHarness(agentsHome)
    h.addAgent(userAgentsRoot, 'user-agents-only')
    h.core.invalidate()
    await h.agentNamesOf(PROJ_A)
    await h.agentNamesOf(PROJ_B)
    await h.agentNamesOf(null)
    h.addAgent(A_AGENTS, 'extra-a')
    h.addAgent(B_AGENTS, 'extra-b')

    h.resetCalls()
    const doc = await h.core.compose('user-agents-only', { cwd: PROJ_A })
    const plan = h.core.plan(doc, [{
      kind: 'setFrontmatterField',
      agentName: 'user-agents-only',
      field: 'description',
      value: 'changed',
    }])
    const committed = await h.core.commit(plan, { cwd: PROJ_A })
    expect(committed.results[0]).toMatchObject({ ok: true })
    expect(h.calls.agent).toEqual([undefined])
    expect(h.calls.alias).toEqual([undefined])
    expect(await h.agentNamesOf(PROJ_A)).toContain('extra-a')
    expect(await h.agentNamesOf(PROJ_B)).toContain('extra-b')
  })
})
