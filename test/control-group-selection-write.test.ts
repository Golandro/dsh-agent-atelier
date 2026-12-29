import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  createControlHandler,
  createMemoryControlClient,
  foldGroupSelectionReport,
  groupSelectionResultOrThrow,
  isGroupSelectionCapable,
  InvalidWriteRequestError,
} from '../src/control/index.ts'
import { createHttpControlClient } from '../src/control/client-contract/http-client.ts'
import { createRpcControlClient } from '../src/control/client-contract/rpc-client.ts'
import { createHostEndpoint } from '../src/dsh/host/endpoint.ts'
import { dispatchControlRequest } from '../src/dsh/host/index.ts'
import { CLIENT_MARKER_HEADER, CLIENT_MARKER_VALUE } from '../src/control/client-contract/client-errors.ts'
import {
  groupSelectionInvalidSelectionRejection,
  groupSelectionReportOf,
  groupSelectionUnavailableRejection,
  normalizeGroupSelectionRequest,
  planGroupSelectionTarget,
  resolveGroupSelection,
} from '../src/control/model-group/index.ts'
import { GENERIC_MANAGER_ID, MANAGEMENT_API_VERSION, RESOURCE_KINDS } from '../src/contract/index.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type {
  AgentAtelierRpcNamespace,
  ControlCore,
  GroupSelectionRequest,
  GroupSelectionStreamFrame,
  RpcControlResult,
} from '../src/control/index.ts'
import type { GroupSelectionRecord, PolicyManager, PolicyManagers, PolicyManagerContext, PolicyManagerResult } from '../src/contract/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'

const PROJECT = '/group-proj'
const HOME = '/group-home'

const REGISTRY = `models:
  alpha:
    provider: p
    model: m1
    modelGroup: g
  beta:
    provider: p
    model: m2
    modelGroup: g
  gamma:
    provider: p
    model: m3
    modelGroup: g
  solo:
    provider: p
    model: m4
    modelGroup: solo
`

const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, registryText: REGISTRY })
const STATE_PATH = resolve(join(fixture.agentsDir, 'model-groups.yaml'))

