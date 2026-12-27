// @vitest-environment jsdom
/**
 * 票 66 / #196 模型详情行为锚点：行与组事实来自服务端 RegistryView DTO；
 * 客户端保留可用性展示、引用 / 触达、删除门禁、新增校验与写结果词表。
 * 整组多笔计划已按 #192 / #196 移除（组可用性开关归 #240，组态归 #230）。
 */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  INITIAL_MODELS_PAGE_STATE,
  ModelsPageView,
} from '../src/client/chunks/registry/model-links.tsx'
import type { ModelsPageState, ModelsPageViewProps } from '../src/client/chunks/registry/model-links.tsx'
import { TEST_DIGESTS } from './support/digests.ts'
import { testT, testTEn } from './support/i18n.ts'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'
import { viewOfSnapshot } from './support/registry-view.ts'
import {
  EMPTY_ADD_MODEL_DRAFT,
  addModelCheckOf,
  addModelTargetOf,
  buildAddModelEdit,
  deleteGateOf,
  deleteModelEditOf,
  fanInOthersOf,
  modelPromptOf,
  setAvailableEditOf,
  writeHeadlineOf,
  writeLinesOf,
  writeToneOf,
} from '../src/client/chunks/registry/model-detail.ts'
import { registryQueryOf } from '../src/client/chunks/registry/model-links.ts'

import type { ModelRow } from '../src/control/index.ts'
import type { RegistryWriteOutcome } from '../src/dsh/client/chunk-contracts.ts'
import type {
  AgentDefinition,
  AliasDeclaration,
  AliasDefinition,
  AliasRegistryLayerSnapshot,
  ModelDeclaration,
  ModelDefinition,
} from '../src/contract/index.ts'
import type { ControlSnapshot } from '../src/control/index.ts'

const PROJECT_PATH = '/work/.dsh/agents/registry.yaml'
const USER_PATH = '/home/me/.dsh/agents/registry.yaml'

interface ModelOptions {
  readonly source?: ModelDefinition['source'] | undefined
  readonly path?: string | undefined
  readonly available?: boolean | undefined
  readonly modelGroup?: string | undefined
  readonly sysPrompt?: string | undefined
  readonly synthesized?: boolean | undefined
}

function modelDefinition(modelName: string, provider: string, model: string, options: ModelOptions = {}): ModelDefinition {
  const source = options.source ?? 'project-dsh'
  const path = options.path ?? (source === 'built-in' ? undefined : source === 'project-dsh' ? PROJECT_PATH : USER_PATH)
  return {
    modelName,
    provider,
    model,
    available: options.available ?? true,
    source,
    ...(path === undefined ? {} : { path }),
    ...(options.modelGroup === undefined ? {} : { modelGroup: options.modelGroup }),
    ...(options.sysPrompt === undefined ? {} : { sysPrompt: options.sysPrompt }),
    ...(options.synthesized === true ? { synthesized: true } : {}),
  }
}

function rawModel(modelName: string, provider: string, model: string, options: { readonly available?: boolean | undefined; readonly modelGroup?: string | undefined } = {}): ModelDeclaration {
  return {
    modelName,
    provider,
    model,
    available: options.available ?? true,
    ...(options.modelGroup === undefined ? {} : { modelGroup: options.modelGroup }),
  }
}

function rawAlias(alias: string, targets: readonly string[]): AliasDeclaration {
  return { alias, targets }
}

function aliasDefinition(alias: string, targets: readonly string[], source: AliasDefinition['source'] = 'project-dsh'): AliasDefinition {
  return {
    alias,
    targets,
    source,
    ...(source === 'built-in' ? {} : { path: source === 'project-dsh' ? PROJECT_PATH : USER_PATH }),
  }
}

function layer(
  source: AliasRegistryLayerSnapshot['source'],
  models: readonly ModelDeclaration[] = [],
  aliases: readonly AliasDeclaration[] = [],
): AliasRegistryLayerSnapshot {
  return { source, path: source === 'project-dsh' ? PROJECT_PATH : USER_PATH, fileExists: true, models, aliases }
}

function agentDefinition(agentName: string, modelOrder: readonly string[]): AgentDefinition {
  return {
    agentName,
    name: agentName,
    description: '',
    body: '',
    digests: TEST_DIGESTS,
    modelOrder,
    source: 'project-agents',
    origin: 'user',
    providerId: 'project-agents',
    extra: {},
    path: '/work/.agents/' + agentName + '/agent.md',
  }
}

