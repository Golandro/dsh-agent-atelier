import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { projectPromptLineage } from '../src/control/prompt-lineage.ts'

import { createInMemoryControlCore } from './support/memory.ts'

import type { AgentAssembly } from '../src/contract/index.ts'
import type { InMemoryControlOptions } from './support/memory.ts'

const PROJECT = '/pl-proj'
const HOME = '/pl-home'
const REGISTRY_PATH = join(PROJECT, '.dsh', 'agents', 'registry.yaml')
const USER_REGISTRY_PATH = join(HOME, 'agents', 'registry.yaml')

const PROJECT_REGISTRY = [
  'models:',
  '  chat: { provider: openai, model: gpt-5, sysPrompt: "ws prompt" }',
  'aliases:',
  '  smart: [chat]',
].join('\n')

const USER_REGISTRY = [
  'models:',
  '  chat: { provider: legacy, model: legacy-chat, sysPrompt: "user prompt" }',
  '  useronly: { provider: user-vendor, model: user-model }',
  'aliases:',
  '  smart: [useronly]',
  '  user-alias: [useronly]',
].join('\n')

function baseFiles(): Record<string, string> {
  return {
    [join(PROJECT, '.git')]: '',
    [REGISTRY_PATH]: PROJECT_REGISTRY,
    [USER_REGISTRY_PATH]: USER_REGISTRY,
  }
}

function createLineageCore(overrides: Partial<InMemoryControlOptions> = {}) {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: baseFiles(),
    ...overrides,
  })
}