function groupFile(entries: Readonly<Record<string, GroupSelectionRecord>>): string {
  const lines = ['groups:']
  for (const [key, record] of Object.entries(entries)) {
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(record)}`)
  }
  return `${lines.join('\n')}\n`
}

function coreWithState(
  stateText: string,
  overrides: Parameters<typeof fixture.createCore>[0] = {},
): InMemoryControlCore {
  return fixture.createCore({
    ...overrides,
    files: { ...fixture.files, [STATE_PATH]: stateText },
  })
}

function request(
  overrides: Partial<GroupSelectionRequest> & Pick<GroupSelectionRequest, 'operation'>,
): GroupSelectionRequest {
  return {
    cwd: fixture.projectRoot,
    group: 'g',
    layer: 'project-dsh',
    ...overrides,
  }
}

const MARKER = { [CLIENT_MARKER_HEADER]: CLIENT_MARKER_VALUE, 'content-type': 'application/json' }

async function dispatch(
  core: ControlCore,
  method: string,
  pathname: string,
  body: unknown,
  headers: Record<string, string> = MARKER,
) {
  return await dispatchControlRequest({
    control: core,
    method,
    pathname,
    search: new URLSearchParams(),
    headers,
    bodyText: body === undefined ? null : JSON.stringify(body),
    scanId: 1,
  })
}

function rpcRemoteOf(core: ControlCore): { readonly 'agent-atelier': AgentAtelierRpcNamespace } {
  const service = createHostEndpoint(createControlHandler({ core })).service
  const wrap = async <T>(run: () => Promise<T>): Promise<RpcControlResult<T>> => {
    try {
      return { ok: true, value: await run() }
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
        const failure = error as { code: string; message: string; details?: unknown }
        return { ok: false, error: { code: failure.code, message: failure.message, details: failure.details } }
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

function fakeManager(overrides: Partial<PolicyManager> = {}): PolicyManager {
  return {
    id: GENERIC_MANAGER_ID,
    apiVersion: MANAGEMENT_API_VERSION,
    capabilities: { manageConfig: true, atomicApply: true, revision: false, unlink: true, stream: false },
    resources: RESOURCE_KINDS,
    scopes: ['project', 'user'],
    defaultSelectionMode: 'all',
    listLayers: (context: PolicyManagerContext) => [
      {
        name: 'project-dsh',
        source: 'project-dsh' as const,
        path: context.projectRoot === undefined ? undefined : join(context.projectRoot, '.dsh', 'agents', 'model-groups.yaml'),
        writable: true,
      },
      { name: 'user-dsh', source: 'user-dsh' as const, path: join(context.dshHome, 'agents', 'model-groups.yaml'), writable: true },
    ],
    readGroupSelection: async (): Promise<PolicyManagerResult<never>> => ({ outcome: 'ok', value: { kind: 'missing' } as never }),
    listGroupSelections: async (): Promise<PolicyManagerResult<never>> => ({ outcome: 'ok', value: [] as never }),
    applyGroupSelection: async (): Promise<PolicyManagerResult<never>> => ({ outcome: 'ok', value: { groupKey: 'g', layer: 'project-dsh', changed: true } as never }),
    deleteGroupSelection: async (): Promise<PolicyManagerResult<never>> => ({ outcome: 'ok', value: { groupKey: 'g', layer: 'project-dsh', changed: true } as never }),
    unlinkGroupSelection: async (): Promise<PolicyManagerResult<never>> => ({ outcome: 'ok', value: { groupKey: 'g', layer: 'project-dsh', changed: true } as never }),
    ...overrides,
  }
}

function managersOf(manager: PolicyManager): PolicyManagers {
  return {
    apiVersion: MANAGEMENT_API_VERSION,
    genericManager: manager,
    allIn: false,
    registerPolicyManager: () => () => {},
    listPolicyManagers: () => [manager],
    onChange: () => () => {},
  }
}

describe('group selection write face: plan and apply', () => {
  it('derives effective members from the merged snapshot and keeps plan/report pure data', async () => {
    const core = fixture.createCore()
    const plan = await core.planGroupSelection(request({ operation: 'clear' }))
    expect(plan.group).toBe('g')
    expect(plan.layer).toBe('project-dsh')
    expect(plan.operation).toBe('clear')
    expect(plan.effectiveMembers).toEqual(['alpha', 'beta', 'gamma'])
    expect(plan.selection).toEqual({ mode: 'none', active: [] })
    expect(plan.rejections).toEqual([])
    expect(plan.unchanged).toBe(false)
    expect(plan.base).toMatch(/^wbase:v1:/u)
    expect(core.files.has(STATE_PATH)).toBe(false)

    const applied = await core.applyGroupSelection(request({ operation: 'clear', base: plan.base }))
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') return
    expect(applied.report.outcome).toBe('ok')
    expect(applied.report.changed).toBe(true)
    expect(applied.report.writeState).toBe('written')
    expect(applied.report.results).toEqual([{ ok: true, file: STATE_PATH }])
    expect(applied.report.digests).toEqual([])
    expect(applied.report.resolution?.status).toBe('resolved')
    expect(core.files.get(STATE_PATH)).toBe('groups:\n  "g": {"mode":"none"}\n')
  })

  it('converges selectAll/clear/repeated unlink to unchanged without rewriting the state file', async () => {
    const core = coreWithState(groupFile({ g: { mode: 'all', active: [] } }))
    const before = core.files.get(STATE_PATH)
    const plan = await core.planGroupSelection(request({ operation: 'selectAll' }))
    expect(plan.unchanged).toBe(true)
    const applied = await core.applyGroupSelection(request({ operation: 'selectAll' }))
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') return
    expect(applied.report.changed).toBe(false)
    expect(applied.report.writeState).toBe('unchanged')
    expect(applied.report.unchanged).toBe(true)
    expect(applied.report.results).toEqual([{ ok: true, file: STATE_PATH, unchanged: true }])
    expect(core.files.get(STATE_PATH)).toBe(before)

    const cleared = await core.applyGroupSelection(request({ operation: 'clear' }))
    expect(cleared.kind).toBe('report')
    if (cleared.kind !== 'report') return
    expect(cleared.report.changed).toBe(true)
    const clearedText = core.files.get(STATE_PATH)
    expect(clearedText).toContain('"mode":"none"')
    const again = await core.applyGroupSelection(request({ operation: 'clear' }))
    expect(again.kind).toBe('report')
    if (again.kind !== 'report') return
    expect(again.report.unchanged).toBe(true)
    expect(core.files.get(STATE_PATH)).toBe(clearedText)

    // Missing state defaults to all: selectAll is unchanged and does not create a file.
    const fresh = fixture.createCore()
    const missingPlan = await fresh.planGroupSelection(request({ operation: 'selectAll' }))
    expect(missingPlan.unchanged).toBe(true)
    const missingApplied = await fresh.applyGroupSelection(request({ operation: 'selectAll' }))
    expect(missingApplied.kind).toBe('report')
    if (missingApplied.kind === 'report') {
      expect(missingApplied.report.unchanged).toBe(true)
      expect(missingApplied.report.changed).toBe(false)
    }
    expect(fresh.files.has(STATE_PATH)).toBe(false)
  })

  it('invert requires a matching base, converts all/none/custom and keeps stale names', async () => {
    const core = coreWithState(groupFile({ g: { mode: 'all', active: [] } }))
    const plan = await core.planGroupSelection(request({ operation: 'invert' }))
    expect(plan.selection).toEqual({ mode: 'none', active: [] })
    const missingBase = await core.applyGroupSelection(request({ operation: 'invert' }))
    expect(missingBase).toEqual({ kind: 'stale-plan' })
    const wrongBase = await core.applyGroupSelection(request({ operation: 'invert', base: 'wbase:v1:wrong' }))
    expect(wrongBase).toEqual({ kind: 'stale-plan' })
    expect(core.files.get(STATE_PATH)).toBe(groupFile({ g: { mode: 'all', active: [] } }))

    const applied = await core.applyGroupSelection(request({ operation: 'invert', base: plan.base }))
    expect(applied.kind).toBe('report')
    if (applied.kind !== 'report') return
    expect(applied.report.changed).toBe(true)
    expect(applied.report.selection).toEqual({ mode: 'none', active: [] })
    expect(core.files.get(STATE_PATH)).toContain('"mode":"none"')

    const custom = coreWithState(groupFile({ g: { mode: 'custom', active: ['alpha'] } }))
    const customPlan = await custom.planGroupSelection(request({ operation: 'invert' }))
    expect(customPlan.selection).toEqual({ mode: 'custom', active: ['beta', 'gamma'] })
    const fromCustom = await custom.applyGroupSelection(request({ operation: 'invert', base: customPlan.base }))
    expect(fromCustom.kind).toBe('report')
    if (fromCustom.kind === 'report') {
      expect(fromCustom.report.selection).toEqual({ mode: 'custom', active: ['beta', 'gamma'] })
    }

    const stale = coreWithState(groupFile({ g: { mode: 'custom', active: ['alpha', 'ghost'] } }))
    const stalePlan = await stale.planGroupSelection(request({ operation: 'invert' }))
    expect(stalePlan.selection).toEqual({ mode: 'custom', active: ['beta', 'gamma', 'ghost'] })

    const none = coreWithState(groupFile({ g: { mode: 'none', active: [] } }))
    const nonePlan = await none.planGroupSelection(request({ operation: 'invert' }))
    expect(nonePlan.selection).toEqual({ mode: 'all', active: [] })
  })

  it('invert stale-plan wins over plan rejections and performs no writes', async () => {
    const core = fixture.createCore()
    const unknownLayer = request({ operation: 'invert', layer: 'nope' })
    const plan = await core.planGroupSelection(unknownLayer)
    expect(plan.rejections[0]?.code).toBe('unknown-layer')
    expect(await core.applyGroupSelection({ ...unknownLayer, base: 'wbase:v1:stale' })).toEqual({ kind: 'stale-plan' })
    const rejected = await core.applyGroupSelection({ ...unknownLayer, base: plan.base })
    expect(rejected.kind).toBe('plan-rejected')
    if (rejected.kind === 'plan-rejected') expect(rejected.rejections[0]?.code).toBe('unknown-layer')
    expect(core.files.has(STATE_PATH)).toBe(false)
  })

  it('unlink removes explicit selection only and preserves stale/unrelated state', async () => {
    const all = coreWithState(groupFile({ g: { mode: 'all', active: [] } }))
    const fromAll = await all.applyGroupSelection(request({ operation: 'unlink', entry: 'alpha' }))
    expect(fromAll.kind).toBe('report')
    if (fromAll.kind === 'report') expect(fromAll.report.selection).toEqual({ mode: 'custom', active: ['beta', 'gamma'] })

    const solo = coreWithState(groupFile({ solo: { mode: 'all', active: [] } }))
    const last = await solo.applyGroupSelection(request({ group: 'solo', operation: 'unlink', entry: 'solo' }))
    expect(last.kind).toBe('report')
    if (last.kind === 'report') expect(last.report.selection).toEqual({ mode: 'none', active: [] })
    expect(solo.files.get(STATE_PATH)).toContain('"solo"')
    expect(solo.files.get(STATE_PATH)).toContain('"mode":"none"')

    const none = coreWithState(groupFile({ g: { mode: 'none', active: [] } }))
    const text = none.files.get(STATE_PATH)
    const unchanged = await none.applyGroupSelection(request({ operation: 'unlink', entry: 'alpha' }))
    expect(unchanged.kind).toBe('report')
    if (unchanged.kind === 'report') {
      expect(unchanged.report.unchanged).toBe(true)
      expect(unchanged.report.changed).toBe(false)
    }
    expect(none.files.get(STATE_PATH)).toBe(text)

    const stale = coreWithState(groupFile({ g: { mode: 'custom', active: ['ghost', 'alpha'] } }))
    const removedStale = await stale.applyGroupSelection(request({ operation: 'unlink', entry: 'ghost' }))
    expect(removedStale.kind).toBe('report')
    if (removedStale.kind === 'report') expect(removedStale.report.selection).toEqual({ mode: 'custom', active: ['alpha'] })

    const onlyStale = coreWithState(groupFile({ g: { mode: 'custom', active: ['ghost'] } }))
    const onlyStalePlan = await onlyStale.planGroupSelection(request({ operation: 'selectAll' }))
    expect(onlyStalePlan.effectiveMembers).toEqual(['alpha', 'beta', 'gamma'])
    const notFound = await coreWithState(groupFile({ g: { mode: 'custom', active: ['alpha'] } }))
      .planGroupSelection(request({ operation: 'unlink', entry: 'never' }))
    expect(notFound.rejections[0]?.code).toBe('not-found')
    expect(notFound.rejections[0]?.messageKey).toBe('diagnostic.write.notFound.entryMissing')
  })

  it('deleteGroupState explicitly deletes orphan records, and orphan records reject other operations', async () => {
    const orphan = 'orphan-group'
    const core = coreWithState(groupFile({ [orphan]: { mode: 'none', active: [] } }))
    const blocked = await core.planGroupSelection(request({ group: orphan, operation: 'selectAll' }))
    expect(blocked.rejections[0]?.code).toBe('orphan-group-record')
    const plan = await core.planGroupSelection(request({ group: orphan, operation: 'deleteGroupState' }))
    expect(plan.rejections).toEqual([])
    expect(plan.selection).toBeUndefined()
    expect(plan.unchanged).toBe(false)
    const applied = await core.applyGroupSelection(request({ group: orphan, operation: 'deleteGroupState', base: plan.base }))
    expect(applied.kind).toBe('report')
    if (applied.kind === 'report') {
      expect(applied.report.outcome).toBe('ok')
      expect(applied.report.changed).toBe(true)
    }
    expect(core.files.get(STATE_PATH)).not.toContain(orphan)
    const again = await core.planGroupSelection(request({ group: orphan, operation: 'deleteGroupState' }))
    expect(again.rejections[0]?.code).toBe('not-found')
    expect(again.rejections[0]?.messageKey).toBe('diagnostic.write.notFound.groupStateMissing')
  })

  it('rejects invalid keys, unknown groups, unknown layers, read-only layers and corrupt state as data', async () => {
    const core = fixture.createCore()
    const invalidKey = await core.planGroupSelection(request({ group: '', operation: 'selectAll' }))
    expect(invalidKey.rejections[0]?.code).toBe('invalid-group-key')
    expect(invalidKey.rejections[0]?.messageKey).toBe('diagnostic.write.invalidGroupKey')

    const unknownGroup = await core.planGroupSelection(request({ group: 'nobody', operation: 'selectAll' }))
    expect(unknownGroup.rejections[0]?.code).toBe('unknown-group')

    const unknownLayer = await core.planGroupSelection(request({ layer: 'missing', operation: 'selectAll' }))
    expect(unknownLayer.rejections[0]?.code).toBe('unknown-layer')

    const unableToUnlink = await core.planGroupSelection(request({ operation: 'unlink', entry: '' }))
    expect(unableToUnlink.rejections[0]?.code).toBe('invalid-group-entry')

    const readOnly = fixture.createCore({ readOnlyPolicyLayers: ['project-dsh'] })
    const readOnlyPlan = await readOnly.planGroupSelection(request({ operation: 'clear' }))
    expect(readOnlyPlan.rejections[0]?.code).toBe('read-only')
    expect(readOnlyPlan.rejections[0]?.messageKey).toBe('diagnostic.write.readOnly.notUserEditable')
    const readOnlyApply = await readOnly.applyGroupSelection(request({ operation: 'clear' }))
    expect(readOnlyApply.kind).toBe('plan-rejected')

    const corrupt = coreWithState('groups:\n  "g": {"mode":"bogus"}\n')
    const corruptPlan = await corrupt.planGroupSelection(request({ operation: 'clear' }))
    expect(corruptPlan.rejections[0]?.code).toBe('corrupt-group-state')
    expect(corrupt.files.get(STATE_PATH)).toBe('groups:\n  "g": {"mode":"bogus"}\n')
    const duplicate = coreWithState('groups:\n  "g": {"mode":"all"}\n  "g": {"mode":"none"}\n')
    const duplicatePlan = await duplicate.planGroupSelection(request({ operation: 'clear' }))
    expect(duplicatePlan.rejections[0]?.code).toBe('corrupt-group-state')
  })

  it('rejects cross-group/global shapes as envelope errors and invalid operations as data rejections', async () => {
    const core = fixture.createCore()
    await expect(core.planGroupSelection({
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: 'selectAll',
      groups: ['g'],
    } as unknown as GroupSelectionRequest)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    await expect(core.planGroupSelection({
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: { kind: 'selectAll', scope: 'all' },
    } as unknown as GroupSelectionRequest)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    await expect(core.planGroupSelection({
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: 'bogus',
    } as unknown as GroupSelectionRequest)).rejects.toBeInstanceOf(InvalidWriteRequestError)
  })

  it('handles unlinked/capability-missing and manager failure/unknown outcomes without fallback', async () => {
    const unlinked = fixture.createCore({ policyManagers: managersOf(fakeManager({ apiVersion: 0 })) })
    const unlinkedPlan = await unlinked.planGroupSelection(request({ operation: 'clear' }))
    expect(unlinkedPlan.rejections[0]?.code).toBe('unlinked')
    expect(unlinkedPlan.rejections[0]?.outcome).toBe('unlinked')

    const noConfig = fixture.createCore({ policyManagers: managersOf(fakeManager({ capabilities: { manageConfig: false, atomicApply: true, revision: false, unlink: true, stream: false } })) })
    const capabilityPlan = await noConfig.planGroupSelection(request({ operation: 'clear' }))
    expect(capabilityPlan.rejections[0]?.code).toBe('capability-missing')

    const noAtomic = fixture.createCore({ policyManagers: managersOf(fakeManager({ capabilities: { manageConfig: true, atomicApply: false, revision: false, unlink: true, stream: false } })) })
    const atomicPlan = await noAtomic.planGroupSelection(request({ operation: 'clear' }))
    expect(atomicPlan.rejections[0]?.code).toBe('capability-missing')

    const noUnlink = fixture.createCore({ policyManagers: managersOf(fakeManager({ capabilities: { manageConfig: true, atomicApply: true, revision: false, unlink: false, stream: false } })) })
    const unlinkPlan = await noUnlink.planGroupSelection(request({ operation: 'unlink', entry: 'alpha' }))
    expect(unlinkPlan.rejections[0]?.code).toBe('capability-missing')

    const failingRead = fixture.createCore({ policyManagers: managersOf(fakeManager({
      readGroupSelection: async () => { throw new Error('boom') },
    })) })
    const failPlan = await failingRead.planGroupSelection(request({ operation: 'clear' }))
    expect(failPlan.rejections[0]?.code).toBe('manager-failure')

    const unknownRead = fixture.createCore({ policyManagers: managersOf(fakeManager({
      readGroupSelection: async () => ({ outcome: 'unknown' }),
    })) })
    const unknownPlan = await unknownRead.planGroupSelection(request({ operation: 'clear' }))
    expect(unknownPlan.rejections[0]?.code).toBe('manager-unknown')

    const unreadableLayer = fixture.createCore({ policyManagers: managersOf(fakeManager({
      readGroupSelection: async () => ({
        outcome: 'ok',
        value: {
          kind: 'missing',
          diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: 'project-dsh', path: STATE_PATH }],
        },
      }),
    })) })
    const unreadablePlan = await unreadableLayer.planGroupSelection(request({ operation: 'clear' }))
    expect(unreadablePlan.rejections[0]?.code).toBe('unavailable-layer')
  })

  it('keeps manager outcome vocabulary in the report without fabricating local file rows', async () => {
    const failed = fixture.createCore({ policyManagers: managersOf(fakeManager({
      applyGroupSelection: async () => ({
        outcome: 'failure',
        diagnostics: [{ code: 'manager-failure', managerId: GENERIC_MANAGER_ID, layer: 'project-dsh', path: STATE_PATH }],
      }),
    })) })
    const result = await failed.applyGroupSelection(request({ operation: 'clear' }))
    expect(result.kind).toBe('report')
    if (result.kind !== 'report') return
    expect(result.report.outcome).toBe('failure')
    expect(result.report.writeState).toBe('unknown')
    expect(result.report.results).toEqual([{
      ok: false,
      file: STATE_PATH,
      code: 'io-error',
      message: 'failure',
      messageKey: 'diagnostic.write.managerFailure',
    }])
    expect(result.report.path).toBe(STATE_PATH)
    expect(result.report.diagnostics[0]?.code).toBe('manager-failure')
    expect(result.report.selection).toBeUndefined()
    expect(foldGroupSelectionReport(result.report)).toMatchObject({ status: 500, code: 'internal' })
    expect(() => groupSelectionResultOrThrow(result)).toThrow()

    const readOnly = fixture.createCore({ policyManagers: managersOf(fakeManager({
      applyGroupSelection: async () => ({ outcome: 'read-only', diagnostics: [{ code: 'read-only-layer', managerId: GENERIC_MANAGER_ID, layer: 'project-dsh' }] }),
    })) })
    const readOnlyResult = await readOnly.applyGroupSelection(request({ operation: 'clear' }))
    expect(readOnlyResult.kind).toBe('report')
    if (readOnlyResult.kind === 'report') {
      expect(readOnlyResult.report.outcome).toBe('read-only')
      expect(foldGroupSelectionReport(readOnlyResult.report)).toMatchObject({ status: 409, code: 'read-only' })
    }

    const external = fixture.createCore({ policyManagers: managersOf(fakeManager({
      id: 'provider-manager',
      applyGroupSelection: async () => ({ outcome: 'ok', value: { groupKey: 'g', layer: 'provider-layer', path: '/provider/layer.yaml', changed: true } }),
    })) })
    const externalResult = await external.applyGroupSelection(request({ operation: 'clear' }))
    expect(externalResult.kind).toBe('report')
    if (externalResult.kind === 'report') {
      expect(externalResult.report.outcome).toBe('ok')
      expect(externalResult.report.changed).toBe(true)
      expect(externalResult.report.results).toEqual([])
      expect(externalResult.report.path).toBeUndefined()
    }
  })

  it('serializes applies through the single write lock and cancels only before the file boundary', async () => {
    let active = 0
    let maxActive = 0
    const manager = fakeManager({
      applyGroupSelection: async (input): Promise<PolicyManagerResult<never>> => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 10))
        active -= 1
        return { outcome: 'ok', value: { groupKey: input.groupKey, layer: input.layer, changed: true } as never }
      },
    })
    const core = fixture.createCore({ policyManagers: managersOf(manager) })
    const [first, second] = await Promise.all([
      core.applyGroupSelection(request({ operation: 'clear' })),
      core.applyGroupSelection(request({ operation: 'selectAll' })),
    ])
    expect(first.kind).toBe('report')
    expect(second.kind).toBe('report')
    expect(maxActive).toBe(1)

    const aborted = new AbortController()
    aborted.abort()
    let calls = 0
    const cancelCore = fixture.createCore({ policyManagers: managersOf(fakeManager({
      applyGroupSelection: async (): Promise<PolicyManagerResult<never>> => {
        calls += 1
        return { outcome: 'ok', value: { groupKey: 'g', layer: 'project-dsh', changed: true } as never }
      },
    })) })
    await expect(cancelCore.applyGroupSelection(request({ operation: 'clear' }), { signal: aborted.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toBe(0)
  })

  it('throws an explicit internal error and omits committed when post-write authoritative read fails', async () => {
    let reads = 0
    const manager = fakeManager({
      readGroupSelection: async () => {
        reads += 1
        if (reads > 1) throw new Error('post-read boom')
        return { outcome: 'ok', value: { kind: 'missing' } as never }
      },
      applyGroupSelection: async (): Promise<PolicyManagerResult<never>> => ({
        outcome: 'ok',
        value: { groupKey: 'g', layer: 'project-dsh', path: STATE_PATH, changed: true } as never,
      }),
    })
    const core = fixture.createCore({ policyManagers: managersOf(manager) })
    await expect(core.applyGroupSelection(request({ operation: 'clear' }))).rejects.toThrow(/post-write group selection read failed/u)

    reads = 0
    const handler = createControlHandler({ core })
    const frames: GroupSelectionStreamFrame[] = []
    for await (const frame of handler.streamGroupSelection(request({ operation: 'clear' }), fixture.projectRoot)) {
      frames.push(frame)
    }
    expect(frames.map((frame) => frame.kind)).toEqual(['accepted', 'state'])
    const terminal = frames[1]
    if (terminal?.kind === 'state') expect(terminal.result.kind).toBe('error')
  })

  it('enforces strict envelope shapes for cwd, entries and misplaced fields', async () => {
    const core = fixture.createCore()
    const badCwd = { ...request({ operation: 'selectAll' }), cwd: 42 } as unknown as GroupSelectionRequest
    await expect(core.planGroupSelection(badCwd)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    const misplacedEntry = {
      ...request({ operation: 'selectAll' }),
      entry: 'alpha',
    } as unknown as GroupSelectionRequest
    await expect(core.planGroupSelection(misplacedEntry)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    const operationEntry = {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: { kind: 'selectAll', entry: 'alpha' },
    } as unknown as GroupSelectionRequest
    await expect(core.planGroupSelection(operationEntry)).rejects.toBeInstanceOf(InvalidWriteRequestError)
    const conflicting = {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: { kind: 'unlink', entry: 'alpha' },
      entry: 'beta',
    } as unknown as GroupSelectionRequest
    await expect(core.planGroupSelection(conflicting)).rejects.toBeInstanceOf(InvalidWriteRequestError)

    const objectUnlink = await core.planGroupSelection({
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: { kind: 'unlink', entry: 'alpha' },
    })
    expect(objectUnlink.selection).toEqual({ mode: 'custom', active: ['beta', 'gamma'] })
    expect(objectUnlink.rejections).toEqual([])
  })

  it('maps manager list failure, manager read-only and mutable manager state through base validation', async () => {
    const listFailed = fixture.createCore({ policyManagers: managersOf(fakeManager({
      listLayers: () => { throw new Error('list layers failed') },
    })) })
    const listPlan = await listFailed.planGroupSelection(request({ operation: 'clear' }))
    expect(listPlan.rejections.map((rejection) => rejection.code)).toEqual(['manager-failure'])

    const readOnly = fixture.createCore({ policyManagers: managersOf(fakeManager({
      readGroupSelection: async () => ({ outcome: 'read-only' }),
    })) })
    const readOnlyPlan = await readOnly.planGroupSelection(request({ operation: 'clear' }))
    expect(readOnlyPlan.rejections[0]?.code).toBe('read-only')
    expect(readOnlyPlan.rejections[0]?.outcome).toBe('read-only')

    const mutable = fakeManager()
    const core = fixture.createCore({ policyManagers: managersOf(mutable) })
    const plan = await core.planGroupSelection(request({ operation: 'clear' }))
    ;(mutable as { defaultSelectionMode: 'all' | 'none' }).defaultSelectionMode = 'none'
    expect(await core.applyGroupSelection(request({ operation: 'clear', base: plan.base }))).toEqual({ kind: 'stale-plan' })
    const noBase = await core.applyGroupSelection(request({ operation: 'clear' }))
    expect(noBase.kind).toBe('report')
    if (noBase.kind === 'report') expect(noBase.report.unchanged).toBe(true)
    expect(core.files.has(STATE_PATH)).toBe(false)
  })

  it('treats unavailable diagnostics from the post-write authoritative read as an explicit internal error', async () => {
    let reads = 0
    const manager = fakeManager({
      readGroupSelection: async () => {
        reads += 1
        if (reads === 1) return { outcome: 'ok', value: { kind: 'missing' } as never }
        return {
          outcome: 'ok',
          value: {
            kind: 'missing',
            diagnostics: [{ code: 'unavailable-layer', managerId: GENERIC_MANAGER_ID, layer: 'project-dsh', path: STATE_PATH }],
          } as never,
        }
      },
      applyGroupSelection: async (): Promise<PolicyManagerResult<never>> => ({
        outcome: 'ok',
        value: { groupKey: 'g', layer: 'project-dsh', path: STATE_PATH, changed: true } as never,
      }),
    })
    const core = fixture.createCore({ policyManagers: managersOf(manager) })
    await expect(core.applyGroupSelection(request({ operation: 'clear' }))).rejects.toThrow(/unavailable layer/u)
  })
})

describe('group selection write face: REST and RPC', () => {
  it('serves PATCH /model-groups/selection with body group keys, unary degradation and error statuses', async () => {
    const core = fixture.createCore()
    const missingMarker = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/selection', {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: 'clear',
    }, { 'content-type': 'application/json' })
    expect(missingMarker.status).toBe(403)

    const wrongMethod = await dispatch(core, 'GET', '/agent-atelier/model-groups/selection', undefined, {})
    expect(wrongMethod.status).toBe(405)

    const key = 'team:quoted "group" \n line'
    const clear = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/selection', {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: 'clear',
      mode: 'stream',
    })
    expect(clear.status).toBe(200)
    const clearBody = clear.body as { cwd: string; report: { outcome: string; changed: boolean; group: string } }
    expect(clearBody.cwd).toBe(fixture.projectRoot)
    expect(clearBody.report).toMatchObject({ outcome: 'ok', changed: true, group: 'g' })

    const arbitrary = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/selection', {
      cwd: fixture.projectRoot,
      group: key,
      layer: 'project-dsh',
      operation: { kind: 'clear' },
    })
    expect(arbitrary.status).toBe(400)
    const arbitraryBody = arbitrary.body as { error: { code: string }; rejections: { code: string }[] }
    expect(arbitraryBody.error.code).toBe('edit-rejected')
    expect(arbitraryBody.rejections[0]?.code).toBe('unknown-group')

    const rejected = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/selection', {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'missing',
      operation: 'clear',
    })
    expect(rejected.status).toBe(400)
    expect((rejected.body as { error: { code: string } }).error.code).toBe('edit-rejected')

    const stale = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/selection', {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: 'invert',
    })
    expect(stale.status).toBe(409)
    expect((stale.body as { error: { code: string } }).error.code).toBe('stale-plan')

    const envelope = await dispatch(core, 'PATCH', '/agent-atelier/model-groups/selection', {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: 'clear',
      groups: ['g'],
    })
    expect(envelope.status).toBe(400)
    expect((envelope.body as { error: { code: string } }).error.code).toBe('invalid-request')

    const planCore = fixture.createCore()
    const planRoute = await dispatch(planCore, 'POST', '/agent-atelier/model-groups/selection/plan', {
      cwd: fixture.projectRoot,
      group: 'g',
      layer: 'project-dsh',
      operation: 'selectAll',
    })
    expect(planRoute.status).toBe(200)
    const planBody = planRoute.body as { cwd: string; plan: { base: string; unchanged: boolean; effectiveMembers: string[] } }
    expect(planBody.plan.unchanged).toBe(true)
    expect(planBody.plan.effectiveMembers).toEqual(['alpha', 'beta', 'gamma'])
    expect(planBody.plan.base).toMatch(/^wbase:v1:/u)
  })

  it('streams accepted → committed → state over RPC and emits terminal frames on unchanged/rejection', async () => {
    const core = fixture.createCore()
    const service = createHostEndpoint(createControlHandler({ core })).service
    const plan = await service.planGroupSelection(request({ operation: 'clear' }), fixture.projectRoot)
    expect(plan.plan.selection).toEqual({ mode: 'none', active: [] })

    const clearReq = request({ operation: 'clear', base: plan.plan.base, mode: 'stream' })
    const frames: GroupSelectionStreamFrame[] = []
    for await (const frame of service.applyGroupSelection(clearReq, fixture.projectRoot)) frames.push(frame)
    expect(frames.map((frame) => frame.kind)).toEqual(['accepted', 'committed', 'state'])
    const committed = frames[1]
    if (committed?.kind === 'committed') {
      expect(committed.report.changed).toBe(true)
      expect(committed.report.resolution?.status).toBe('resolved')
    }
    const state = frames[2]
    if (state?.kind === 'state') {
      expect(state.result.kind).toBe('report')
      if (state.result.kind === 'report') expect(state.result.report.changed).toBe(true)
    }

    const unchangedReq = request({ operation: 'clear', mode: 'stream' })
    const unchangedFrames: GroupSelectionStreamFrame[] = []
    for await (const frame of service.applyGroupSelection(unchangedReq, fixture.projectRoot)) unchangedFrames.push(frame)
    expect(unchangedFrames.map((frame) => frame.kind)).toEqual(['accepted', 'state'])
    const unchangedState = unchangedFrames[1]
    if (unchangedState?.kind === 'state') {
      expect(unchangedState.result.kind).toBe('report')
      if (unchangedState.result.kind === 'report') expect(unchangedState.result.report.unchanged).toBe(true)
    }

    const rejectedFrames: GroupSelectionStreamFrame[] = []
    for await (const frame of service.applyGroupSelection(request({ operation: 'clear', layer: 'missing', mode: 'stream' }), fixture.projectRoot)) {
      rejectedFrames.push(frame)
    }
    expect(rejectedFrames.map((frame) => frame.kind)).toEqual(['accepted', 'state'])
    const rejectedState = rejectedFrames[1]
    if (rejectedState?.kind === 'state') expect(rejectedState.result.kind).toBe('plan-rejected')

    const awaited = await service.applyGroupSelection(request({ operation: 'selectAll' }), fixture.projectRoot)
    expect(awaited.report.outcome).toBe('ok')
    await expect(service.applyGroupSelection(request({ operation: 'invert' }), fixture.projectRoot)).rejects.toMatchObject({ code: 'agent-atelier/stale-plan' })
    await expect(service.applyGroupSelection(request({ operation: 'clear', layer: 'missing' }), fixture.projectRoot)).rejects.toMatchObject({ code: 'agent-atelier/edit-rejected' })

    const invalid = { ...request({ operation: 'clear' }), entry: 'alpha' } as unknown as GroupSelectionRequest
    await expect(service.applyGroupSelection(invalid, fixture.projectRoot)).rejects.toMatchObject({ code: 'agent-atelier/invalid-request' })
    const iterator = service.applyGroupSelection(invalid, fixture.projectRoot)[Symbol.asyncIterator]()
    await expect(iterator.next()).rejects.toMatchObject({ code: 'agent-atelier/invalid-request' })
    await expect(service.planGroupSelection(invalid, fixture.projectRoot)).rejects.toMatchObject({ code: 'agent-atelier/invalid-request' })

    const rpcClient = createRpcControlClient({ remote: rpcRemoteOf(fixture.createCore()), cwd: fixture.projectRoot })
    const errorFrames: GroupSelectionStreamFrame[] = []
    await expect(rpcClient.applyGroupSelection(request({ operation: 'invert' }), {
      mode: 'stream',
      onFrame: (frame) => { errorFrames.push(frame) },
    })).rejects.toMatchObject({ status: 409, code: 'stale-plan' })
    expect(errorFrames.map((frame) => frame.kind)).toEqual(['accepted', 'state'])
    const errorTerminal = errorFrames[1]
    if (errorTerminal?.kind === 'state') {
      expect(errorTerminal.result).toEqual({ kind: 'stale-plan' })
      expect(errorTerminal.error).toEqual({ code: 'stale-plan', message: 'group selection plan base is stale' })
    }
  })

  it('implements the shared client contract across memory, HTTP and RPC adapters', async () => {
    const createAdapters = () => {
      const memoryCore = fixture.createCore()
      const httpCore = fixture.createCore()
      const rpcCore = fixture.createCore()
      const fetchImpl: typeof fetch = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://host')
        const headers = Object.fromEntries(new Headers(init?.headers).entries())
        const result = await dispatchControlRequest({
          control: httpCore,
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
          headers: result.text === undefined ? { 'content-type': 'application/json', ...(result.headers ?? {}) } : { ...(result.headers ?? {}) },
        })
      }
      return {
        memory: createMemoryControlClient(memoryCore, { cwd: fixture.projectRoot }),
        http: createHttpControlClient({ baseUrl: 'http://host/agent-atelier', fetchImpl, cwd: fixture.projectRoot }),
        rpc: createRpcControlClient({ remote: rpcRemoteOf(rpcCore), cwd: fixture.projectRoot }),
        memoryCore,
        httpCore,
        rpcCore,
      }
    }
    const pair = createAdapters()
    for (const client of [pair.memory, pair.http, pair.rpc]) {
      expect(isGroupSelectionCapable(client)).toBe(true)
      const plan = await client.planGroupSelection(request({ operation: 'clear' }))
      expect(plan.selection).toEqual({ mode: 'none', active: [] })
      expect(plan.effectiveMembers).toEqual(['alpha', 'beta', 'gamma'])
      const report = await client.applyGroupSelection(request({ operation: 'clear', base: plan.base }))
      expect(report.outcome).toBe('ok')
      expect(report.changed).toBe(true)
      expect(report.results).toEqual([{ ok: true, file: STATE_PATH }])
      const unchanged = await client.applyGroupSelection(request({ operation: 'clear' }))
      expect(unchanged.unchanged).toBe(true)
      await expect(client.applyGroupSelection(request({ operation: 'invert' }))).rejects.toMatchObject({ status: 409, code: 'stale-plan' })
      await expect(client.applyGroupSelection(request({ operation: 'clear', layer: 'missing' }))).rejects.toMatchObject({
        status: 400,
        code: 'edit-rejected',
      })
      await expect(client.planGroupSelection({
        ...request({ operation: 'clear' }),
        groups: ['g'],
      } as unknown as GroupSelectionRequest)).rejects.toMatchObject({ status: 400, code: 'invalid-request' })
      await expect(client.applyGroupSelection({
        ...request({ operation: 'clear' }),
        entry: 'alpha',
      } as unknown as GroupSelectionRequest)).rejects.toMatchObject({ status: 400, code: 'invalid-request' })
    }
    expect(pair.memoryCore.files.get(STATE_PATH)).toBe(pair.httpCore.files.get(STATE_PATH))
    expect(pair.httpCore.files.get(STATE_PATH)).toBe(pair.rpcCore.files.get(STATE_PATH))

    // Stream frame callbacks: memory and RPC produce accepted → committed → state.
    for (const client of [pair.memory, pair.rpc]) {
      const frames: string[] = []
      const report = await client.applyGroupSelection(request({ operation: 'selectAll' }), {
        mode: 'stream',
        onFrame: (frame) => { frames.push(frame.kind) },
      })
      expect(report.outcome).toBe('ok')
      expect(frames).toEqual(['accepted', 'committed', 'state'])
    }
    const httpFrames: string[] = []
    await pair.http.applyGroupSelection(request({ operation: 'clear' }), {
      mode: 'stream',
      onFrame: (frame) => { httpFrames.push(frame.kind) },
    })
    expect(httpFrames).toEqual(['state'])

    expect(isGroupSelectionCapable({})).toBe(false)
    expect(isGroupSelectionCapable(null)).toBe(false)
    expect(isGroupSelectionCapable({ planGroupSelection: async () => ({}) })).toBe(false)
  })
})

describe('model-group public write entry (#309)', () => {
  it('normalizes requests, plans targets and assembles reports through the subpackage entry', () => {
    expect(normalizeGroupSelectionRequest({ group: 'g', layer: 'project-dsh', operation: 'selectAll' })).toEqual({
      group: 'g',
      layer: 'project-dsh',
      operation: 'selectAll',
    })
    const resolution = resolveGroupSelection({
      groupKey: 'g',
      effectiveMembers: ['alpha', 'beta'],
      state: { kind: 'missing' },
      defaultMode: 'all',
    })
    const target = planGroupSelectionTarget({
      group: 'g',
      layer: 'project-dsh',
      operation: 'clear',
      resolution,
    })
    expect(target).toMatchObject({ deleteRecord: false, unchanged: false, rejections: [] })
    expect(target.selection).toEqual({ mode: 'none', active: [] })

    const report = groupSelectionReportOf({
      localManager: true,
      group: 'g',
      layer: 'project-dsh',
      operation: 'clear',
      outcome: 'ok',
      managerId: GENERIC_MANAGER_ID,
      changed: true,
      writeState: 'written',
      path: STATE_PATH,
      diagnostics: [],
      selection: resolution,
      effectiveMembers: ['alpha', 'beta'],
    })
    expect(report).toMatchObject({
      kind: 'report',
      group: 'g',
      layer: 'project-dsh',
      operation: 'clear',
      outcome: 'ok',
      managerId: GENERIC_MANAGER_ID,
      changed: true,
      writeState: 'written',
      results: [{ ok: true, file: STATE_PATH }],
      digests: [],
      effectiveMembers: ['alpha', 'beta'],
    })
    expect(report.selection).toEqual({ mode: 'all', active: [] })
    expect(report.unchanged).toBeUndefined()
  })

  it('rejects unknown request envelope fields through the subpackage entry', () => {
    expect(() => normalizeGroupSelectionRequest({
      group: 'g',
      layer: 'project-dsh',
      operation: 'clear',
      groups: ['g'],
    })).toThrow(InvalidWriteRequestError)
  })

  it('keeps baseline params on the apply-level rejection helpers', () => {
    const normalized = normalizeGroupSelectionRequest({
      group: 'team',
      layer: 'project-dsh',
      operation: 'invert',
      base: 'stale-base',
    })
    expect(groupSelectionUnavailableRejection(normalized)).toMatchObject({
      code: 'unlinked',
      messageKey: 'diagnostic.write.unlinked',
      outcome: 'unlinked',
      params: { group: 'team', layer: 'project-dsh', operation: 'invert' },
    })
    expect(groupSelectionInvalidSelectionRejection(normalized)).toMatchObject({
      code: 'invalid-selection',
      messageKey: 'diagnostic.write.invalidSelection',
      params: { group: 'team', layer: 'project-dsh', operation: 'invert' },
    })
  })
})
