import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { modelGroupOf } from '../src/catalog/index.ts'
import { ALIAS_REGISTRY_SOURCE_ORDER } from '../src/contract/index.ts'
import { createInMemoryControlCore } from './support/memory.ts'

import type { AgentAssembly } from '../src/contract/index.ts'
import type { AliasRow, ModelRow, ObservationResolver, RegistryView } from '../src/control/index.ts'
import type { InMemoryControlOptions } from './support/memory.ts'

const PROJECT = '/rv-proj'
const HOME = '/rv-home'
const AGENTS = join(PROJECT, '.dsh', 'agents')
const REGISTRY_PATH = join(AGENTS, 'registry.yaml')
const USER_REGISTRY_PATH = join(HOME, 'agents', 'registry.yaml')
const ALPHA_PATH = join(AGENTS, 'alpha', 'alpha.agent.md')
const BETA_PATH = join(AGENTS, 'beta', 'beta.agent.md')

const PROJECT_REGISTRY = [
  'models:',
  '  chat: { provider: openai, model: gpt-5, modelGroup: family }',
  '  fallback: { provider: openai, model: gpt-4o-mini, modelGroup: family }',
  '  local: { provider: local, model: qwen }',
  '  off: { provider: vendor, model: retired, available: false }',
  '  trigger: { provider: p, model: trigger-model, modelGroup: switchable, available: false }',
  '  folded: { provider: p, model: folded-model, modelGroup: switchable }',
  '  shadowed: { provider: p, model: shadowed, modelGroup: shadow-group }',
  '  shared-a: { provider: shared, model: shared-model }',
  '  shared-b: { provider: shared, model: shared-model }',
  '  shared-off: { provider: shared, model: shared-model, available: false }',
  '  slash-a: { provider: a/b, model: c }',
  '  slash-b: { provider: a, model: b/c }',
  'aliases:',
  '  smart: [chat, fallback]',
  '  mixed: [missing, off, local, chat]',
  '  disabled-only: [off]',
  '  chat-direct: [chat]',
  '  route-a: [slash-a]',
  '  route-b: [slash-b]',
].join('\n')

const USER_REGISTRY = [
  'models:',
  '  chat: { provider: legacy, model: legacy-chat, modelGroup: legacy-group }',
  '  useronly: { provider: user-vendor, model: user-model }',
  '  shadowed: { provider: old, model: old-shadowed, modelGroup: old-group, available: false }',
  '  dsh-group-trigger: { provider: dg, model: dg-model, modelGroup: dsh-default, available: false }',
  'aliases:',
  '  smart: [useronly]',
  '  user-alias: [useronly]',
].join('\n')

function baseFiles(): Record<string, string> {
  return {
    [join(PROJECT, '.git')]: '',
    [REGISTRY_PATH]: PROJECT_REGISTRY,
    [USER_REGISTRY_PATH]: USER_REGISTRY,
    [ALPHA_PATH]: '---\nname: Alpha\nmodelOrder: [smart, user-alias]\n---\nAlpha body\n',
    [BETA_PATH]: '---\nname: Beta\nmodelOrder: [smart]\n---\nBeta body\n',
  }
}

function createViewCore(overrides: Partial<InMemoryControlOptions> = {}) {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: baseFiles(),
    readDefaultPair: () => ({ provider: 'default-vendor', model: 'default-model' }),
    ...overrides,
  })
}

function modelRow(view: RegistryView, name: string): ModelRow {
  const row = view.rows.find((candidate): candidate is ModelRow => candidate.kind === 'model' && candidate.name === name)
  if (row === undefined) throw new Error(`missing model row: ${name}`)
  return row
}

function aliasRow(view: RegistryView, name: string): AliasRow {
  const row = view.rows.find((candidate): candidate is AliasRow => candidate.kind === 'alias' && candidate.name === name)
  if (row === undefined) throw new Error(`missing alias row: ${name}`)
  return row
}

const unchangedPair = () => ({ provider: 'default-vendor', model: 'default-model' })

describe('catalog modelGroupOf helper', () => {
  it('is public from catalog and falls back to the model entry name', () => {
    expect(modelGroupOf({ modelName: 'chat', provider: 'p', model: 'm', available: true })).toBe('chat')
    expect(modelGroupOf({ modelName: 'chat', provider: 'p', model: 'm', available: true, modelGroup: 'family' })).toBe('family')
  })
})

