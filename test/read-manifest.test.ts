import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  ManifestFieldClassificationError,
  manifestOfModelDetail,
  manifestOfPromptLineage,
  manifestOfRegistryView,
  manifestOfState,
  manifestTokenOfModelDetail,
  manifestTokenOfPromptLineage,
  manifestTokenOfRegistryView,
  manifestTokenOfState,
  promptEntryEtagMap,
} from '../src/control/read-manifest.ts'
import { contentTokenOf } from '../src/catalog/index.ts'
import { DigestError, canonicalManifestJson } from '../src/catalog/digest.ts'
import { createInMemoryControlCore } from './support/memory.ts'

const PROJECT = '/manifest-proj'
const HOME = '/manifest-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const USER_AGENTS = join(HOME, 'agents')
const REGISTRY = join(AGENTS, 'registry.yaml')
const USER_REGISTRY = join(USER_AGENTS, 'registry.yaml')

function createCore(observedAt?: number) {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [join(PROJECT, '.git')]: '',
      [REGISTRY]: [
        'models:',
        '  chat:',
        '    provider: openai',
        '    model: gpt-5',
        '    sysPrompt: "system prompt\\nline two"',
        '  shared:',
        '    provider: openai',
        '    model: gpt-4o',
        '    sysPrompt: project prompt',
        'aliases:',
        '  smart: [chat]',
      ].join('\n'),
      [USER_REGISTRY]: [
        'models:',
        '  shared:',
        '    provider: openai',
        '    model: gpt-4o-mini',
        '    sysPrompt: user prompt',
      ].join('\n'),
      [join(AGENTS, 'alpha', 'alpha.agent.md')]: '---\nname: Alpha\nmodelOrder: [smart]\n---\nAlpha body\n',
    },
    ...(observedAt === undefined ? {} : {
      resolveObservations: () => ({ observations: { routes: [] }, observedAt }),
    }),
  })
}

const TOKEN = /^b3s:[A-Za-z0-9_-]{43}$/u