function snapshotOf(input: {
  readonly models?: readonly ModelDefinition[] | undefined
  readonly aliases?: readonly AliasDefinition[] | undefined
  readonly layers?: readonly AliasRegistryLayerSnapshot[] | undefined
  readonly agents?: readonly AgentDefinition[] | undefined
  readonly projectRoot?: string | null | undefined
}): ControlSnapshot {
  const projectRoot = input.projectRoot === undefined ? '/work' : input.projectRoot
  return {
    models: input.models ?? [],
    aliases: input.aliases ?? [],
    registryLayers: input.layers ?? [],
    agents: input.agents ?? [],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: projectRoot, projectRoot },
  }
}

function fixture(projectRoot: string | null = '/work'): ControlSnapshot {
  return snapshotOf({
    projectRoot,
    layers: [
      layer(
        'project-dsh',
        [
          rawModel('fast', 'acme', 'chat'),
          rawModel('alt-fast', 'acme', 'chat'),
          rawModel('idle', 'acme', 'idle', { available: false }),
          rawModel('gpu-a', 'acme', 'gpu', { modelGroup: 'gpu', available: false }),
          rawModel('gpu-b', 'acme', 'gpu2', { modelGroup: 'gpu' }),
          rawModel('cross-a', 'acme', 'cross', { modelGroup: 'cross' }),
          rawModel('guard-a', 'acme', 'guard', { modelGroup: 'guarded', available: false }),
          rawModel('dup-a', 'acme', 'dup', { modelGroup: 'dup' }),
          rawModel('dup-b', 'acme', 'dup2', { modelGroup: 'dup' }),
          rawModel('mixed-a', 'acme', 'shared', { modelGroup: 'shared', available: false }),
        ],
        [
          rawAlias('smart', ['fast']),
          rawAlias('twin', ['fast']),
          rawAlias('alt', ['alt-fast']),
          rawAlias('orphan-alias', ['orphan']),
        ],
      ),
      layer(
        'user-dsh',
        [
          rawModel('fast', 'acme', 'chat-user'),
          rawModel('orphan', 'acme', 'orphan'),
          rawModel('cross-b', 'acme', 'cross2', { modelGroup: 'cross' }),
          rawModel('guard-b', 'acme', 'guard2', { modelGroup: 'guarded' }),
          rawModel('dup-a', 'acme', 'dup-user', { modelGroup: 'dup', available: false }),
          rawModel('gpu-b', 'acme', 'gpu2', { modelGroup: 'gpu-old' }),
        ],
        [rawAlias('legacy', ['orphan'])],
      ),
    ],
    models: [
      modelDefinition('fast', 'acme', 'chat', { sysPrompt: 'Be terse.' }),
      modelDefinition('alt-fast', 'acme', 'chat'),
      modelDefinition('idle', 'acme', 'idle', { available: false }),
      modelDefinition('gpu-a', 'acme', 'gpu', { available: false, modelGroup: 'gpu' }),
      modelDefinition('gpu-b', 'acme', 'gpu2', { available: false, modelGroup: 'gpu' }),
      modelDefinition('cross-a', 'acme', 'cross', { modelGroup: 'cross' }),
      modelDefinition('cross-b', 'acme', 'cross2', { modelGroup: 'cross', source: 'user-dsh' }),
      modelDefinition('guard-a', 'acme', 'guard', { available: false, modelGroup: 'guarded' }),
      modelDefinition('guard-b', 'acme', 'guard2', { available: false, modelGroup: 'guarded', source: 'user-dsh' }),
      modelDefinition('dup-a', 'acme', 'dup', { modelGroup: 'dup' }),
      modelDefinition('dup-b', 'acme', 'dup2', { modelGroup: 'dup' }),
      modelDefinition('orphan', 'acme', 'orphan', { source: 'user-dsh' }),
      modelDefinition('mixed-a', 'acme', 'shared', { modelGroup: 'shared', available: false }),
      modelDefinition('dsh-default', 'deepseek', 'chat', {
        source: 'built-in',
        synthesized: true,
        modelGroup: 'shared',
        available: false,
      }),
    ],
    aliases: [
      aliasDefinition('smart', ['fast']),
      aliasDefinition('twin', ['fast']),
      aliasDefinition('alt', ['alt-fast']),
      aliasDefinition('orphan-alias', ['orphan']),
      aliasDefinition('legacy', ['orphan'], 'user-dsh'),
      aliasDefinition('dsh-default', ['dsh-default'], 'built-in'),
    ],
    agents: [
      agentDefinition('reviewer', ['smart']),
      agentDefinition('twin-user', ['twin']),
      agentDefinition('alt-user', ['alt']),
      agentDefinition('orphan-user', ['orphan-alias']),
      agentDefinition('legacy-user', ['legacy']),
    ],
  })
}

function modelRow(snapshot: ControlSnapshot, space: 'merged' | 'project' | 'user', name: string): ModelRow {
  const found = viewOfSnapshot(snapshot, { space, kind: 'model' }).rows.find((row) => row.name === name)
  if (found === undefined || found.kind !== 'model') throw new Error('fixture is missing model ' + name + ' in ' + space)
  return found
}

