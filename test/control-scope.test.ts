/**
 * 工作空间范围门（票 37 / ADR-0007 / #204）。
 *
 * 这里锁死「cwd 是发现起点、不是身份」的语义：显式目录按走查找项目根、
 * 显式 null 落用户全局、目录不存在时报告无项目根且不扫描项目层更不写盘。
 * 子目录 cwd 的 registry 编辑与 /state、/registry-view、prompt-lineage
 * 读面必须共用走查后的同一项目根。
 */
import { join, resolve, sep } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { createInMemoryControlCore } from './support/memory.ts'

import type { InMemoryControlCore, InMemoryControlOptions } from './support/memory.ts'

const WORKSPACE = resolve('/scope-ws')
const NESTED = join(WORKSPACE, 'sub')
const REMOVED = join(WORKSPACE, 'removed')
const OTHER = resolve('/scope-other')
const GONE = resolve('/scope-gone')
const HOME = resolve('/scope-home')

const WS_DOC = join(WORKSPACE, '.dsh', 'agents', 'alpha', 'alpha.agent.md')
const WS_REGISTRY = join(WORKSPACE, '.dsh', 'agents', 'registry.yaml')
const OTHER_DOC = join(OTHER, '.dsh', 'agents', 'beta', 'beta.agent.md')
const OTHER_REGISTRY = join(OTHER, '.dsh', 'agents', 'registry.yaml')
const USER_DOC = join(HOME, 'agents', 'gamma', 'gamma.agent.md')
const USER_REGISTRY = join(HOME, 'agents', 'registry.yaml')

const REGISTRY_TEXT = 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\n'
const USER_REGISTRY_TEXT = 'models:\n  usermodel:\n    provider: vendor\n    model: vendor-model\n'

const FILES: Record<string, string> = {
  [join(WORKSPACE, '.git')]: '',
  [join(NESTED, '.keep')]: '',
  [WS_DOC]: '---\nname: Alpha\ndescription: workspace agent\n---\nAlpha body\n',
  [WS_REGISTRY]: REGISTRY_TEXT,
  [OTHER_DOC]: '---\nname: Beta\ndescription: other agent\n---\nBeta body\n',
  [OTHER_REGISTRY]: REGISTRY_TEXT,
  [USER_DOC]: '---\nname: Gamma\ndescription: user agent\n---\nGamma body\n',
}

/** The production walk (`findProjectRoot` over the in-memory filesystem), like the host row. */
function createCore(overrides: Partial<InMemoryControlOptions> = {}): InMemoryControlCore {
  return createInMemoryControlCore({
    projectRoot: WORKSPACE,
    dshHome: HOME,
    files: FILES,
    walkProjectRoot: true,
    ...overrides,
  })
}

const namesOf = (core: { agents: readonly { agentName: string }[] }): string[] =>
  core.agents.map((agent) => agent.agentName)