describe('control promptLineage layer facts', () => {
  it('projects both layers in contract order with state, counts and diagnostics', async () => {
    const view = await createLineageCore().promptLineage()

    expect(view.cwd).toBe(PROJECT)
    expect(view.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
    expect(view.layers).toEqual([
      {
        source: 'project-dsh',
        path: REGISTRY_PATH,
        state: 'declared',
        counts: { models: 1, aliases: 1 },
        diagnostics: [],
      },
      {
        source: 'user-dsh',
        path: USER_REGISTRY_PATH,
        state: 'declared',
        counts: { models: 2, aliases: 2 },
        diagnostics: [],
      },
    ])
    for (const layer of view.layers) expect('writable' in layer).toBe(false)
  })

  it('distinguishes missing, empty and dropped files while keeping diagnostics sourced from catalog', async () => {
    const missing = await createLineageCore({
      files: { [join(PROJECT, '.git')]: '', [USER_REGISTRY_PATH]: USER_REGISTRY },
    }).promptLineage()
    expect(missing.layers[0]).toMatchObject({ source: 'project-dsh', path: REGISTRY_PATH, state: 'missing', counts: { models: 0, aliases: 0 }, diagnostics: [] })
    expect(missing.layers[1]).toMatchObject({ source: 'user-dsh', state: 'declared' })

    const empty = await createLineageCore({
      files: { ...baseFiles(), [REGISTRY_PATH]: '# only a comment\n' },
    }).promptLineage()
    expect(empty.layers[0]).toMatchObject({ state: 'empty', counts: { models: 0, aliases: 0 }, diagnostics: [] })

    const invalid = await createLineageCore({
      files: { ...baseFiles(), [REGISTRY_PATH]: 'models:\n  broken:\n    provider: p\n' },
    }).promptLineage()
    expect(invalid.layers[0]?.state).toBe('dropped')
    expect(invalid.layers[0]?.counts).toEqual({ models: 0, aliases: 0 })
    expect(invalid.layers[0]?.diagnostics).toHaveLength(1)
    expect(invalid.layers[0]?.diagnostics[0]).toMatchObject({
      code: 'invalid-registry',
      path: REGISTRY_PATH,
    })
    expect(typeof invalid.layers[0]?.diagnostics[0]?.messageKey).toBe('string')
    expect(typeof invalid.layers[0]?.diagnostics[0]?.message).toBe('string')
    expect((invalid.layers[0]?.diagnostics[0]?.message ?? '').length).toBeGreaterThan(0)

    const unparseable = await createLineageCore({
      files: { ...baseFiles(), [REGISTRY_PATH]: 'aliases:\n  broken: [chat\n' },
    }).promptLineage()
    const diagnostic = unparseable.layers[0]?.diagnostics[0]
    expect(unparseable.layers[0]?.state).toBe('dropped')
    expect(diagnostic?.code).toBe('unparseable-registry')
    expect(diagnostic?.messageKey).toBeUndefined()
    expect((diagnostic?.message ?? '').length).toBeGreaterThan(0)
  })

  it('keeps a layer with aliases but no models declared instead of empty', async () => {
    const view = await createLineageCore({
      files: { [join(PROJECT, '.git')]: '', [REGISTRY_PATH]: 'aliases:\n  only-alias: [ghost]\n' },
      readDefaultPair: undefined,
    }).promptLineage()

    expect(view.layers[0]).toMatchObject({ state: 'declared', counts: { models: 0, aliases: 1 } })
    expect(view.models).toEqual([])
  })

  it('echoes scope and emits no project layer facts when the root is unresolvable', async () => {
    const userGlobal = await createLineageCore().promptLineage({ cwd: null })
    expect(userGlobal.cwd).toBeNull()
    expect(userGlobal.scope).toEqual({ cwd: null, projectRoot: null })
    expect(userGlobal.layers[0]?.source).toBe('project-dsh')
    expect(userGlobal.layers[0]?.state).toBe('not-scanned')
    expect('path' in (userGlobal.layers[0] ?? {})).toBe(false)
    expect(userGlobal.layers[0]?.counts).toEqual({ models: 0, aliases: 0 })
    expect(userGlobal.layers[1]).toMatchObject({ source: 'user-dsh', state: 'declared' })

    const unresolved = await createLineageCore({
      resolveProjectRootFor: async () => undefined,
    }).promptLineage()
    expect(unresolved.cwd).toBe(PROJECT)
    expect(unresolved.scope).toEqual({ cwd: PROJECT, projectRoot: null })
    expect(unresolved.layers[0]).toMatchObject({
      source: 'project-dsh',
      state: 'not-scanned',
      counts: { models: 0, aliases: 0 },
      diagnostics: [],
    })
    expect('path' in (unresolved.layers[0] ?? {})).toBe(false)
    expect(unresolved.layers[1]).toMatchObject({ source: 'user-dsh', state: 'declared' })
    expect(unresolved.models.find((model) => model.name === 'chat')).toMatchObject({
      source: 'user-dsh',
      sysPrompt: 'user prompt',
    })
  })
})

const RICH_PROJECT_REGISTRY = [
  'models:',
  '  chat:',
  '    provider: openai',
  '    model: gpt-5',
  '    modelGroup: family',
  '    effort: high',
  '    sysPrompt: "ws {{provider}} {{model}}"',
  '  fallback: { provider: openai, model: gpt-4o-mini, modelGroup: family }',
  '  bare: { provider: bare, model: bare-model }',
  '  closed: { provider: vendor, model: retired, available: false }',
  '  trigger: { provider: p, model: trigger-model, modelGroup: switchable, available: false }',
  '  folded: { provider: p, model: folded-model, modelGroup: switchable }',
  '  shadowed: { provider: p, model: shadowed, modelGroup: shadow-group }',
  '  plain: { provider: plain, model: plain-model }',
  'aliases:',
  '  smart: [chat, fallback]',
  '  chat-direct: [chat]',
].join('\n')

const RICH_USER_REGISTRY = [
  'models:',
  '  chat:',
  '    provider: legacy',
  '    model: legacy-chat',
  '    modelGroup: legacy-group',
  '    sysPrompt: "user prompt"',
  '  bare: { provider: bare, model: bare-model, sysPrompt: "user only" }',
  '  useronly:',
  '    provider: user-vendor',
  '    model: user-model',
  '  shadowed: { provider: old, model: old-shadowed, modelGroup: old-group, available: false }',
  '  dsh-group-trigger: { provider: dg, model: dg-model, modelGroup: dsh-default, available: false }',
  'aliases:',
  '  smart: [useronly]',
  '  user-alias: [useronly]',
].join('\n')

function richFiles(): Record<string, string> {
  return {
    ...baseFiles(),
    [REGISTRY_PATH]: RICH_PROJECT_REGISTRY,
    [USER_REGISTRY_PATH]: RICH_USER_REGISTRY,
    [join(PROJECT, '.dsh', 'agents', 'alpha', 'alpha.agent.md')]: '---\nname: Alpha\nmodelOrder: [smart, user-alias]\n---\nAlpha body\n',
    [join(PROJECT, '.dsh', 'agents', 'beta', 'beta.agent.md')]: '---\nname: Beta\nmodelOrder: [smart, chat-direct]\n---\nBeta body\n',
  }
}

function richCore(overrides: Partial<InMemoryControlOptions> = {}) {
  return createLineageCore({
    files: richFiles(),
    readDefaultPair: () => ({ provider: 'default-vendor', model: 'default-model' }),
    ...overrides,
  })
}

describe('control promptLineage model projection', () => {
  it('projects effective model facts, declaration stacks, write targets and group facts', async () => {
    const view = await richCore().promptLineage()

    expect(view.models.map((model) => model.name)).toEqual([
      'bare',
      'chat',
      'closed',
      'dsh-default',
      'dsh-group-trigger',
      'fallback',
      'folded',
      'plain',
      'shadowed',
      'trigger',
      'useronly',
    ])

    const chat = view.models.find((model) => model.name === 'chat')!
    expect(chat).toMatchObject({
      route: { provider: 'openai', model: 'gpt-5' },
      available: true,
      source: 'project-dsh',
      path: REGISTRY_PATH,
      sysPrompt: 'ws {{provider}} {{model}}',
      readOnly: false,
      synthesized: false,
      writeTarget: { source: 'project-dsh', path: REGISTRY_PATH },
      declaredAvailable: true,
      declaredGroup: 'family',
      modelGroup: 'family',
      group: 'family',
      folded: false,
      effectiveDisabledBy: null,
      effort: 'high',
    })
    expect(chat.declarations).toEqual([
      {
        key: 'project-dsh:chat',
        source: 'project-dsh',
        path: REGISTRY_PATH,
        declaration: {
          modelName: 'chat',
          provider: 'openai',
          model: 'gpt-5',
          available: true,
          modelGroup: 'family',
          effort: 'high',
          sysPrompt: 'ws {{provider}} {{model}}',
        },
        effective: true,
        editable: true,
        synthesized: false,
      },
      {
        key: 'user-dsh:chat',
        source: 'user-dsh',
        path: USER_REGISTRY_PATH,
        declaration: {
          modelName: 'chat',
          provider: 'legacy',
          model: 'legacy-chat',
          available: true,
          modelGroup: 'legacy-group',
          sysPrompt: 'user prompt',
        },
        effective: false,
        editable: false,
        readOnlyReason: 'shadowed',
        synthesized: false,
      },
    ])
    expect('readOnlyReason' in (chat.declarations[0] ?? {})).toBe(false)

    const bare = view.models.find((model) => model.name === 'bare')!
    expect('sysPrompt' in bare).toBe(false)
    expect('declaredGroup' in bare).toBe(false)
    expect(bare.group).toBe('bare')
    expect(bare.declarations.map((row) => [row.source, row.effective, row.declaration.sysPrompt])).toEqual([
      ['project-dsh', true, undefined],
      ['user-dsh', false, 'user only'],
    ])

    const folded = view.models.find((model) => model.name === 'folded')!
    expect(folded).toMatchObject({
      available: false,
      declaredAvailable: true,
      declaredGroup: 'switchable',
      modelGroup: 'switchable',
      group: 'switchable',
      effectiveDisabledBy: 'group',
      folded: true,
      writeTarget: { source: 'project-dsh', path: REGISTRY_PATH },
    })
    expect(folded.declarations[0]?.declaration.available).toBe(true)

    const trigger = view.models.find((model) => model.name === 'trigger')!
    expect(trigger).toMatchObject({
      available: false,
      declaredAvailable: false,
      effectiveDisabledBy: 'declaration',
      folded: false,
    })
    expect(trigger.declarations[0]?.declaration.available).toBe(false)

    const closed = view.models.find((model) => model.name === 'closed')!
    expect(closed).toMatchObject({ available: false, declaredAvailable: false, group: 'closed', effectiveDisabledBy: 'declaration' })
    expect('modelGroup' in closed).toBe(false)
    expect('effort' in closed).toBe(false)
    expect('sysPrompt' in closed).toBe(false)

    const shadowed = view.models.find((model) => model.name === 'shadowed')!
    expect(shadowed).toMatchObject({ available: true, declaredAvailable: true, group: 'shadow-group', effectiveDisabledBy: null })
    expect(shadowed.declarations.map((row) => [row.source, row.effective, row.declaration.available])).toEqual([
      ['project-dsh', true, true],
      ['user-dsh', false, false],
    ])

    const useronly = view.models.find((model) => model.name === 'useronly')!
    expect(useronly).toMatchObject({
      source: 'user-dsh',
      path: USER_REGISTRY_PATH,
      writeTarget: { source: 'user-dsh', path: USER_REGISTRY_PATH },
      declaredAvailable: true,
      group: 'useronly',
      readOnly: false,
    })
    expect('declaredGroup' in useronly).toBe(false)
    expect(useronly.declaredGroup).toBeUndefined()
    expect(useronly.declarations.map((row) => [row.key, row.effective, row.editable])).toEqual([
      ['user-dsh:useronly', true, true],
    ])

    const builtIn = view.models.find((model) => model.name === 'dsh-default')!
    expect(builtIn).toMatchObject({
      source: 'built-in',
      available: false,
      readOnly: true,
      synthesized: true,
      effectiveDisabledBy: 'group',
      folded: true,
      group: 'dsh-default',
    })
    expect('path' in builtIn).toBe(false)
    expect('sysPrompt' in builtIn).toBe(false)
    expect('writeTarget' in builtIn).toBe(false)
    expect('declaredAvailable' in builtIn).toBe(false)
    expect('declaredGroup' in builtIn).toBe(false)
    expect(builtIn.declarations).toEqual([{
      key: 'built-in:dsh-default',
      source: 'built-in',
      declaration: { modelName: 'dsh-default', provider: 'default-vendor', model: 'default-model', available: true },
      effective: true,
      editable: false,
      readOnlyReason: 'built-in',
      synthesized: true,
    }])
    expect(builtIn.declarations[0]?.declaration.available).toBe(true)
  })

  it('matches RegistryView model rows for availability, relations, reach and order', async () => {
    const core = richCore()
    const [lineage, registry] = await Promise.all([
      core.promptLineage(),
      core.registryView({ space: 'merged', kind: 'model' }),
    ])

    expect(registry.rows).toHaveLength(lineage.models.length)
    for (const model of lineage.models) {
      const row = registry.rows.find((candidate) => candidate.kind === 'model' && candidate.name === model.name)
      expect(row).toBeDefined()
      if (row === undefined || row.kind !== 'model') continue
      expect(model.route).toEqual(row.effectiveRoute)
      expect(model.available).toBe(row.available)
      expect(model.source).toBe(row.source)
      expect(model.path).toBe(row.path)
      expect(model.readOnly).toBe(row.readOnly)
      expect(model.synthesized).toBe(row.synthesized)
      expect(model.declaredAvailable).toBe(row.declaredAvailable)
      expect('declaredAvailable' in model).toBe('declaredAvailable' in row)
      expect(model.declaredGroup).toBe(row.declaredGroup)
      expect('declaredGroup' in model).toBe('declaredGroup' in row)
      expect(model.group).toBe(row.group)
      expect(model.folded).toBe(row.folded)
      expect(model.effectiveDisabledBy).toBe(row.effectiveDisabledBy)
      expect(model.aliases).toEqual(row.aliases)
      expect(model.fanIn).toEqual(row.fanIn)
      expect(model.reach).toEqual(row.reach)
    }

    const chat = lineage.models.find((model) => model.name === 'chat')!
    expect(chat.aliases.map((alias) => alias.alias)).toEqual(['smart', 'chat-direct'])
    expect(chat.fanIn.map((alias) => alias.alias)).toEqual(['smart', 'chat-direct'])
    expect(chat.reach).toEqual([
      { agent: 'alpha', via: ['smart'] },
      { agent: 'beta', via: ['chat-direct', 'smart'] },
    ])
    const fallback = lineage.models.find((model) => model.name === 'fallback')!
    expect(fallback.aliases.map((alias) => alias.alias)).toEqual(['smart'])
    expect(fallback.fanIn.map((alias) => alias.alias)).toEqual(['smart'])
    expect(fallback.reach).toEqual([
      { agent: 'alpha', via: ['smart'] },
      { agent: 'beta', via: ['smart'] },
    ])
  })

  it('keeps a built-in alias pointing at a declared model without synthesizing a model row', async () => {
    const view = await richCore({
      readDefaultPair: () => ({ provider: 'openai', model: 'gpt-5' }),
    }).promptLineage()

    expect(view.models.some((model) => model.name === 'dsh-default')).toBe(false)
    const chat = view.models.find((model) => model.name === 'chat')!
    expect(chat).toMatchObject({
      source: 'project-dsh',
      readOnly: false,
      synthesized: false,
      writeTarget: { source: 'project-dsh', path: REGISTRY_PATH },
    })
    expect(chat.declarations.map((row) => row.source)).toEqual(['project-dsh', 'user-dsh'])
    expect(chat.aliases.map((alias) => alias.alias)).toEqual(['smart', 'chat-direct', 'dsh-default'])
  })

  it('omits declarations from a dropped layer and still writes healthy layers', async () => {
    const core = richCore({ files: { ...richFiles(), [REGISTRY_PATH]: 'models:\n  broken:\n    provider: p\n' } })
    const view = await core.promptLineage()

    expect(view.layers[0]?.state).toBe('dropped')
    expect(view.layers[0]?.diagnostics.length).toBeGreaterThan(0)
    const chat = view.models.find((model) => model.name === 'chat')!
    expect(chat.source).toBe('user-dsh')
    expect(chat.declarations.map((row) => row.source)).toEqual(['user-dsh'])
    const useronly = view.models.find((model) => model.name === 'useronly')!
    expect(useronly).toMatchObject({
      source: 'user-dsh',
      readOnly: false,
      writeTarget: { source: 'user-dsh', path: USER_REGISTRY_PATH },
      declarations: [expect.objectContaining({ key: 'user-dsh:useronly', effective: true, editable: true })],
    })

    const report = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'useronly', sysPrompt: 'still writable' })
    expect(report.results).toEqual([{ ok: true, file: USER_REGISTRY_PATH }])
    const after = await core.promptLineage()
    expect(after.models.find((model) => model.name === 'useronly')?.sysPrompt).toBe('still writable')
  })

  it('uses writeTarget as the actual setSysPrompt landing and refuses read-only entries', async () => {
    const core = richCore()
    const before = await core.promptLineage()
    const chat = before.models.find((model) => model.name === 'chat')!
    const useronly = before.models.find((model) => model.name === 'useronly')!
    const builtIn = before.models.find((model) => model.name === 'dsh-default')!

    expect(chat.writeTarget).toEqual({ source: 'project-dsh', path: REGISTRY_PATH })
    expect(useronly.writeTarget).toEqual({ source: 'user-dsh', path: USER_REGISTRY_PATH })
    expect(before.models.filter((model) => model.readOnly).every((model) => !('writeTarget' in model))).toBe(true)

    const chatWrite = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'chat', sysPrompt: 'edited chat' })
    expect(chatWrite.results).toEqual([{ ok: true, file: chat.writeTarget?.path }])
    const userWrite = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'useronly', sysPrompt: 'edited user' })
    expect(userWrite.results).toEqual([{ ok: true, file: useronly.writeTarget?.path }])
    const after = await core.promptLineage()
    expect(after.models.find((model) => model.name === 'chat')?.sysPrompt).toBe('edited chat')
    expect(after.models.find((model) => model.name === 'useronly')?.sysPrompt).toBe('edited user')

    const builtInWrite = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: builtIn.name, sysPrompt: 'nope' })
    expect(builtInWrite.results[0]).toMatchObject({ ok: false, code: 'read-only' })
  })
})