function state(patch: Partial<ModelsPageState> = {}): ModelsPageState {
  return { ...INITIAL_MODELS_PAGE_STATE, ...patch }
}

function render(
  snapshot: ControlSnapshot,
  patch: Partial<ModelsPageState> = {},
  extra: Partial<ModelsPageViewProps> = {},
  t: ModelsPageViewProps['t'] = testT,
): string {
  const pageState = state(patch)
  const view = viewOfSnapshot(snapshot, registryQueryOf({
    space: pageState.space,
    kind: pageState.kind,
    text: pageState.text,
    sort: pageState.sort,
    direction: pageState.direction,
    onlyIssues: pageState.onlyIssues,
  }))
  const knownRows = viewOfSnapshot(snapshot, { space: view.query.space, kind: view.query.kind }).rows
  return renderToStaticMarkup(h(ModelsPageView, {
    t,
    view,
    lineage: lineageOfSnapshot(snapshot),
    knownRows,
    state: pageState,
    onState: () => {},
    onSelect: () => {},
    ...extra,
  }))
}

function renderEn(snapshot: ControlSnapshot, patch: Partial<ModelsPageState> = {}, extra: Partial<ModelsPageViewProps> = {}): string {
  return render(snapshot, patch, extra, testTEn)
}

function detailOf(html: string): string {
  const at = html.indexOf('class="model-detail"')
  return at < 0 ? '' : html.slice(at)
}

function tagAround(html: string, marker: string): string {
  const at = html.indexOf(marker)
  if (at < 0) return ''
  const start = html.lastIndexOf('<', at)
  const end = html.indexOf('>', at)
  return html.slice(start, end + 1)
}

function switchOf(html: string, name: string): string {
  const at = html.indexOf('data-model-available="' + name + '"')
  if (at < 0) return ''
  const end = html.indexOf('</label>', at)
  return html.slice(at, end)
}

const WRITE_EXTRAS: Partial<ModelsPageViewProps> = {
  onToggleAvailable: () => {},
  onDeleteModel: () => {},
  onAddModel: () => {},
}

describe('可用性与组事实来自服务端 DTO', () => {
  const snapshot = fixture()

  it('合并行直接消费 declaredAvailable / available / editable / folded / group', () => {
    const fast = modelRow(snapshot, 'merged', 'fast')
    expect(fast).toMatchObject({
      declaredAvailable: true,
      available: true,
      source: 'project-dsh',
      editable: true,
      folded: false,
      group: 'fast',
    })
    const gpu = modelRow(snapshot, 'merged', 'gpu-b')
    expect(gpu).toMatchObject({ declaredAvailable: true, available: false, folded: true, effectiveDisabledBy: 'group' })
    const idle = modelRow(snapshot, 'merged', 'idle')
    expect(idle).toMatchObject({ declaredAvailable: false, available: false, folded: false, effectiveDisabledBy: 'declaration' })
  })

  it('被高层覆盖的层行声明层与生效层分开，editable 为 false', () => {
    const row = modelRow(snapshot, 'user', 'fast')
    expect(row).toMatchObject({
      declaredAvailable: true,
      available: true,
      source: 'user-dsh',
      path: USER_PATH,
      editable: false,
      effectiveDeclaration: false,
    })
    expect(row.effective.source).toBe('project-dsh')
    expect(row.effective.path).toBe(PROJECT_PATH)
  })

  it('内置合成为只读；没有层声明时 declaredAvailable 缺席', () => {
    const row = modelRow(snapshot, 'merged', 'dsh-default')
    expect(row).toMatchObject({ readOnly: true, editable: false, synthesized: true })
    expect(row.declaredAvailable).toBeUndefined()
    expect('declaredGroup' in row).toBe(false)
    expect(row.declaredGroup).toBeUndefined()
    expect(row.group).toBe('shared')
  })

  it('组事实按生效面列出：成员 / 触发者 / 不可读组员 / 请求空间可写性', () => {
    const merged = viewOfSnapshot(snapshot, { space: 'merged', kind: 'model' })
    const gpu = merged.groups?.gpu
    expect(gpu?.members.map((member) => member.name)).toEqual(['gpu-a', 'gpu-b'])
    expect(gpu?.triggers.map((trigger) => trigger.name)).toEqual(['gpu-a'])
    expect(gpu?.members.find((member) => member.name === 'gpu-a')).toMatchObject({ declaredAvailable: false, available: false, trigger: true, editable: true })
    expect(gpu?.members.find((member) => member.name === 'gpu-b')).toMatchObject({ declaredAvailable: true, available: false, trigger: false, folded: true })

    const user = viewOfSnapshot(snapshot, { space: 'user', kind: 'model' })
    expect(user.groups?.gpu?.members.map((member) => [member.name, member.editable])).toEqual([
      ['gpu-a', false],
      ['gpu-b', false],
    ])
    expect(user.groups?.cross?.members.map((member) => [member.name, member.editable])).toEqual([
      ['cross-a', false],
      ['cross-b', true],
    ])

    const shared = merged.groups?.shared
    expect(shared?.members.map((member) => member.name)).toEqual(['dsh-default', 'mixed-a'])
    const builtInMember = shared?.members.find((member) => member.name === 'dsh-default')
    expect(builtInMember?.declaredAvailable).toBeUndefined()
    expect(builtInMember).toMatchObject({ trigger: false, readOnly: true })
    expect(shared?.triggers.map((trigger) => trigger.name)).toEqual(['mixed-a'])
    expect(shared?.opaque).toEqual(['dsh-default'])
  })

  it('跨层同名声明按生效面：被覆盖层的 false 不折叠整组', () => {
    const merged = viewOfSnapshot(snapshot, { space: 'merged', kind: 'model' })
    const dup = merged.groups?.dup
    expect(dup?.members.find((member) => member.name === 'dup-a')).toMatchObject({ declaredAvailable: true, available: true })
    expect(dup?.triggers).toEqual([])
    expect(merged.groups?.cross?.available).toBe(true)
  })
})