describe('工作空间范围：读取', () => {
  it('未指定 cwd 时沿用宿主默认，并报告它的项目根', async () => {
    const snapshot = await createCore().snapshot()
    expect(namesOf(snapshot)).toEqual(['alpha', 'gamma'])
    expect(snapshot.scope).toEqual({ cwd: WORKSPACE, projectRoot: WORKSPACE })
  })

  it('显式 cwd 扫描该工作空间的项目层，用户层始终在', async () => {
    const snapshot = await createCore().snapshot({ cwd: OTHER })
    expect(namesOf(snapshot)).toEqual(['beta', 'gamma'])
    expect(snapshot.scope).toEqual({ cwd: OTHER, projectRoot: OTHER })
  })

  it('cwd 是子目录时按走查找真正的项目根，层投影也落在该项目根', async () => {
    const snapshot = await createCore().snapshot({ cwd: NESTED })
    expect(namesOf(snapshot)).toEqual(['alpha', 'gamma'])
    expect(snapshot.scope).toEqual({ cwd: NESTED, projectRoot: WORKSPACE })
    expect(snapshot.registryLayers.map((layer) => [layer.source, layer.path])).toEqual([
      ['project-dsh', WS_REGISTRY],
      ['user-dsh', USER_REGISTRY],
    ])
  })

  it('cwd 为 null 是用户全局：只扫用户层与随包', async () => {
    const snapshot = await createCore().snapshot({ cwd: null })
    expect(namesOf(snapshot)).toEqual(['gamma'])
    expect(snapshot.scope).toEqual({ cwd: null, projectRoot: null })
    expect(snapshot.registryLayers.map((layer) => layer.source)).toEqual(['user-dsh'])
  })

  it('目录已不存在时报告无项目根，数据退化为用户全局且不扫描项目层', async () => {
    const snapshot = await createCore().snapshot({ cwd: GONE })
    expect(namesOf(snapshot)).toEqual(['gamma'])
    expect(snapshot.scope).toEqual({ cwd: GONE, projectRoot: null })
    expect(snapshot.registryLayers.map((layer) => layer.source)).toEqual(['user-dsh'])
  })

  it('目录不存在但祖先有 .git 时仍无项目根，不因祖先误报项目层', async () => {
    // REMOVED sits under WORKSPACE (which holds .git and a project layer) but
    // does not exist itself; the walk must stop at the starting directory.
    const snapshot = await createCore().snapshot({ cwd: REMOVED })
    expect(namesOf(snapshot)).toEqual(['gamma'])
    expect(snapshot.scope).toEqual({ cwd: REMOVED, projectRoot: null })
    expect(snapshot.registryLayers.map((layer) => layer.source)).toEqual(['user-dsh'])
  })

  it('compose 也遵守范围：用户全局下看不到项目层 Agent', async () => {
    const core = createCore()
    await expect(core.compose('alpha', { cwd: null })).rejects.toThrow('alpha')
    await expect(core.compose('alpha', { cwd: OTHER })).rejects.toThrow('alpha')
    await expect(core.compose('alpha', { cwd: WORKSPACE })).resolves.toMatchObject({ agentName: 'alpha' })
  })
})