describe('control promptLineage boundaries and isolation', () => {
  it('never calls assembly or observation, writes nothing, and exposes no health or issue fields', async () => {
    const plan = vi.fn()
    const registerAssemblySections = vi.fn()
    const assembly = { plan, registerAssemblySections } as unknown as AgentAssembly
    const observations = vi.fn(() => ({ observations: { routes: [] }, observedAt: 12345 }))
    const core = richCore({ assembly, resolveObservations: observations })
    const before = new Map(core.files)

    const view = await core.promptLineage()

    expect(plan).not.toHaveBeenCalled()
    expect(registerAssemblySections).not.toHaveBeenCalled()
    expect(observations).not.toHaveBeenCalled()
    expect(core.files).toEqual(before)
    for (const forbidden of ['health', 'healthObservation', 'hasIssues', 'assemblies', 'findings', 'emptyReason', 'scanId']) {
      expect(forbidden in view).toBe(false)
    }
    for (const model of view.models) {
      expect('health' in model).toBe(false)
      expect('hasIssues' in model).toBe(false)
    }
  })

  it('aligns model names and layer counts with the same-generation snapshot', async () => {
    const core = richCore()
    const [lineage, snapshot] = await Promise.all([core.promptLineage(), core.snapshot()])

    expect([...lineage.models.map((model) => model.name)].sort()).toEqual([...snapshot.models.map((model) => model.modelName)].sort())
    expect(lineage.layers.map((layer) => [layer.source, layer.counts.models, layer.counts.aliases])).toEqual(
      snapshot.registryLayers.map((layer) => [layer.source, layer.models.length, layer.aliases.length]),
    )
    for (const layer of lineage.layers) {
      expect(layer.diagnostics).toEqual(snapshot.aliasDiagnostics.filter((diagnostic) => diagnostic.path === layer.path))
    }
  })

  it('reads one memoised generation and moves together after invalidate', async () => {
    const core = richCore()
    const first = await core.promptLineage()
    expect(first.models.find((model) => model.name === 'chat')?.sysPrompt).toBe('ws {{provider}} {{model}}')

    core.files.set(REGISTRY_PATH, RICH_PROJECT_REGISTRY.replace('ws {{provider}} {{model}}', 'next generation'))
    const stillMemoised = await core.promptLineage()
    expect(stillMemoised.models.find((model) => model.name === 'chat')?.sysPrompt).toBe('ws {{provider}} {{model}}')
    const snapshot = await core.snapshot()
    expect(snapshot.models.find((model) => model.modelName === 'chat')?.sysPrompt).toBe('ws {{provider}} {{model}}')

    core.invalidate()
    const reloaded = await core.promptLineage()
    expect(reloaded.models.find((model) => model.name === 'chat')?.sysPrompt).toBe('next generation')
  })

  it('uses the contract layer order even when the pure input lists layers in reverse', () => {
    const view = projectPromptLineage({
      agents: [],
      aliasSnapshot: {
        models: [{ modelName: 'm', provider: 'p', model: 'p', available: true, source: 'project-dsh', path: '/p/registry.yaml' }],
        aliases: [],
      },
      registryLayers: [
        { source: 'user-dsh', path: '/u/registry.yaml', fileExists: true, models: [{ modelName: 'm', provider: 'u', model: 'u', available: true }], aliases: [] },
        { source: 'project-dsh', path: '/p/registry.yaml', fileExists: true, models: [{ modelName: 'm', provider: 'p', model: 'p', available: true }], aliases: [] },
      ],
      aliasDiagnostics: [],
      scope: { cwd: '/p', projectRoot: '/p' },
      cwd: '/p',
    })

    expect(view.layers.map((layer) => layer.source)).toEqual(['project-dsh', 'user-dsh'])
    expect(view.models[0]?.declarations.map((row) => row.source)).toEqual(['project-dsh', 'user-dsh'])
  })

  it('sorts models by name zh-CN with provider/model tie-breaks', () => {
    const make = (modelName: string, provider: string, model: string) => ({
      modelName,
      provider,
      model,
      available: true,
      source: 'project-dsh' as const,
      path: '/p/registry.yaml',
    })
    const view = projectPromptLineage({
      agents: [],
      aliasSnapshot: {
        models: [make('same', 'b', 'm'), make('b', 'p', 'm'), make('same', 'a', 'z'), make('a', 'p', 'm'), make('same', 'a', 'm')],
        aliases: [],
      },
      registryLayers: [],
      aliasDiagnostics: [],
      scope: { cwd: '/p', projectRoot: '/p' },
      cwd: '/p',
    })

    expect(view.models.map((model) => [model.name, model.route.provider, model.route.model])).toEqual([
      ['a', 'p', 'm'],
      ['b', 'p', 'm'],
      ['same', 'a', 'm'],
      ['same', 'a', 'z'],
      ['same', 'b', 'm'],
    ])
  })
})