describe('引用列表、fan-in 与可达', () => {
  const snapshot = fixture()

  it('fan-in 去掉已经计入「指向本条目的别名」的那些', () => {
    const fast = modelRow(snapshot, 'merged', 'fast')
    expect(fast.aliases.map((alias) => alias.alias)).toEqual(['smart', 'twin'])
    expect(fanInOthersOf(fast).map((alias) => alias.alias)).toEqual(['alt'])
  })

  it('触达 agent 合并别名旁路，经路线的别名也算', () => {
    const fast = modelRow(snapshot, 'merged', 'fast')
    expect(fast.reach.map((entry) => entry.agent)).toEqual(['reviewer', 'twin-user', 'alt-user'])
    expect(fast.reach.map((entry) => entry.via.join(','))).toEqual(['smart', 'twin', 'alt'])
  })

  it('sysPrompt 预览读服务端继承投影；投影缺席不回落快照', () => {
    const lineage = lineageOfSnapshot(snapshot)
    expect(modelPromptOf(lineage, modelRow(snapshot, 'merged', 'fast'))).toBe('Be terse.')
    expect(modelPromptOf(lineage, modelRow(snapshot, 'merged', 'alt-fast'))).toBeUndefined()
    expect(modelPromptOf(null, modelRow(snapshot, 'merged', 'fast'))).toBeUndefined()
  })
})

describe('删除门禁', () => {
  const snapshot = fixture()

  it('有引用且有下层同名声明：允许并给出接管层', () => {
    const row = modelRow(snapshot, 'merged', 'fast')
    const gate = deleteGateOf(testT, row)
    expect(gate.allowed).toBe(true)
    expect(gate.needsConfirm).toBe(true)
    expect(gate.refs.map((alias) => alias.alias)).toEqual(['smart', 'twin'])
    expect(gate.takeover).toEqual({ source: 'user-dsh', path: USER_PATH })
    expect(gate.file).toBe(PROJECT_PATH)
  })

  it('有引用但没有下层：拒绝，改列引用', () => {
    const row = modelRow(snapshot, 'merged', 'orphan')
    const gate = deleteGateOf(testT, row)
    expect(gate.allowed).toBe(false)
    expect(gate.block).toBe('referenced')
    expect(gate.refs.map((alias) => alias.alias)).toEqual(['orphan-alias', 'legacy'])
    expect(gate.reason).toContain('悬空')
    expect(deleteGateOf(testTEn, row).reason).toContain('dangling')
  })

  it('无引用：允许但要求二次确认', () => {
    const row = modelRow(snapshot, 'merged', 'idle')
    expect(deleteGateOf(testT, row).allowed).toBe(true)
    expect(deleteGateOf(testT, row).needsConfirm).toBe(true)
  })

  it('内置合成只读；被高层覆盖的层行不能在层空间删除', () => {
    const builtIn = modelRow(snapshot, 'merged', 'dsh-default')
    expect(deleteGateOf(testT, builtIn)).toMatchObject({ allowed: false, block: 'read-only' })
    expect(deleteGateOf(testT, builtIn).reason).toContain('合成条目只读')
    expect(deleteGateOf(testTEn, builtIn).reason).toContain('Synthesized entries are read-only')

    const covered = modelRow(snapshot, 'user', 'fast')
    const gate = deleteGateOf(testT, covered)
    expect(gate.allowed).toBe(false)
    expect(gate.block).toBe('covered')
    expect(gate.reason).toContain('接管')
    expect(deleteGateOf(testTEn, covered).reason).toContain('taken over by')
  })

  it('编辑载荷只带名字，服务端按生效声明解析文件', () => {
    expect(deleteModelEditOf(modelRow(snapshot, 'merged', 'idle'))).toEqual({ kind: 'deleteModel', modelName: 'idle' })
    expect(setAvailableEditOf(modelRow(snapshot, 'merged', 'fast'), false)).toEqual({ kind: 'setAvailable', modelName: 'fast', available: false })
  })
})