describe('read-face content manifest tokens', () => {
  it('derives state, registry-view and prompt-lineage tokens from the projection content', async () => {
    const core = createCore()
    const state = await core.readState({ cwd: PROJECT })
    expect(state.token).toMatch(TOKEN)
    expect(state.token).toBe(manifestTokenOfState(state.value))
    expect(manifestOfState(state.value)).toEqual({ cwd: PROJECT, scope: { cwd: PROJECT, projectRoot: PROJECT } })
    const otherScope = await core.readState({ cwd: join(PROJECT, 'sub') })
    expect(otherScope.token).not.toBe(state.token)

    const query = { space: 'merged' as const, kind: 'model' as const }
    const view = await core.readRegistryView(query, { cwd: PROJECT })
    expect(view.token).toMatch(TOKEN)
    expect(view.token).toBe(manifestTokenOfRegistryView(view.value))
    const aliasView = await core.readRegistryView({ ...query, kind: 'alias' }, { cwd: PROJECT })
    expect(aliasView.token).not.toBe(view.token)

    const lineage = await core.readPromptLineage({ cwd: PROJECT })
    const snapshot = await core.snapshot({ cwd: PROJECT })
    const entryEtags = promptEntryEtagMap(snapshot.models)
    expect(lineage.token).toMatch(TOKEN)
    expect(lineage.token).toBe(manifestTokenOfPromptLineage(lineage.value, entryEtags))
  })

  it('substitutes exactly covered prompt payloads by entry ETag and keeps uncovered declarations raw', async () => {
    const core = createCore()
    const snapshot = await core.snapshot({ cwd: PROJECT })
    const shared = snapshot.models.find((model) => model.modelName === 'shared')
    expect(shared?.sysPrompt).toBe('project prompt')
    expect(shared?.digests?.entryETag).toMatch(TOKEN)

    const view = await core.readRegistryView({ space: 'merged', kind: 'model' }, { cwd: PROJECT })
    const viewText = JSON.stringify(manifestOfRegistryView(view.value))
    expect(viewText).not.toContain('project prompt')
    expect(viewText).toContain(shared?.digests?.entryETag as string)

    const userView = await core.readRegistryView({ space: 'user', kind: 'model' }, { cwd: PROJECT })
    const userText = JSON.stringify(manifestOfRegistryView(userView.value))
    expect(userText).toContain('user prompt')
    expect(userText).not.toContain('project prompt')

    const lineage = await core.readPromptLineage({ cwd: PROJECT })
    const lineageText = JSON.stringify(manifestOfPromptLineage(lineage.value, promptEntryEtagMap(snapshot.models)))
    expect(lineageText).not.toContain('project prompt')
    expect(lineageText).toContain('user prompt')
    expect(lineageText).toContain(shared?.digests?.entryETag as string)

    const retagged = manifestTokenOfPromptLineage(lineage.value, new Map([['project prompt', 'b3s:different']]))
    expect(retagged).not.toBe(lineage.token)
  })

  it('derives a classified content manifest token for model detail and keeps all fields conserved', async () => {
    const core = createCore()
    const detail = await core.modelDetail('chat', { cwd: PROJECT })
    const token = manifestTokenOfModelDetail(detail)
    expect(token).toMatch(TOKEN)
    expect(token).toBe(manifestTokenOfModelDetail(detail))
    const manifest = manifestOfModelDetail(detail)
    expect(manifest).toEqual({
      cwd: PROJECT,
      scope: { cwd: PROJECT, projectRoot: PROJECT },
      modelName: 'chat',
      provider: 'openai',
      model: 'gpt-5',
      available: true,
      source: 'project-dsh',
      path: join(AGENTS, 'registry.yaml'),
      entryETag: detail.entryETag,
      chunks: [{ slot: 0, etag: detail.chunks[0]?.etag }],
    })
    expect(JSON.stringify(manifest)).not.toContain('system prompt')

    const full = {
      ...detail,
      modelGroup: 'g',
      effort: 'high',
      synthesized: true,
      path: '/custom/registry.yaml',
    }
    const fullToken = manifestTokenOfModelDetail(full)
    const mutations: readonly [string, unknown][] = [
      ['cwd', { ...full, cwd: null }],
      ['scope', { ...full, scope: { cwd: null, projectRoot: null } }],
      ['modelName', { ...full, modelName: 'other' }],
      ['provider', { ...full, provider: 'vendor' }],
      ['model', { ...full, model: 'gpt-4' }],
      ['available', { ...full, available: false }],
      ['modelGroup', { ...full, modelGroup: 'other' }],
      ['effort', { ...full, effort: 'low' }],
      ['source', { ...full, source: 'user-dsh' }],
      ['path', { ...full, path: '/another/registry.yaml' }],
      ['synthesized', { ...full, synthesized: false }],
      ['entryETag', { ...full, entryETag: 'b3s:different' }],
      ['chunks', { ...full, chunks: [{ slot: 0, etag: 'b3s:different' }] }],
    ]
    for (const [field, mutated] of mutations) {
      expect(manifestTokenOfModelDetail(mutated as typeof detail), field).not.toBe(fullToken)
    }

    expect(() => manifestTokenOfModelDetail({ ...detail, extra: true } as typeof detail))
      .toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfModelDetail({
      ...detail,
      scope: { ...detail.scope, extra: true } as typeof detail.scope,
    })).toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfModelDetail({
      ...detail,
      chunks: [{ ...detail.chunks[0]!, extra: true }] as unknown as typeof detail.chunks,
    })).toThrow(ManifestFieldClassificationError)

    const noPrompt = { ...detail, modelName: 'no-prompt', provider: 'vendor', model: 'retired', entryETag: null, chunks: [] }
    const noPromptToken = manifestTokenOfModelDetail(noPrompt)
    expect(noPromptToken).toMatch(TOKEN)
    expect(noPromptToken).not.toBe(token)
    expect(manifestOfModelDetail(noPrompt)).toMatchObject({ entryETag: null, chunks: [] })
  })

  it('excludes transport fields (observedAt) from the registry-view manifest', async () => {
    const early = await createCore(1000).readRegistryView({ space: 'merged', kind: 'model' }, { cwd: PROJECT })
    const late = await createCore(2000).readRegistryView({ space: 'merged', kind: 'model' }, { cwd: PROJECT })
    expect(early.value.healthObservation).toEqual({ state: 'ready', observedAt: 1000 })
    expect(late.value.healthObservation).toEqual({ state: 'ready', observedAt: 2000 })
    expect(JSON.stringify(manifestOfRegistryView(early.value))).not.toContain('observedAt')
    expect(JSON.stringify(manifestOfRegistryView(late.value))).not.toContain('observedAt')
    expect(late.token).toBe(early.token)
  })

  it('rejects an unclassified business field on every face and at nested levels', async () => {
    const core = createCore()
    const state = (await core.readState({ cwd: PROJECT })).value
    const view = (await core.readRegistryView({ space: 'merged', kind: 'model' }, { cwd: PROJECT })).value
    const snapshot = await core.snapshot({ cwd: PROJECT })
    const lineage = (await core.readPromptLineage({ cwd: PROJECT })).value

    expect(() => manifestTokenOfState({ ...state, extra: true } as typeof state)).toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfState({ ...state, scope: { ...state.scope, extra: true } as typeof state.scope })).toThrow(ManifestFieldClassificationError)

    expect(() => manifestTokenOfRegistryView({ ...view, extra: true } as typeof view)).toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfRegistryView({
      ...view,
      query: { ...view.query, extra: true } as typeof view.query,
    } as typeof view)).toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfRegistryView({
      ...view,
      rows: view.rows.map((row, index) => (index === 0 ? { ...row, extra: true } : row)),
    } as unknown as typeof view)).toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfRegistryView({
      ...view,
      healthObservation: { ...view.healthObservation, extra: true } as typeof view.healthObservation,
    } as typeof view)).toThrow(ManifestFieldClassificationError)

    const entryEtags = promptEntryEtagMap(snapshot.models)
    expect(() => manifestTokenOfPromptLineage({ ...lineage, extra: true } as typeof lineage, entryEtags)).toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfPromptLineage({
      ...lineage,
      models: lineage.models.map((model, index) => (index === 0 ? { ...model, extra: true } : model)),
    } as unknown as typeof lineage, entryEtags)).toThrow(ManifestFieldClassificationError)
    const firstWithDeclaration = lineage.models.find((model) => model.name === 'shared')
    expect(firstWithDeclaration).toBeDefined()
    expect(() => manifestTokenOfPromptLineage({
      ...lineage,
      models: lineage.models.map((model) => model.name === 'shared'
        ? {
            ...model,
            declarations: model.declarations.map((declaration, index) => (index === 0 ? { ...declaration, extra: true } : declaration)),
          }
        : model),
    } as unknown as typeof lineage, entryEtags)).toThrow(ManifestFieldClassificationError)
  })

  it('includes group selection, management, source and diagnostic fields in the registry-view manifest', async () => {
    const core = createCore()
    const groupState = join(AGENTS, 'model-groups.yaml')
    core.files.set(groupState, 'groups:\n  "shared": {"mode":"custom","active":["gone"]}\n')
    const view = (await core.readRegistryView({ space: 'merged', kind: 'model' }, { cwd: PROJECT })).value
    const shared = view.groups?.shared
    expect(shared?.selection).toEqual({ mode: 'custom', configured: true, active: ['gone'] })
    expect(shared?.activeMembers).toEqual([])
    expect(shared?.management).toEqual({ kind: 'generic', status: 'linked' })
    expect(shared?.selectionSource).toMatchObject({ managerId: 'generic', layer: 'project-dsh' })
    expect(shared?.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['stale-active-entry'])

    const base = manifestTokenOfRegistryView(view)
    const mutateGroup = (mutate: (group: NonNullable<typeof shared>) => NonNullable<typeof shared>) => {
      expect(shared).toBeDefined()
      if (shared === undefined) throw new Error('missing shared group')
      const groups = { ...view.groups, shared: mutate(shared) }
      return manifestTokenOfRegistryView({ ...view, groups })
    }
    expect(mutateGroup((group) => ({ ...group, activeMembers: ['shared'] }))).not.toBe(base)
    expect(mutateGroup((group) => ({ ...group, members: group.members.map((member) => ({ ...member, active: true })) }))).not.toBe(base)
    expect(mutateGroup((group) => ({ ...group, selection: { ...group.selection, mode: 'none' } }))).not.toBe(base)
    expect(mutateGroup((group) => ({ ...group, selection: { mode: 'custom', configured: true, active: ['gone', 'other'] } }))).not.toBe(base)
    expect(mutateGroup((group) => ({ ...group, selection: { ...group.selection, configured: false } }))).not.toBe(base)
    expect(mutateGroup((group) => ({ ...group, management: { kind: 'provider', status: 'unlinked', reference: { id: 'gone', apiVersion: 1 }, unlinkedCause: 'manager-unregistered' } }))).not.toBe(base)
    expect(mutateGroup((group) => ({ ...group, selectionSource: { managerId: 'other', layer: 'user-dsh' } }))).not.toBe(base)
    expect(mutateGroup((group) => ({ ...group, diagnostics: [{ code: 'corrupt-group-state', groupKey: 'shared' }] }))).not.toBe(base)
    expect(manifestTokenOfRegistryView({
      ...view,
      diagnostics: [{ code: 'orphan-group-record', groupKey: 'orphan' }],
    })).not.toBe(base)

    expect(() => mutateGroup((group) => ({ ...group, selection: { ...group.selection, extra: true } } as typeof group))).toThrow(ManifestFieldClassificationError)
    expect(() => mutateGroup((group) => ({ ...group, management: { ...group.management, extra: true } } as typeof group))).toThrow(ManifestFieldClassificationError)
    expect(() => mutateGroup((group) => ({ ...group, selectionSource: { ...group.selectionSource!, extra: true } } as typeof group))).toThrow(ManifestFieldClassificationError)
    expect(() => mutateGroup((group) => ({ ...group, diagnostics: [{ code: 'empty-group', extra: true }] } as unknown as typeof group))).toThrow(ManifestFieldClassificationError)
    expect(() => manifestTokenOfRegistryView({
      ...view,
      diagnostics: [{ code: 'orphan-group-record', extra: true }] as unknown as NonNullable<typeof view.diagnostics>,
    })).toThrow(ManifestFieldClassificationError)
  })
})

describe('contentTokenOf canonical JSON primitive', () => {
  it('sorts object keys, keeps array order and omits undefined object properties', () => {
    expect(canonicalManifestJson({ b: 1, a: undefined, c: [2, undefined, 1] })).toBe('{"b":1,"c":[2,null,1]}')
    expect(contentTokenOf({ a: 1, b: [2, 3] })).toBe(contentTokenOf({ b: [2, 3], a: 1 }))
    expect(contentTokenOf({ a: 1 })).not.toBe(contentTokenOf({ a: 2 }))
    expect(contentTokenOf({ a: 1 })).toMatch(TOKEN)
  })

  it('rejects non-JSON values and cycles explicitly', () => {
    expect(() => contentTokenOf({ a: Number.NaN })).toThrow(DigestError)
    expect(() => contentTokenOf({ a: Number.POSITIVE_INFINITY })).toThrow(DigestError)
    expect(() => contentTokenOf({ a: () => 1 })).toThrow(DigestError)
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => contentTokenOf(cyclic)).toThrow(DigestError)
  })
})