describe('control registryView relation core', () => {
  it('projects merged model rows with declaration, effective, layer and group facts', async () => {
    const core = createViewCore()
    const snapshot = await core.snapshot()
    const view = await core.registryView({ space: 'merged', kind: 'model' })

    expect(view.cwd).toBe(PROJECT)
    expect(view.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
    expect(view.query).toEqual({ space: 'merged', kind: 'model', text: '', onlyIssues: false, sort: 'name', direction: 'asc' })
    expect(view.healthObservation).toEqual({ state: 'unavailable' })
    expect(view.agentIdentities).toEqual([
      { providerId: 'project-dsh', origin: 'user', agentName: 'alpha' },
      { providerId: 'project-dsh', origin: 'user', agentName: 'beta' },
    ])
    expect(view.counts.total).toBe(snapshot.models.length)
    expect(view.counts.visible).toBe(view.rows.length)
    expect(view.counts.spaces.merged).toEqual({ models: snapshot.models.length, aliases: snapshot.aliases.length })
    expect(view.counts.spaces.project).toEqual({ models: 12, aliases: 6 })
    expect(view.counts.spaces.user).toEqual({ models: 4, aliases: 2 })
    expect(view.availability).toEqual({
      spaces: { merged: true, project: true, user: true },
      layers: {
        'project-dsh': { present: true, models: 12, aliases: 6, dropped: false, diagnostics: [] },
        'user-dsh': { present: true, models: 4, aliases: 2, dropped: false, diagnostics: [] },
      },
    })
    expect('groups' in view).toBe(true)

    const chat = modelRow(view, 'chat')
    expect(chat.key).toBe('model:merged:chat')
    expect(chat.source).toBe('project-dsh')
    expect(chat.path).toBe(REGISTRY_PATH)
    expect(chat.layer).toEqual({ kind: 'shadows', count: 1, takeover: { source: 'user-dsh', path: USER_REGISTRY_PATH } })
    expect(chat.provider).toBe('openai')
    expect(chat.model).toBe('gpt-5')
    expect(chat.route).toEqual({ provider: 'openai', model: 'gpt-5' })
    expect(chat.effectiveRoute).toEqual({ provider: 'openai', model: 'gpt-5' })
    expect(chat.declaration).toEqual(chat.effective)
    expect(chat.available).toBe(true)
    expect(chat.declaredAvailable).toBe(true)
    expect(chat.declaredGroup).toBe('family')
    expect(chat.group).toBe('family')
    expect(chat.effectiveDeclaration).toBe(true)
    expect(chat.editable).toBe(true)
    expect(chat.readOnly).toBe(false)
    expect(chat.folded).toBe(false)
    expect(chat.effectiveDisabledBy).toBeNull()
    expect(chat.hasIssues).toBe(false)
    expect('sysPrompt' in chat).toBe(false)
    expect(chat.aliases.map((alias) => alias.alias)).toEqual(['smart', 'mixed', 'chat-direct'])
    expect(chat.fanIn.map((alias) => alias.alias)).toEqual(['smart', 'mixed', 'chat-direct'])
    expect(chat.reach.map((entry) => [entry.agent, entry.via])).toEqual([
      ['alpha', ['smart']],
      ['beta', ['smart']],
    ])

    const shadowed = modelRow(view, 'shadowed')
    expect(shadowed.declaredAvailable).toBe(true)
    expect(shadowed.declaredGroup).toBe('shadow-group')
    expect(shadowed.available).toBe(true)
    expect(shadowed.hasIssues).toBe(false)

    const trigger = modelRow(view, 'trigger')
    expect(trigger.declaredAvailable).toBe(false)
    expect(trigger.available).toBe(false)
    expect(trigger.effectiveDisabledBy).toBe('declaration')
    expect(trigger.folded).toBe(false)
    expect(trigger.hasIssues).toBe(true)

    const folded = modelRow(view, 'folded')
    expect(folded.declaredAvailable).toBe(true)
    expect(folded.available).toBe(false)
    expect(folded.effectiveDisabledBy).toBe('group')
    expect(folded.folded).toBe(true)
    expect(folded.hasIssues).toBe(true)

    const off = modelRow(view, 'off')
    expect(off.declaredAvailable).toBe(false)
    expect(off.available).toBe(false)
    expect(off.effectiveDisabledBy).toBe('declaration')
    expect(off.folded).toBe(false)

    const opaque = modelRow(view, 'dsh-default')
    expect(opaque.source).toBe('built-in')
    expect(opaque.path).toBeUndefined()
    expect(opaque.readOnly).toBe(true)
    expect(opaque.effectiveDeclaration).toBe(true)
    expect(opaque.editable).toBe(false)
    expect(opaque.synthesized).toBe(true)
    expect(opaque.group).toBe('dsh-default')
    expect(opaque.available).toBe(false)
    expect(opaque.declaredAvailable).toBeUndefined()
    expect('declaredGroup' in opaque).toBe(false)
    expect(opaque.declaredGroup).toBeUndefined()
    expect(opaque.folded).toBe(true)
    expect(opaque.effectiveDisabledBy).toBe('group')
    expect(opaque.hasIssues).toBe(true)
    expect(opaque.layer.kind).toBe('none')

    const switchable = view.groups?.switchable
    expect(switchable?.available).toBe(false)
    expect(switchable?.members.map((member) => member.name)).toEqual(['folded', 'trigger'])
    expect(switchable?.triggers).toEqual([
      { name: 'trigger', source: 'project-dsh', path: REGISTRY_PATH, route: { provider: 'p', model: 'trigger-model' } },
    ])
    expect(switchable?.opaque).toEqual([])
    expect(switchable?.members[0]).toMatchObject({
      name: 'folded',
      declaredAvailable: true,
      declaredSource: 'project-dsh',
      declaredPath: REGISTRY_PATH,
      available: false,
      effectiveSource: 'project-dsh',
      effectivePath: REGISTRY_PATH,
      readOnly: false,
      editable: true,
      trigger: false,
      folded: true,
      effectiveDisabledBy: 'group',
    })
    expect(switchable?.members[1]).toMatchObject({
      name: 'trigger',
      declaredAvailable: false,
      available: false,
      trigger: true,
      folded: false,
      effectiveDisabledBy: 'declaration',
    })

    const defaultGroup = view.groups?.['dsh-default']
    expect(defaultGroup?.available).toBe(false)
    expect(defaultGroup?.members.map((member) => member.name)).toEqual(['dsh-default', 'dsh-group-trigger'])
    expect(defaultGroup?.opaque).toEqual(['dsh-default'])
    expect(defaultGroup?.triggers).toEqual([
      { name: 'dsh-group-trigger', source: 'user-dsh', path: USER_REGISTRY_PATH, route: { provider: 'dg', model: 'dg-model' } },
    ])
    expect(defaultGroup?.members[0]).toMatchObject({
      name: 'dsh-default',
      available: false,
      effectiveSource: 'built-in',
      readOnly: true,
      editable: false,
      trigger: false,
      folded: true,
      effectiveDisabledBy: 'group',
    })
    expect('declaredAvailable' in (defaultGroup?.members[0] ?? {})).toBe(false)
    expect(defaultGroup?.members[0]?.declaredSource).toBeUndefined()
    expect(defaultGroup?.members[1]).toMatchObject({
      name: 'dsh-group-trigger',
      declaredAvailable: false,
      available: false,
      trigger: true,
      folded: false,
      effectiveDisabledBy: 'declaration',
      editable: true,
    })
  })

  it('keeps declaredGroup as the raw modelGroup declaration, absent when undeclared', async () => {
    const core = createViewCore()
    const merged = await core.registryView({ space: 'merged', kind: 'model' })
    const project = await core.registryView({ space: 'project', kind: 'model' })
    const user = await core.registryView({ space: 'user', kind: 'model' })

    const mergedChat = modelRow(merged, 'chat')
    expect(mergedChat.declaredGroup).toBe('family')
    expect(mergedChat.group).toBe('family')

    const mergedLocal = modelRow(merged, 'local')
    expect(mergedLocal.declaredAvailable).toBe(true)
    expect('declaredGroup' in mergedLocal).toBe(false)
    expect(mergedLocal.declaredGroup).toBeUndefined()
    expect(mergedLocal.group).toBe('local')

    const mergedUserOnly = modelRow(merged, 'useronly')
    expect('declaredGroup' in mergedUserOnly).toBe(false)
    expect(mergedUserOnly.group).toBe('useronly')

    const mergedTrigger = modelRow(merged, 'dsh-group-trigger')
    expect(mergedTrigger.declaredGroup).toBe('dsh-default')
    expect(mergedTrigger.group).toBe('dsh-default')

    const projectLocal = modelRow(project, 'local')
    expect(projectLocal.declaredAvailable).toBe(true)
    expect('declaredGroup' in projectLocal).toBe(false)
    expect(projectLocal.group).toBe('local')
    expect(modelRow(project, 'chat').declaredGroup).toBe('family')

    const userOnly = modelRow(user, 'useronly')
    expect(userOnly.declaredAvailable).toBe(true)
    expect('declaredGroup' in userOnly).toBe(false)
    expect(userOnly.group).toBe('useronly')
    expect(modelRow(user, 'chat').declaredGroup).toBe('legacy-group')
    expect(modelRow(user, 'chat').group).toBe('family')
    expect(modelRow(user, 'shadowed').declaredGroup).toBe('old-group')
    expect(modelRow(user, 'shadowed').group).toBe('shadow-group')

    const builtIn = modelRow(merged, 'dsh-default')
    expect('declaredAvailable' in builtIn).toBe(false)
    expect('declaredGroup' in builtIn).toBe(false)
    expect(builtIn.group).toBe('dsh-default')
  })

  it('derives model row, group member and prompt lineage facts from one shared computation', async () => {
    const core = createViewCore()
    const [merged, project, user, lineage] = await Promise.all([
      core.registryView({ space: 'merged', kind: 'model' }),
      core.registryView({ space: 'project', kind: 'model' }),
      core.registryView({ space: 'user', kind: 'model' }),
      core.promptLineage(),
    ])
    const groups = merged.groups ?? {}
    expect(lineage.models.some((model) => model.name === 'dsh-default' && model.synthesized)).toBe(true)

    for (const model of lineage.models) {
      const row = modelRow(merged, model.name)
      expect(row.available).toBe(model.available)
      expect(row.declaredAvailable).toBe(model.declaredAvailable)
      expect('declaredAvailable' in row).toBe('declaredAvailable' in model)
      expect(row.declaredGroup).toBe(model.declaredGroup)
      expect('declaredGroup' in row).toBe('declaredGroup' in model)
      expect(row.group).toBe(model.group)
      expect(row.folded).toBe(model.folded)
      expect(row.effectiveDisabledBy).toBe(model.effectiveDisabledBy)

      const member = groups[row.group]?.members.find((candidate) => candidate.name === row.name)
      expect(member).toBeDefined()
      if (member === undefined) continue
      expect(member.available).toBe(model.available)
      expect(member.declaredAvailable).toBe(model.declaredAvailable)
      expect('declaredAvailable' in member).toBe('declaredAvailable' in model)
      expect(member.folded).toBe(model.folded)
      expect(member.effectiveDisabledBy).toBe(model.effectiveDisabledBy)
    }

    for (const view of [project, user]) {
      for (const row of view.rows) {
        if (row.kind !== 'model') continue
        const effective = modelRow(merged, row.name)
        expect(row.declaredAvailable).toBe(row.declaration.available)
        expect('declaredAvailable' in row).toBe(row.declaration.available !== undefined)
        expect(row.declaredGroup).toBe(row.declaration.modelGroup)
        expect('declaredGroup' in row).toBe(row.declaration.modelGroup !== undefined)
        expect(row.group).toBe(effective.group)
        expect(row.folded).toBe(effective.folded)
        expect(row.effectiveDisabledBy).toBe(effective.effectiveDisabledBy)
      }
    }

    expect(modelRow(merged, 'trigger')).toMatchObject({
      declaredAvailable: false,
      declaredGroup: 'switchable',
      effectiveDisabledBy: 'declaration',
      folded: false,
    })
    expect(modelRow(merged, 'folded')).toMatchObject({
      declaredAvailable: true,
      declaredGroup: 'switchable',
      effectiveDisabledBy: 'group',
      folded: true,
    })
    expect(modelRow(project, 'folded')).toMatchObject({
      declaredAvailable: true,
      declaredGroup: 'switchable',
      effectiveDisabledBy: 'group',
      folded: true,
    })
    expect(modelRow(user, 'chat')).toMatchObject({
      declaredAvailable: true,
      declaredGroup: 'legacy-group',
      group: 'family',
      effectiveDisabledBy: null,
      folded: false,
    })
    expect('declaredGroup' in modelRow(merged, 'local')).toBe(false)
    expect(modelRow(merged, 'dsh-default')).toMatchObject({
      group: 'dsh-default',
      available: false,
      effectiveDisabledBy: 'group',
      folded: true,
      synthesized: true,
    })
    expect('declaredAvailable' in modelRow(merged, 'dsh-default')).toBe(false)
    expect('declaredGroup' in modelRow(merged, 'dsh-default')).toBe(false)
  })

  it('projects merged alias rows with effective pools, relations and fan-in', async () => {
    const core = createViewCore()
    const view = await core.registryView({ space: 'merged', kind: 'alias' })

    expect('groups' in view).toBe(false)
    expect(view.counts.total).toBe(8)
    expect(view.counts.visible).toBe(8)

    const smart = aliasRow(view, 'smart')
    expect(smart.key).toBe('alias:merged:smart')
    expect(smart.source).toBe('project-dsh')
    expect(smart.path).toBe(REGISTRY_PATH)
    expect(smart.layer).toEqual({ kind: 'shadows', count: 1, takeover: { source: 'user-dsh', path: USER_REGISTRY_PATH } })
    expect(smart.declaration).toEqual(smart.effective)
    expect(smart.targets).toEqual(['chat', 'fallback'])
    expect(smart.pool.map((entry) => [entry.name, entry.state, entry.route])).toEqual([
      ['chat', 'selected', { provider: 'openai', model: 'gpt-5' }],
      ['fallback', 'not-reached', { provider: 'openai', model: 'gpt-4o-mini' }],
    ])
    expect(smart.pool.every((entry) => entry.health === undefined)).toBe(true)
    expect(smart.selectedTarget?.name).toBe('chat')
    expect(smart.target?.modelName).toBe('chat')
    expect(smart.available).toBe(true)
    expect(smart.health).toBeUndefined()
    expect(smart.users).toEqual(['alpha', 'beta'])
    expect(smart.fanIn.map((alias) => alias.alias)).toEqual(['mixed', 'chat-direct'])
    expect(smart.dangling).toBe(false)
    expect(smart.disabled).toBe(false)
    expect(smart.hasIssues).toBe(false)
    expect(smart.readOnly).toBe(false)

    const mixed = aliasRow(view, 'mixed')
    expect(mixed.pool.map((entry) => entry.state)).toEqual(['unknown-model', 'disabled', 'selected', 'not-reached'])
    expect(mixed.pool[0]?.health).toBeUndefined()
    expect(mixed.target?.modelName).toBe('local')
    expect(mixed.dangling).toBe(true)
    expect(mixed.disabled).toBe(false)
    expect(mixed.hasIssues).toBe(true)

    const disabledOnly = aliasRow(view, 'disabled-only')
    expect(disabledOnly.pool.map((entry) => entry.state)).toEqual(['disabled'])
    expect(disabledOnly.target).toBeUndefined()
    expect(disabledOnly.selectedTarget).toBeUndefined()
    expect(disabledOnly.available).toBeUndefined()
    expect(disabledOnly.health).toBeUndefined()
    expect(disabledOnly.dangling).toBe(false)
    expect(disabledOnly.disabled).toBe(true)
    expect(disabledOnly.hasIssues).toBe(true)

    const builtIn = aliasRow(view, 'dsh-default')
    expect(builtIn.source).toBe('built-in')
    expect(builtIn.path).toBeUndefined()
    expect(builtIn.readOnly).toBe(true)
    expect(builtIn.layer.kind).toBe('none')
    expect(builtIn.pool.map((entry) => entry.state)).toEqual(['disabled'])
    expect(builtIn.target).toBeUndefined()
    expect(builtIn.fanIn).toEqual([])
    expect(builtIn.disabled).toBe(true)
    expect(builtIn.hasIssues).toBe(true)
  })

  it('keeps layer declarations raw while evaluating pools, fan-in and writability on the effective face', async () => {
    const core = createViewCore()
    const projectModels = await core.registryView({ space: 'project', kind: 'model' })
    const userModels = await core.registryView({ space: 'user', kind: 'model' })
    const projectAliases = await core.registryView({ space: 'project', kind: 'alias' })
    const userAliases = await core.registryView({ space: 'user', kind: 'alias' })

    expect(projectModels.counts.total).toBe(12)
    expect(userModels.counts.total).toBe(4)
    expect(projectAliases.counts.total).toBe(6)
    expect(userAliases.counts.total).toBe(2)
    expect(projectModels.counts.spaces).toEqual(userAliases.counts.spaces)

    const projectShadowed = modelRow(projectModels, 'shadowed')
    expect(projectShadowed.layer).toEqual({
      kind: 'covers',
      count: 1,
      covered: [{ source: 'user-dsh', path: USER_REGISTRY_PATH }],
      takeover: { source: 'user-dsh', path: USER_REGISTRY_PATH },
    })
    expect(projectShadowed.declaredAvailable).toBe(true)
    expect(projectShadowed.effectiveDeclaration).toBe(true)
    expect(projectShadowed.editable).toBe(true)

    const userShadowed = modelRow(userModels, 'shadowed')
    expect(userShadowed.provider).toBe('old')
    expect(userShadowed.model).toBe('old-shadowed')
    expect(userShadowed.route).toEqual({ provider: 'old', model: 'old-shadowed' })
    expect(userShadowed.declaration).toMatchObject({ provider: 'old', model: 'old-shadowed', available: false })
    expect(userShadowed.effectiveRoute).toEqual({ provider: 'p', model: 'shadowed' })
    expect(userShadowed.effective.provider).toBe('p')
    expect(userShadowed.available).toBe(true)
    expect(userShadowed.declaredAvailable).toBe(false)
    expect(userShadowed.declaredGroup).toBe('old-group')
    expect(userShadowed.group).toBe('shadow-group')
    expect(userShadowed.effectiveDeclaration).toBe(false)
    expect(userShadowed.editable).toBe(false)
    expect(userShadowed.folded).toBe(false)
    expect(userShadowed.effectiveDisabledBy).toBeNull()
    expect(userShadowed.hasIssues).toBe(true)
    expect(userShadowed.layer).toEqual({
      kind: 'covered',
      count: 1,
      coveredBy: { source: 'project-dsh', path: REGISTRY_PATH },
    })
    expect(userShadowed.aliases).toEqual([])
    expect(userShadowed.reach).toEqual([])

    const projectSmart = aliasRow(projectAliases, 'smart')
    expect(projectSmart.layer).toEqual({
      kind: 'covers',
      count: 1,
      covered: [{ source: 'user-dsh', path: USER_REGISTRY_PATH }],
      takeover: { source: 'user-dsh', path: USER_REGISTRY_PATH },
    })
    expect(projectSmart.declaration.targets).toEqual(['chat', 'fallback'])

    const userSmart = aliasRow(userAliases, 'smart')
    expect(userSmart.source).toBe('user-dsh')
    expect(userSmart.path).toBe(USER_REGISTRY_PATH)
    expect(userSmart.declaration.targets).toEqual(['useronly'])
    expect(userSmart.effective.alias).toBe('smart')
    expect(userSmart.targets).toEqual(['chat', 'fallback'])
    expect(userSmart.pool.map((entry) => entry.state)).toEqual(['selected', 'not-reached'])
    expect(userSmart.target?.modelName).toBe('chat')
    expect(userSmart.fanIn.map((alias) => alias.alias)).toEqual(['mixed', 'chat-direct'])
    expect(userSmart.users).toEqual(['alpha', 'beta'])
    expect(userSmart.layer).toEqual({
      kind: 'covered',
      count: 1,
      coveredBy: { source: 'project-dsh', path: REGISTRY_PATH },
    })

    expect(projectModels.groups?.switchable?.members.map((member) => [member.name, member.editable])).toEqual([
      ['folded', true],
      ['trigger', true],
    ])
    expect(userModels.groups?.switchable?.members.map((member) => [member.name, member.editable])).toEqual([
      ['folded', false],
      ['trigger', false],
    ])
    expect(userModels.groups?.['dsh-default']?.members.map((member) => [member.name, member.editable])).toEqual([
      ['dsh-default', false],
      ['dsh-group-trigger', true],
    ])
    expect(projectModels.groups?.['dsh-default']?.members.map((member) => [member.name, member.editable])).toEqual([
      ['dsh-default', false],
      ['dsh-group-trigger', false],
    ])
  })

  it('evaluates text, onlyIssues, sorts and tie-breaks deterministically', async () => {
    const core = createViewCore()
    const all = await core.registryView({ space: 'merged', kind: 'model' })
    expect(all.rows).toHaveLength(15)

    const whitespace = await core.registryView({ space: 'merged', kind: 'model', text: '   ' })
    expect(whitespace.query.text).toBe('')
    expect(whitespace.rows).toHaveLength(all.rows.length)

    const machineWord = await core.registryView({ space: 'merged', kind: 'model', text: '  USER-DSH  ' })
    expect(machineWord.query).toEqual({
      space: 'merged',
      kind: 'model',
      text: 'USER-DSH',
      onlyIssues: false,
      sort: 'name',
      direction: 'asc',
    })
    expect(machineWord.rows.length).toBeGreaterThan(0)
    expect(machineWord.rows.every((row) => row.source === 'user-dsh')).toBe(true)

    const issues = await core.registryView({ space: 'merged', kind: 'model', onlyIssues: true })
    expect(issues.counts.total).toBe(all.counts.total)
    expect(issues.rows).toEqual(all.rows.filter((row) => row.hasIssues))
    expect(issues.counts.visible).toBe(issues.rows.length)

    const byRefs = await core.registryView({ space: 'merged', kind: 'model', sort: 'refs', direction: 'desc' })
    const refCounts = byRefs.rows.map((row) => row.kind === 'model' ? row.aliases.length : 0)
    expect(refCounts).toEqual([...refCounts].sort((left, right) => right - left))
    for (let index = 1; index < byRefs.rows.length; index += 1) {
      const previous = byRefs.rows[index - 1]
      const current = byRefs.rows[index]
      if (previous === undefined || current === undefined) continue
      const previousRefs = previous.kind === 'model' ? previous.aliases.length : 0
      const currentRefs = current.kind === 'model' ? current.aliases.length : 0
      if (previousRefs === currentRefs) {
        expect(previous.name.localeCompare(current.name, 'zh-CN')).toBeLessThanOrEqual(0)
      }
    }

    const byLayer = await core.registryView({ space: 'merged', kind: 'model', sort: 'layer', direction: 'asc' })
    const rank = (source: (typeof ALIAS_REGISTRY_SOURCE_ORDER)[number]) => ALIAS_REGISTRY_SOURCE_ORDER.indexOf(source)
    for (let index = 1; index < byLayer.rows.length; index += 1) {
      const previous = byLayer.rows[index - 1]
      const current = byLayer.rows[index]
      if (previous === undefined || current === undefined) continue
      expect(rank(previous.source)).toBeLessThanOrEqual(rank(current.source))
      if (previous.source === current.source) {
        expect(previous.name.localeCompare(current.name, 'zh-CN')).toBeLessThanOrEqual(0)
      }
    }

    const byLayerDesc = await core.registryView({ space: 'merged', kind: 'model', sort: 'layer', direction: 'desc' })
    expect(byLayerDesc.rows[0]?.source).toBe('built-in')
    expect(byLayerDesc.rows.at(-1)?.source).toBe('project-dsh')
    for (let index = 1; index < byLayerDesc.rows.length; index += 1) {
      const previous = byLayerDesc.rows[index - 1]
      const current = byLayerDesc.rows[index]
      if (previous === undefined || current === undefined) continue
      if (previous.source === current.source) {
        expect(previous.name.localeCompare(current.name, 'zh-CN')).toBeLessThanOrEqual(0)
      }
    }

    const byNameDesc = await core.registryView({ space: 'merged', kind: 'model', sort: 'name', direction: 'desc' })
    const expectedNames = [...all.rows.map((row) => row.name)].sort((left, right) => -left.localeCompare(right, 'zh-CN'))
    expect(byNameDesc.rows.map((row) => row.name)).toEqual(expectedNames)
  })

  it('reports empty-space and dropped-layer availability facts without falling back to merged', async () => {
    const core = createViewCore()
    const userGlobalSnapshot = await core.snapshot({ cwd: null })
    const project = await core.registryView({ space: 'project', kind: 'model' }, { cwd: null })

    expect(project.cwd).toBeNull()
    expect(project.scope).toEqual({ cwd: null, projectRoot: null })
    expect(project.rows).toEqual([])
    expect(project.counts).toEqual({
      total: 0,
      visible: 0,
      spaces: {
        merged: { models: userGlobalSnapshot.models.length, aliases: userGlobalSnapshot.aliases.length },
        project: { models: 0, aliases: 0 },
        user: { models: 4, aliases: 2 },
      },
    })
    expect(project.availability.spaces).toEqual({ merged: true, project: false, user: true })
    expect(project.availability.layers['project-dsh']).toEqual({
      present: false,
      models: 0,
      aliases: 0,
      dropped: false,
      diagnostics: [],
    })
    expect(project.availability.layers['user-dsh']).toEqual({
      present: true,
      models: 4,
      aliases: 2,
      dropped: false,
      diagnostics: [],
    })

    const dropped = createInMemoryControlCore({
      projectRoot: PROJECT,
      dshHome: HOME,
      files: { ...baseFiles(), [REGISTRY_PATH]: 'models:\n  broken:\n    provider: p\n' },
      readDefaultPair: unchangedPair,
    })
    const droppedView = await dropped.registryView({ space: 'project', kind: 'model' })
    const projectLayer = droppedView.availability.layers['project-dsh']
    expect(projectLayer.present).toBe(true)
    expect(projectLayer.models).toBe(0)
    expect(projectLayer.aliases).toBe(0)
    expect(projectLayer.dropped).toBe(true)
    expect(projectLayer.diagnostics.length).toBeGreaterThan(0)
    expect(projectLayer.diagnostics[0]?.code).toBe('invalid-registry')
    expect(typeof projectLayer.diagnostics[0]?.messageKey).toBe('string')
    expect('message' in (projectLayer.diagnostics[0] ?? {})).toBe(false)
    expect(droppedView.rows).toEqual([])
    expect(droppedView.counts.total).toBe(0)
  })
})

describe('control registryView health observation decoration', () => {
  it('omits every health field while the observation surface is unavailable, even for disabled config', async () => {
    const core = createViewCore()
    const models = await core.registryView({ space: 'merged', kind: 'model' })
    const aliases = await core.registryView({ space: 'merged', kind: 'alias' })

    expect(models.healthObservation).toEqual({ state: 'unavailable' })
    expect(aliases.healthObservation).toEqual({ state: 'unavailable' })
    for (const row of models.rows) expect('health' in row).toBe(false)
    for (const row of aliases.rows) {
      expect('health' in row).toBe(false)
      if (row.kind === 'alias') {
        for (const entry of row.pool) expect('health' in entry).toBe(false)
      }
    }
    const off = modelRow(models, 'off')
    expect(off.available).toBe(false)
    expect(off.effectiveDisabledBy).toBe('declaration')
  })

  it('marks ready-empty ledgers active/disabled and gives aliases selected-target health only', async () => {
    const core = createViewCore({
      resolveObservations: () => ({ observations: { routes: [] }, observedAt: 12345 }),
    })
    const models = await core.registryView({ space: 'merged', kind: 'model' })
    const aliases = await core.registryView({ space: 'merged', kind: 'alias' })

    expect(models.healthObservation).toEqual({ state: 'ready', observedAt: 12345 })
    expect(aliases.healthObservation).toEqual({ state: 'ready', observedAt: 12345 })
    expect(modelRow(models, 'chat').health).toBe('active')
    expect(modelRow(models, 'off').health).toBe('disabled')
    expect(modelRow(models, 'trigger').health).toBe('disabled')
    expect(modelRow(models, 'folded').health).toBe('disabled')
    expect(modelRow(models, 'dsh-default').health).toBe('disabled')

    const smart = aliasRow(aliases, 'smart')
    expect(smart.health).toBe('active')
    expect(smart.pool.map((entry) => [entry.name, entry.state, entry.health])).toEqual([
      ['chat', 'selected', 'active'],
      ['fallback', 'not-reached', 'active'],
    ])
    const disabledOnly = aliasRow(aliases, 'disabled-only')
    expect(disabledOnly.health).toBeUndefined()
    expect(disabledOnly.pool[0]).toMatchObject({ name: 'off', state: 'disabled', health: 'disabled' })
    const mixed = aliasRow(aliases, 'mixed')
    expect(mixed.health).toBe('active')
    expect(mixed.pool.map((entry) => [entry.name, entry.health])).toEqual([
      ['missing', undefined],
      ['off', 'disabled'],
      ['local', 'active'],
      ['chat', 'active'],
    ])
    const builtIn = aliasRow(aliases, 'dsh-default')
    expect(builtIn.health).toBeUndefined()
    expect(builtIn.pool[0]).toMatchObject({ name: 'dsh-default', state: 'disabled', health: 'disabled' })
  })

  it('decorates per-entry final health from shared route observations without touching available', async () => {
    const core = createViewCore({
      resolveObservations: () => ({
        observations: {
          routes: [
            { route: { provider: 'openai', model: 'gpt-5' }, failures: 2 },
            { route: { provider: 'shared', model: 'shared-model' }, failures: 2 },
          ],
        },
        observedAt: 2000,
      }),
    })
    const models = await core.registryView({ space: 'merged', kind: 'model' })
    const aliases = await core.registryView({ space: 'merged', kind: 'alias' })
    const snapshot = await core.snapshot()

    expect(modelRow(models, 'chat').health).toBe('degraded')
    expect(modelRow(models, 'fallback').health).toBe('active')
    expect(aliasRow(aliases, 'smart').health).toBe('degraded')
    expect(aliasRow(aliases, 'smart').pool.map((entry) => [entry.name, entry.health])).toEqual([
      ['chat', 'degraded'],
      ['fallback', 'active'],
    ])
    expect(modelRow(models, 'shared-a').health).toBe('degraded')
    expect(modelRow(models, 'shared-b').health).toBe('degraded')
    expect(modelRow(models, 'shared-off').health).toBe('disabled')
    expect(modelRow(models, 'off').health).toBe('disabled')
    expect(snapshot.models.find((entry) => entry.modelName === 'chat')?.available).toBe(true)
    expect(snapshot.models.find((entry) => entry.modelName === 'shared-off')?.available).toBe(false)
  })

  it('uses the injected observedAt for rate-limit windows and calls the resolver once per request', async () => {
    let calls = 0
    let observedAt = 2000
    const core = createViewCore({
      resolveObservations: () => {
        calls += 1
        return {
          observations: {
            routes: [{ route: { provider: 'local', model: 'qwen' }, rateLimitStreak: 3, rateLimitSince: 1000 }],
          },
          observedAt,
        }
      },
    })

    const fresh = await core.registryView({ space: 'merged', kind: 'model' })
    expect(calls).toBe(1)
    expect(fresh.healthObservation).toEqual({ state: 'ready', observedAt: 2000 })
    expect(modelRow(fresh, 'local').health).toBe('degraded')

    observedAt = 100000
    const stale = await core.registryView({ space: 'merged', kind: 'model' })
    expect(calls).toBe(2)
    expect(stale.healthObservation).toEqual({ state: 'ready', observedAt: 100000 })
    expect(modelRow(stale, 'local').health).toBe('active')
  })

  it('keys routes structurally so provider / model slash pairs never collide', async () => {
    const core = createViewCore({
      resolveObservations: () => ({
        observations: { routes: [{ route: { provider: 'a/b', model: 'c' }, failures: 2 }] },
        observedAt: 1000,
      }),
    })
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const slashA = modelRow(view, 'slash-a')
    const slashB = modelRow(view, 'slash-b')

    expect(slashA.route).toEqual({ provider: 'a/b', model: 'c' })
    expect(slashB.route).toEqual({ provider: 'a', model: 'b/c' })
    expect(slashA.health).toBe('degraded')
    expect(slashB.health).toBe('active')
  })

  it('maps resolver errors and malformed answers to controlled states while keeping rows', async () => {
    const cases: ReadonlyArray<readonly [ObservationResolver, 'observation-read-failed' | 'observation-invalid-shape']> = [
      [() => ({ state: 'error', code: 'observation-read-failed' }), 'observation-read-failed'],
      [() => ({ state: 'error', code: 'observation-invalid-shape' }), 'observation-invalid-shape'],
      [() => ({ state: 'ready', observedAt: 1 }) as never, 'observation-invalid-shape'],
      [() => { throw new Error('reader exploded') }, 'observation-read-failed'],
      [() => ({ observations: { routes: [{ route: { provider: 1 } }] }, observedAt: 1 }) as never, 'observation-invalid-shape'],
    ]

    for (const [resolver, code] of cases) {
      const core = createViewCore({ resolveObservations: resolver })
      const view = await core.registryView({ space: 'merged', kind: 'model' })
      expect(view.healthObservation).toEqual({ state: 'error', code })
      expect(view.rows).toHaveLength(15)
      for (const row of view.rows) expect('health' in row).toBe(false)
    }
  })
})

describe('control registryView read-only and same-generation guarantees', () => {
  it('does not call assemblies, does not write files, and aligns with the snapshot generation', async () => {
    const plan = vi.fn()
    const registerAssemblySections = vi.fn()
    const assembly = { plan, registerAssemblySections } as unknown as AgentAssembly
    const core = createViewCore({ assembly })
    const before = new Map(core.files)
    const view = await core.registryView({ space: 'merged', kind: 'model' })
    const aliasView = await core.registryView({ space: 'merged', kind: 'alias' })

    expect(plan).not.toHaveBeenCalled()
    expect(registerAssemblySections).not.toHaveBeenCalled()
    const snapshot = await core.snapshot()
    expect(core.files).toEqual(before)
    expect('assemblies' in view).toBe(false)
    expect('findings' in view).toBe(false)
    expect(view.rows.map((row) => row.name).sort()).toEqual(snapshot.models.map((entry) => entry.modelName).sort())
    expect(aliasView.rows.map((row) => row.name).sort()).toEqual(snapshot.aliases.map((entry) => entry.alias).sort())
    for (const row of view.rows) {
      if (row.kind !== 'model') continue
      const snapshotModel = snapshot.models.find((entry) => entry.modelName === row.name)
      expect(row.available).toBe(snapshotModel?.available)
      expect(row.source).toBe(snapshotModel?.source)
    }
  })
})