describe('新增模型条目', () => {
  const snapshot = fixture()
  const lineage = lineageOfSnapshot(snapshot)

  it('合并视图落工作区层，用户空间落用户层', () => {
    expect(addModelTargetOf(testT, lineage, 'merged')).toEqual({ target: { source: 'project-dsh', label: 'project · .dsh', path: PROJECT_PATH } })
    expect(addModelTargetOf(testT, lineage, 'project').target?.source).toBe('project-dsh')
    expect(addModelTargetOf(testT, lineage, 'user').target?.source).toBe('user-dsh')
  })

  it('重名、空字段与非法字符都在提交前拦下', () => {
    const duplicate = addModelCheckOf(testT, lineage, 'merged', { ...EMPTY_ADD_MODEL_DRAFT, name: 'fast', provider: 'acme', model: 'chat' })
    expect(duplicate.canSubmit).toBe(false)
    expect(duplicate.problems.map((problem) => problem.field)).toContain('name')
    expect(duplicate.problems.map((problem) => problem.message).join('\n')).toContain('已有同名模型条目')
    const duplicateEn = addModelCheckOf(testTEn, lineage, 'merged', { ...EMPTY_ADD_MODEL_DRAFT, name: 'fast', provider: 'acme', model: 'chat' })
    expect(duplicateEn.problems.map((problem) => problem.message).join('\n')).toContain('already has a model entry named')
    const empty = addModelCheckOf(testT, lineage, 'merged', EMPTY_ADD_MODEL_DRAFT)
    expect(empty.problems.map((problem) => problem.field)).toEqual(['name', 'provider', 'model'])
    expect(empty.canSubmit).toBe(false)
    expect(addModelCheckOf(testT, lineage, 'merged', { ...EMPTY_ADD_MODEL_DRAFT, name: 'bad name', provider: 'acme', model: 'chat' }).canSubmit).toBe(false)
  })

  it('合法草稿可以提交，载荷按目标层与去空白构造', () => {
    const draft = { name: 'new-model', provider: ' acme ', model: ' chat ', sysPrompt: '', available: true }
    const check = addModelCheckOf(testT, lineage, 'merged', draft)
    expect(check.canSubmit).toBe(true)
    expect(check.target?.source).toBe('project-dsh')
    const edit = buildAddModelEdit(check.target as never, draft)
    expect(edit).toMatchObject({ kind: 'addModel', modelName: 'new-model', provider: 'acme', model: 'chat', source: 'project-dsh' })
    expect('sysPrompt' in edit).toBe(false)
    const userCheck = addModelCheckOf(testT, lineage, 'user', draft)
    expect(buildAddModelEdit(userCheck.target as never, draft)).toMatchObject({ source: 'user-dsh' })
  })

  it('没有项目根时合并 / 工作区空间禁写并说明', () => {
    const global = snapshotOf({ projectRoot: null, layers: [layer('user-dsh')] })
    const globalLineage = lineageOfSnapshot(global)
    expect(addModelTargetOf(testT, globalLineage, 'merged').problem?.message).toContain('没有项目根')
    expect(addModelTargetOf(testTEn, globalLineage, 'merged').problem?.message).toContain('no project root')
    expect(addModelTargetOf(testT, globalLineage, 'project').problem?.message).toContain('没有项目根')
    expect(addModelCheckOf(testT, globalLineage, 'merged', { ...EMPTY_ADD_MODEL_DRAFT, name: 'x', provider: 'p', model: 'm' }).canSubmit).toBe(false)
  })

  it('继承投影缺席时新增校验 fail-closed，不从快照重建层事实', () => {
    const check = addModelCheckOf(testT, null, 'merged', { ...EMPTY_ADD_MODEL_DRAFT, name: 'x', provider: 'p', model: 'm' })
    expect(check.canSubmit).toBe(false)
    expect(check.problems.map((problem) => problem.message).join('\n')).toContain('提示词继承投影不可用')
  })
})