describe('工作空间范围：注册表编辑', () => {
  it('编辑落所选工作空间的项目层，而不是宿主默认层', async () => {
    const core = createCore()
    const report = await core.applyRegistryEdit(
      { kind: 'setAvailable', modelName: 'gpt5', available: false },
      { cwd: OTHER },
    )

    expect(report.results).toEqual([{ ok: true, file: OTHER_REGISTRY }])
    expect(core.files.get(OTHER_REGISTRY)).toContain('available: false')
    expect(core.files.get(WS_REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('显式工作空间根的 addModel 仍落该工作空间项目层', async () => {
    const core = createCore()
    const report = await core.applyRegistryEdit(
      { kind: 'addModel', modelName: 'othermodel', provider: 'vendor', model: 'vendor-model', source: 'project-dsh' },
      { cwd: OTHER },
    )

    expect(report.results).toEqual([{ ok: true, file: OTHER_REGISTRY }])
    expect(core.files.get(OTHER_REGISTRY)).toContain('othermodel:')
    expect(core.files.get(WS_REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('子目录 cwd 的 addModel 选走查后的项目根并落盘到项目层', async () => {
    const core = createCore()
    const ensure = vi.spyOn(core.fileSystem, 'ensureDirectory')
    const report = await core.applyRegistryEdit(
      { kind: 'addModel', modelName: 'fresh', provider: 'openai', model: 'gpt-fresh', source: 'project-dsh' },
      { cwd: NESTED },
    )

    expect(report.results).toEqual([{ ok: true, file: WS_REGISTRY }])
    expect(core.files.get(WS_REGISTRY)).toContain('fresh:')
    expect(core.files.get(WS_REGISTRY)).toContain('model: gpt-fresh')
    expect(ensure).toHaveBeenCalledWith(join(WORKSPACE, '.dsh', 'agents'))
    expect([...core.files.keys()].filter((path) => path.startsWith(`${NESTED}${sep}`))).toEqual([join(NESTED, '.keep')])
  })

  it('子目录 cwd 的 addAlias 同样按走查后的项目根选层与落盘', async () => {
    const core = createCore()
    const report = await core.applyRegistryEdit(
      { kind: 'addAlias', alias: 'fast', target: 'gpt5', source: 'project-dsh' },
      { cwd: NESTED },
    )

    expect(report.results).toEqual([{ ok: true, file: WS_REGISTRY }])
    expect(core.files.get(WS_REGISTRY)).toContain('fast: [gpt5]')
    expect(core.files.has(join(NESTED, '.dsh', 'agents', 'registry.yaml'))).toBe(false)
  })

  it('子目录 cwd 的既有条目编辑仍以生效条目路径为唯一落点', async () => {
    const core = createCore()
    const report = await core.applyRegistryEdit(
      { kind: 'setAvailable', modelName: 'gpt5', available: false },
      { cwd: NESTED },
    )

    expect(report.results).toEqual([{ ok: true, file: WS_REGISTRY }])
    expect(core.files.get(WS_REGISTRY)).toContain('available: false')
  })

  it('目录不存在时项目层 addModel 被拒，不在不存在路径建目录或写文件', async () => {
    const core = createCore()
    const ensure = vi.spyOn(core.fileSystem, 'ensureDirectory')
    const writeNew = vi.spyOn(core.fileSystem, 'writeNewFile')
    const report = await core.applyRegistryEdit(
      { kind: 'addModel', modelName: 'ghost', provider: 'p', model: 'm', source: 'project-dsh' },
      { cwd: GONE },
    )

    expect(report.results).toHaveLength(1)
    expect(report.results[0]).toMatchObject({
      ok: false,
      file: undefined,
      code: 'invalid-edit',
      messageKey: 'diagnostic.write.invalidEdit.layerUnavailable',
      params: { source: 'project-dsh' },
    })
    expect(ensure).not.toHaveBeenCalled()
    expect(writeNew).not.toHaveBeenCalled()
    expect([...core.files.keys()].filter((path) => path.startsWith(`${GONE}${sep}`))).toEqual([])
  })

  it('祖先有 .git 的已消失目录同样不落项目层，也不在祖先或不存在路径写文件', async () => {
    const core = createCore({ files: { ...FILES, [USER_REGISTRY]: USER_REGISTRY_TEXT } })
    const before = new Map(core.files)
    const ensure = vi.spyOn(core.fileSystem, 'ensureDirectory')
    const writeNew = vi.spyOn(core.fileSystem, 'writeNewFile')
    const report = await core.applyRegistryEdit(
      { kind: 'addAlias', alias: 'orphan', target: 'usermodel', source: 'project-dsh' },
      { cwd: REMOVED },
    )

    expect(report.results).toHaveLength(1)
    expect(report.results[0]).toMatchObject({
      ok: false,
      file: undefined,
      code: 'invalid-edit',
      messageKey: 'diagnostic.write.invalidEdit.layerUnavailable',
    })
    expect(ensure).not.toHaveBeenCalled()
    expect(writeNew).not.toHaveBeenCalled()
    expect(core.files).toEqual(before)
  })

  it('用户全局下项目层编辑被拒（层不存在），不落到任何文件', async () => {
    const core = createCore()
    const report = await core.applyRegistryEdit(
      { kind: 'setAvailable', modelName: 'gpt5', available: false },
      { cwd: null },
    )

    expect(report.results).toHaveLength(1)
    expect(report.results[0]?.ok).toBe(false)
    expect(core.files.get(WS_REGISTRY)).toBe(REGISTRY_TEXT)
    expect(core.files.get(OTHER_REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('显式用户全局下用户层 addModel 仍落用户层，项目层被拒', async () => {
    const core = createCore()
    const userReport = await core.applyRegistryEdit(
      { kind: 'addModel', modelName: 'newuser', provider: 'vendor', model: 'vendor-model', source: 'user-dsh' },
      { cwd: null },
    )

    expect(userReport.results).toEqual([{ ok: true, file: USER_REGISTRY }])
    expect(core.files.get(USER_REGISTRY)).toContain('newuser:')

    const projectReport = await core.applyRegistryEdit(
      { kind: 'addModel', modelName: 'newproject', provider: 'vendor', model: 'vendor-model', source: 'project-dsh' },
      { cwd: null },
    )
    expect(projectReport.results[0]).toMatchObject({
      ok: false,
      code: 'invalid-edit',
      messageKey: 'diagnostic.write.invalidEdit.layerUnavailable',
    })
    expect(core.files.get(WS_REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('未指定 cwd 时仍按宿主默认层编辑（内部调用者的既有语义）', async () => {
    const core = createCore()
    const report = await core.applyRegistryEdit({ kind: 'setAvailable', modelName: 'gpt5', available: false })

    expect(report.results).toEqual([{ ok: true, file: WS_REGISTRY }])
    expect(core.files.get(WS_REGISTRY)).toContain('available: false')
  })
})

describe('工作空间范围：/state、/registry-view、prompt-lineage 的 scope 与层事实一致', () => {
  it('子目录 cwd 三面共用走查后的项目根与项目层', async () => {
    const core = createCore()
    const snapshot = await core.snapshot({ cwd: NESTED })
    const view = await core.registryView({ space: 'merged', kind: 'model' }, { cwd: NESTED })
    const lineage = await core.promptLineage({ cwd: NESTED })
    const expectedScope = { cwd: NESTED, projectRoot: WORKSPACE }

    expect(snapshot.scope).toEqual(expectedScope)
    expect(view.scope).toEqual(expectedScope)
    expect(lineage.scope).toEqual(expectedScope)
    expect(snapshot.registryLayers.map((layer) => [layer.source, layer.path])).toEqual([
      ['project-dsh', WS_REGISTRY],
      ['user-dsh', USER_REGISTRY],
    ])
    expect(view.availability.spaces.project).toBe(true)
    expect(view.availability.layers['project-dsh']).toMatchObject({ present: true, models: 1, aliases: 0 })
    expect(view.availability.layers['user-dsh']).toMatchObject({ present: true, models: 0, aliases: 0 })
    expect(lineage.layers[0]).toMatchObject({
      source: 'project-dsh',
      path: WS_REGISTRY,
      state: 'declared',
      counts: { models: 1, aliases: 0 },
    })
    expect(lineage.layers[1]).toMatchObject({ source: 'user-dsh', state: 'missing' })
    expect(lineage.models.find((model) => model.name === 'gpt5')).toMatchObject({
      source: 'project-dsh',
      path: WS_REGISTRY,
    })
  })

  it('目录不存在（含祖先 .git）时三面都报告无项目根且没有项目层事实', async () => {
    for (const cwd of [GONE, REMOVED]) {
      const core = createCore()
      const snapshot = await core.snapshot({ cwd })
      const view = await core.registryView({ space: 'project', kind: 'model' }, { cwd })
      const lineage = await core.promptLineage({ cwd })
      const expectedScope = { cwd, projectRoot: null }

      expect(snapshot.scope).toEqual(expectedScope)
      expect(view.scope).toEqual(expectedScope)
      expect(lineage.scope).toEqual(expectedScope)
      expect(namesOf(snapshot)).toEqual(['gamma'])
      expect(snapshot.registryLayers.map((layer) => layer.source)).toEqual(['user-dsh'])
      expect(view.availability.spaces.project).toBe(false)
      expect(view.availability.layers['project-dsh']).toMatchObject({ present: false, models: 0, aliases: 0 })
      expect(view.rows).toEqual([])
      expect(lineage.layers[0]).toMatchObject({
        source: 'project-dsh',
        state: 'not-scanned',
        counts: { models: 0, aliases: 0 },
        diagnostics: [],
      })
      expect('path' in (lineage.layers[0] ?? {})).toBe(false)
      expect(lineage.models).toEqual([])
    }
  })
})