describe('写结果词表', () => {
  it('成功 / 失败 / 部分 / 回读失败与 busy 各有词', () => {
    const outcome: RegistryWriteOutcome = { status: 'ok', rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }], changedCount: 1 }
    expect(writeHeadlineOf(testT, outcome)).toBe('已写入（1 笔）')
    expect(writeHeadlineOf(testTEn, outcome)).toBe('Written (1 edits)')
    expect(writeToneOf(outcome)).toBe('ok')
    expect(writeLinesOf(testT, outcome).map((line) => line.text)).toEqual(['已写入 ' + PROJECT_PATH, '写后快照已回读。'])
    const failed: RegistryWriteOutcome = { status: 'failed', rows: [{ ok: false, file: undefined, code: 'invalid-edit', message: 'boom', editIndex: 0 }], changedCount: 0 }
    expect(writeHeadlineOf(testT, failed)).toBe('写入失败')
    expect(writeHeadlineOf(testTEn, failed)).toBe('Write failed')
    expect(writeToneOf(failed)).toBe('err')
    expect(writeLinesOf(testT, failed).map((line) => line.text).join('\n')).toContain('（invalid-edit）：boom')
    const reloadFailed: RegistryWriteOutcome = {
      status: 'partial',
      rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }, { ok: false, file: undefined, code: 'io-error', message: 'disk', editIndex: 1 }],
      changedCount: 1,
      reloadError: 'state failed',
    }
    expect(writeToneOf(reloadFailed)).toBe('err')
    expect(writeLinesOf(testT, reloadFailed).map((line) => line.text).join('\n')).toContain('回读失败：state failed')
    expect(writeLinesOf(testTEn, reloadFailed).map((line) => line.text).join('\n')).toContain('the read-back failed: state failed')
    const busy: RegistryWriteOutcome = { status: 'busy', rows: [], changedCount: 0 }
    expect(writeHeadlineOf(testT, busy)).toBe('写入未发送')
    expect(writeHeadlineOf(testTEn, busy)).toBe('Write not sent')
    expect(writeToneOf(busy)).toBe('warn')
  })
})

describe('模型详情静态输出', () => {
  const snapshot = fixture()

  it('可用开关、声明 / 生效值、引用、fan-in、触达、sysPrompt 与删除入口都在', () => {
    const detail = detailOf(render(snapshot, { kind: 'model', selected: { kind: 'model', name: 'fast' } }, WRITE_EXTRAS))
    expect(detail).toContain('可用开关（available）')
    expect(detail).toContain('data-model-available="fast"')
    expect(switchOf(detail, 'fast')).toContain('role="switch"')
    expect(switchOf(detail, 'fast')).toContain('aria-checked="true"')
    expect(detail).toContain('生效值')
    expect(detail).toContain('声明值')
    expect(detail).toContain('指向本条目的别名（×2）')
    expect(detail).toContain('同线路别名（fan-in）')
    expect(detail).toContain('alt')
    expect(detail).toContain('触达 Agent（×3）')
    expect(detail).toContain('在智能体列表定位 reviewer')
    expect(detail).toContain('经 smart')
    expect(detail).toContain('系统提示词（sysPrompt）')
    expect(detail).toContain('Be terse.')
    expect(detail).toContain('data-model-prompt="fast"')
    expect(detail).toContain('data-jump="prompt"')
    expect(detail).toContain('在系统提示词页定位模型条目 fast')
    expect(detail).toContain('删除条目')
    expect(detail).toContain('删除后由下层接管：user · ~/.dsh')
    expect(detail).toContain('data-model-delete="fast"')
    expect(detail).not.toContain('目标池')
    expect(detail).not.toContain('解析链诊断')

    const en = detailOf(renderEn(snapshot, { kind: 'model', selected: { kind: 'model', name: 'fast' } }, WRITE_EXTRAS))
    expect(en).toContain('Availability switch (available)')
    expect(en).toContain('Effective')
    expect(en).toContain('Declared')
    expect(en).toContain('Aliases pointing at this entry (×2)')
    expect(en).toContain('Aliases on the same route (fan-in)')
    expect(en).toContain('Agents reached (×3)')
    expect(en).toContain('Locate reviewer in the agent list')
    expect(en).toContain('via smart')
    expect(en).toContain('System prompt (sysPrompt)')
    expect(en).toContain('Locate the model entry fast on the system prompts page')
    expect(en).toContain('Delete entry')
    expect(en).toContain('A lower layer takes over after deletion: User · ~/.dsh')
    expect(en).not.toContain('可用开关')
    expect(en).not.toContain('删除条目')
  })

  it('组折叠时展示组员、触发者与状态；整组开关动作由 group.available 推导，未接入写面时禁用并说明', () => {
    const detail = detailOf(render(snapshot, { kind: 'model', selected: { kind: 'model', name: 'gpu-b' } }, WRITE_EXTRAS))
    expect(detail).toContain('组级停用')
    expect(detail).toContain('组成员（×2）')
    expect(detail).toContain('data-model-group="gpu"')
    expect(detail).toContain('data-group-member="gpu-a"')
    expect(detail).toContain('data-group-trigger="gpu-a"')
    expect(detail).toContain('折叠触发')
    expect(detail).toContain('被组折叠')
    expect(detail).toContain('整组停用')
    expect(detail).toContain('data-model-group-toggle="gpu"')
    expect(detail).toContain('data-model-group-action="open"')
    expect(detail).toContain('整组启用')
    expect(detail).toContain('未接入整组写通道')
    expect(tagAround(detail, 'data-model-group-toggle="gpu"')).toContain('disabled')
    expect(detail).toContain('pool-mixed-groups')

    const wired = detailOf(render(snapshot, { kind: 'model', selected: { kind: 'model', name: 'gpu-b' } }, {
      ...WRITE_EXTRAS,
      onToggleGroup: () => {},
    }))
    expect(tagAround(wired, 'data-model-group-toggle="gpu"')).not.toContain('disabled')
    expect(wired).toContain('data-model-group-action="open"')
    expect(wired).not.toContain('未接入整组写通道')

    const en = detailOf(renderEn(snapshot, { kind: 'model', selected: { kind: 'model', name: 'gpu-b' } }, WRITE_EXTRAS))
    expect(en).toContain('Disabled by group')
    expect(en).toContain('Group members (×2)')
    expect(en).toContain('Fold trigger')
    expect(en).toContain('Folded by the group')
    expect(en).toContain('Enable group')
    expect(en).toContain('No group write channel is wired up')
    expect(en).not.toContain('组成员（×')
    expect(en).not.toContain('折叠触发')
  })

  it('层空间同样提供整组开关，不按空间过滤成员或禁用', () => {
    const detail = detailOf(render(snapshot, {
      space: 'user',
      kind: 'model',
      selected: { kind: 'model', name: 'cross-b' },
    }, { ...WRITE_EXTRAS, onToggleGroup: () => {} }))
    expect(detail).toContain('组成员（×2）')
    expect(detail).toContain('data-group-member="cross-a"')
    expect(detail).toContain('本空间不可写')
    expect(detail).toContain('data-model-group-toggle="cross"')
    expect(detail).not.toContain('未接入整组写通道')
    expect(tagAround(detail, 'data-model-group-toggle="cross"')).not.toContain('disabled')
  })

  it('被覆盖的层行开关禁用，并说明去合并视图编辑', () => {
    const detail = detailOf(render(snapshot, { space: 'user', kind: 'model', selected: { kind: 'model', name: 'fast' } }, WRITE_EXTRAS))
    expect(switchOf(detail, 'fast')).toContain('role="switch"')
    expect(switchOf(detail, 'fast')).toContain('disabled')
    expect(detail).toContain('本条声明被 project · .dsh 接管')
    expect(detail).toContain('切到合并视图')
  })

  it('内置合成条目只读：无 path、无删除按钮、开关禁用', () => {
    const detail = detailOf(render(snapshot, { kind: 'model', selected: { kind: 'model', name: 'dsh-default' } }, WRITE_EXTRAS))
    expect(detail).toContain('（合成，无文件）')
    expect(detail).toContain('内置 / 合成条目只读')
    expect(switchOf(detail, 'dsh-default')).toContain('role="switch"')
    expect(switchOf(detail, 'dsh-default')).toContain('aria-checked="false"')
    expect(switchOf(detail, 'dsh-default')).toContain('disabled')
    expect(detail).not.toContain('data-model-delete="dsh-default"')
  })

  it('有引用无下层：换成引用列表，不提供删除按钮', () => {
    const detail = detailOf(render(snapshot, { kind: 'model', selected: { kind: 'model', name: 'orphan' } }, WRITE_EXTRAS))
    expect(detail).toContain('引用列表（别名 ×2）')
    expect(detail).toContain('orphan-alias')
    expect(detail).toContain('legacy')
    expect(detail).toContain('会让别名悬空')
    expect(detail).not.toContain('data-model-delete="orphan"')
  })

  it('删除确认面板显示接管层、引用列表与写入文件', () => {
    const detail = detailOf(render(snapshot, {
      kind: 'model',
      selected: { kind: 'model', name: 'fast' },
      deleteConfirm: true,
    }, WRITE_EXTRAS))
    expect(detail).toContain('确认删除 fast？')
    expect(detail).toContain('data-model-delete-confirm="fast"')
    expect(detail).toContain('引用列表：smart、twin')
    expect(detail).toContain('写入文件：' + PROJECT_PATH)
  })

  it('新增表单：目标层、字段、重名错误与提交禁用', () => {
    const detail = detailOf(render(snapshot, {
      kind: 'model',
      addOpen: true,
      addDraft: { ...EMPTY_ADD_MODEL_DRAFT, name: 'fast' },
    }, WRITE_EXTRAS))
    expect(detail).toContain('新增模型条目')
    expect(detail).toContain('写入 project · .dsh · ' + PROJECT_PATH)
    expect(detail).toContain('已有同名模型条目「fast」')
    expect(detail).toContain('模型条目名')
    expect(detail).toContain('provider')
    expect(detail).toContain('sysPrompt')
    expect(detail).toContain('新条目 available')
    expect(tagAround(detail, 'data-model-add-submit="fast"')).toContain('disabled')

    const valid = detailOf(render(snapshot, {
      kind: 'model',
      addOpen: true,
      addDraft: { name: 'new-model', provider: 'acme', model: 'chat', sysPrompt: '', available: true },
    }, WRITE_EXTRAS))
    expect(tagAround(valid, 'data-model-add-submit="new-model"')).not.toContain('disabled')
  })

  it('没有项目根时新增表单给出禁写说明', () => {
    const global = snapshotOf({ projectRoot: null, layers: [layer('user-dsh')] })
    const detail = detailOf(render(global, {
      kind: 'model',
      addOpen: true,
      addDraft: { ...EMPTY_ADD_MODEL_DRAFT, name: 'x' },
    }, WRITE_EXTRAS))
    expect(detail).toContain('当前没有项目根')
    expect(detail).toContain('写入不可用')
  })

  it('写结果反馈按词表渲染成功 / 失败 / 回读失败', () => {
    const ok = detailOf(render(snapshot, { kind: 'model', selected: { kind: 'model', name: 'fast' } }, {
      write: {
        status: 'done',
        outcome: { status: 'ok', rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }], changedCount: 1 },
      },
    }))
    expect(ok).toContain('已写入（1 笔）')
    expect(ok).toContain('data-model-write="ok"')
    expect(ok).toContain('写后快照已回读。')

    const okEn = detailOf(renderEn(snapshot, { kind: 'model', selected: { kind: 'model', name: 'fast' } }, {
      write: {
        status: 'done',
        outcome: { status: 'ok', rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }], changedCount: 1 },
      },
    }))
    expect(okEn).toContain('Written (1 edits)')
    expect(okEn).toContain('The post-write snapshot was read back.')
    expect(okEn).not.toContain('已写入（1 笔）')

    const failed = detailOf(render(snapshot, { kind: 'model', selected: { kind: 'model', name: 'fast' } }, {
      write: {
        status: 'done',
        outcome: { status: 'failed', rows: [{ ok: false, file: undefined, code: 'read-only', message: 'nope', editIndex: 0 }], changedCount: 0 },
      },
    }))
    expect(failed).toContain('data-model-write="err"')
    expect(failed).toContain('（read-only）：nope')
    expect(failed).toContain('role="alert"')
  })

  it('整组写反馈：成功摘要 + skipped 结构化、unchanged、计划拒绝与写失败诊断', () => {
    const baseExtras = { ...WRITE_EXTRAS, onToggleGroup: () => {} }
    const selected = { kind: 'model' as const, selected: { kind: 'model' as const, name: 'gpu-b' } }
    const skipped = detailOf(render(snapshot, selected, {
      ...baseExtras,
      write: {
        status: 'done-group',
        report: {
          group: 'gpu',
          action: 'close',
          results: [{ ok: true, file: PROJECT_PATH }],
          digests: [],
          skipped: [{ name: 'gpu-a', reason: 'built-in' }],
        },
      },
    }))
    expect(skipped).toContain('已写入（1 笔）')
    expect(skipped).toContain('已跳过 gpu-a：内置条目只读')
    expect(skipped).toContain('data-model-group-write="1"')
    expect(skipped).toContain('data-model-write="ok"')

    const unchanged = detailOf(render(snapshot, selected, {
      ...baseExtras,
      write: {
        status: 'done-group',
        report: { group: 'gpu', action: 'open', results: [], digests: [], skipped: [], unchanged: true },
      },
    }))
    expect(unchanged).toContain('已是目标状态（无写入）')

    const rejected = detailOf(render(snapshot, selected, {
      ...baseExtras,
      write: {
        status: 'error',
        message: '成员只读',
        rejections: [{
          code: 'read-only',
          message: '成员只读',
          editIndex: 0,
          params: {},
          groupKey: 'gpu',
          action: 'open',
        }],
      },
    }))
    expect(rejected).toContain('data-model-write="error"')
    expect(rejected).toContain('写入失败：成员只读')
    expect(rejected).toContain('model-write-lines')
    expect(rejected).toContain('model-write-line-err')

    const failed = detailOf(render(snapshot, selected, {
      ...baseExtras,
      write: {
        status: 'error',
        message: 'write failed',
        report: {
          results: [{ ok: false, file: PROJECT_PATH, code: 'io-error', message: 'disk full' }],
          digests: [],
        },
      },
    }))
    expect(failed).toContain('写入失败（io-error）：disk full')
  })
})
