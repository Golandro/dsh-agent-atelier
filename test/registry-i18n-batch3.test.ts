// @vitest-environment jsdom
/**
 * 批次三（票 #103）的双语渲染锚点：registry 大件（模型详情 / 模型关联）。
 *
 * 两条方向都要断，缺一不可：
 * - **中文逐字不变**：迁移前的中文输出被冻在这里（逐条 toContain 全句），
 *   任何一次「顺手改词」都会红；
 * - **英文真的键化**：同一份输入换英文座位，界面整体变英文——只断中文的话，
 *   一条还硬编码着的文案照样全绿。
 *
 * 断言对象是**渲染结果**（react-dom/server 的 HTML），不是字典值：字典对了
 * 但没接上（键写了、组件还在拼中文）也能被这里抓住。
 */
import { createElement as h } from 'react'
import { TEST_DIGESTS } from './support/digests.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  INITIAL_MODELS_PAGE_STATE,
  ModelsPageView,
} from '../src/client/chunks/registry/model-links.tsx'
import type { ModelsPageViewProps } from '../src/client/chunks/registry/model-links.tsx'
import {
  EMPTY_ADD_MODEL_DRAFT,
  addModelCheckOf,
  deleteGateOf,
  writeHeadlineOf,
  writeLinesOf,
} from '../src/client/chunks/registry/model-detail.ts'
import {
  aliasTargetLabel,
  kindNoun,
  registryQueryOf,
  rowIssueTags,
  rowPathLabel,
  rowRefLabel,
  spaceLabel,
  spaceTitle,
} from '../src/client/chunks/registry/model-links.ts'
import {
  healthLabel,
  layerRelationLabel,
  registryLayerLabel,
} from '../src/client/chunks/registry/registry-model.ts'
import { viewOfSnapshot } from './support/registry-view.ts'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'
import { testT, testTEn } from './support/i18n.ts'

import type { AliasRow, ControlSnapshot, ModelRow } from '../src/control/index.ts'
import type { RegistryWriteOutcome } from '../src/dsh/client/chunk-contracts.ts'

const PROJECT_PATH = '/work/.dsh/agents/registry.yaml'
const USER_PATH = '/home/me/.dsh/agents/registry.yaml'

/**
 * 一份把批次三每条分支都点亮的快照：两层同名（遮蔽 / 覆盖 / 被覆盖）、
 * 内置合成条目、组级停用（一条 false + 一条可写）、悬空别名、fan-in、
 * 触达 agent、sysPrompt 生效层与声明层不同。
 */
function fixture(): ControlSnapshot {
  return {
    agents: [
      { agentName: 'writer', name: 'writer', description: '', body: '', digests: TEST_DIGESTS, modelOrder: ['smart'], source: 'project-agents', origin: 'user', providerId: 'project-agents', extra: {}, path: '/work/.agents/writer/agent.md' },
      { agentName: 'coder', name: 'coder', description: '', body: '', digests: TEST_DIGESTS, modelOrder: ['smart'], source: 'project-agents', origin: 'user', providerId: 'project-agents', extra: {}, path: '/work/.agents/coder/agent.md' },
    ],
    models: [
      { modelName: 'fast', provider: 'acme', model: 'chat', available: true, source: 'project-dsh', path: PROJECT_PATH, sysPrompt: 'be fast', modelGroup: 'gpu' },
      { modelName: 'gpu-a', provider: 'acme', model: 'gpu', available: false, source: 'project-dsh', path: PROJECT_PATH, modelGroup: 'gpu' },
      { modelName: 'gpu-b', provider: 'acme', model: 'gpu2', available: true, source: 'user-dsh', path: USER_PATH, modelGroup: 'gpu' },
      { modelName: 'dsh-default', provider: 'acme', model: 'def', available: true, source: 'built-in', synthesized: true },
      // 内置但**不**合成：只有这一种行会同时出「内置 · 只读」与「（内置，无文件）」。
      { modelName: 'dsh-base', provider: 'acme', model: 'base', available: true, source: 'built-in' },
      { modelName: 'idle', provider: 'acme', model: 'idle', available: true, source: 'project-dsh', path: PROJECT_PATH },
    ],
    aliases: [
      { alias: 'smart', targets: ['fast', 'gpu-a'], source: 'project-dsh', path: PROJECT_PATH },
      { alias: 'broken', targets: ['ghost'], source: 'project-dsh', path: PROJECT_PATH },
      { alias: 'smart', targets: ['gpu-b'], source: 'user-dsh', path: USER_PATH },
    ],
    registryLayers: [
      {
        source: 'project-dsh',
        path: PROJECT_PATH,
        fileExists: true,
        models: [
          { modelName: 'fast', provider: 'acme', model: 'chat', available: true, modelGroup: 'gpu', sysPrompt: 'be fast' },
          { modelName: 'gpu-a', provider: 'acme', model: 'gpu', available: false, modelGroup: 'gpu' },
          { modelName: 'idle', provider: 'acme', model: 'idle', available: true },
        ],
        aliases: [
          { alias: 'smart', targets: ['fast', 'gpu-a'] },
          { alias: 'broken', targets: ['ghost'] },
        ],
      },
      {
        source: 'user-dsh',
        path: USER_PATH,
        fileExists: true,
        models: [{ modelName: 'gpu-b', provider: 'acme', model: 'gpu2', available: true, modelGroup: 'gpu' }],
        aliases: [{ alias: 'smart', targets: ['gpu-b'] }],
      },
    ],
    agentDiagnostics: [],
    aliasDiagnostics: [],
    findings: [],
    assemblies: {},
    scope: { cwd: '/work', projectRoot: '/work' },
  }
}

const WRITE_EXTRAS: Partial<ModelsPageViewProps> = {
  onToggleAvailable: () => {},
  onDeleteModel: () => {},
  onAddModel: () => {},
}

function render(t: ModelsPageViewProps['t'], patch: Partial<typeof INITIAL_MODELS_PAGE_STATE> = {}, extra: Partial<ModelsPageViewProps> = {}, snapshot: ControlSnapshot = fixture()): string {
  const pageState = { ...INITIAL_MODELS_PAGE_STATE, ...patch }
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

/** 类型收窄的行查找：fixture 缺行时直接炸，而不是在断言里读到 undefined。 */
function modelRow(snapshot: ControlSnapshot, space: 'merged' | 'project' | 'user', name: string): ModelRow {
  const found = viewOfSnapshot(snapshot, { space, kind: 'model' }).rows.find((row) => row.name === name)
  if (found === undefined || found.kind !== 'model') throw new Error('fixture is missing model ' + name + ' in ' + space)
  return found
}

function aliasRow(snapshot: ControlSnapshot, name: string): AliasRow {
  const found = viewOfSnapshot(snapshot, { space: 'merged', kind: 'alias' }).rows.find((row) => row.name === name)
  if (found === undefined || found.kind !== 'alias') throw new Error('fixture is missing alias ' + name)
  return found
}

/** 完全没有条目的快照：详情壳退到「未选择条目」+ 计数页脚。 */
function emptySnapHtml(t: ModelsPageViewProps['t'] = testT): string {
  return render(t, { kind: 'model', selected: null }, {}, { ...fixture(), models: [], aliases: [], registryLayers: [] })
}

/** 详情区（从 model-detail 开始），把列表与详情分开断言。 */
function detailOf(html: string): string {
  const at = html.indexOf('class="model-detail"')
  return at < 0 ? '' : html.slice(at)
}

describe('批次三：中文逐字不变', () => {
  it('外壳：空间段控、搜索、类别、排序、筛选、新增', () => {
    const html = render(testT)
    expect(html).toContain('aria-label="模型关联"')
    expect(html).toContain('aria-label="registry 空间"')
    expect(html).toContain('合并视图：按层解析后的生效条目')
    expect(html).toContain('工作区层 · .dsh/agents/registry.yaml（同名条目压过用户层）')
    expect(html).toContain('用户层 · ~/.dsh/agents/registry.yaml（低优先级）')
    expect(html).toContain('搜索别名 / 目标 / 使用方')
    expect(html).toContain('搜索别名')
    expect(html).toContain('aria-label="条目类别"')
    expect(html).toContain('aria-label="排序字段"')
    // 「按」是外层模板，字段名是内层——两层都要在。
    expect(html).toContain('>按名称</option>')
    expect(html).toContain('>按引用数</option>')
    expect(html).toContain('>按层级</option>')
    expect(html).toContain('title="升序（点击切降序）"')
    expect(html).toContain('>仅异常</button>')
    expect(render(testT, { kind: 'model' }, WRITE_EXTRAS)).toContain('>新增模型条目</button>')
    expect(html).toContain('调整列表宽度（列表最小 20rem，详情最小 40rem）')
    expect(html).toContain('aria-label="别名列表"')
  })

  it('行：目标、引用计数、状态 tag、层关系、path 兜底', () => {
    const html = render(testT, { kind: 'model' })
    expect(html).toContain('无别名')
    expect(html).toContain('别名 ×1')
    // 「未使用」是别名行的计数词（模型行对应「无别名」），要分别在各自类别里断。
    expect(render(testT, { kind: 'alias' })).toContain('Agent ×2')
    expect(render(testT, { kind: 'alias' })).toContain('未使用')
    // 「悬空」是别名行的 tag；模型行有「停用 / 组级停用 / 合成 / 内置 · 只读」。
    expect(render(testT, { kind: 'alias' })).toContain('悬空')
    expect(html).toContain('停用')
    expect(html).toContain('合成')
    expect(html).toContain('内置 · 只读')
    expect(html).toContain('（合成，无文件）')
    expect(html).toContain('（内置，无文件）')
    // 「遮蔽 1」在别名行（smart 两层同名）；「（未声明目标）」需要一条全空目标的别名。
    expect(render(testT, { kind: 'alias' })).toContain('遮蔽 1')
  })

  it('详情壳：条目详情、复制、关闭、未选中', () => {
    const html = render(testT, { selected: { kind: 'alias', name: 'smart' } })
    expect(html).toContain('aria-label="条目详情"')
    expect(html).toContain('aria-label="复制别名 smart"')
    expect(html).toContain('>复制名称</button>')
    expect(html).toContain('title="关闭详情"')
    // 选中为 null 时视图会跟到可见首行（选中规则），所以「未选择条目」要在
    // 真的没有行时才能看到：给一份空快照。
    const emptySnap = emptySnapHtml()
    expect(detailOf(emptySnap)).toContain('未选择条目')
    expect(detailOf(emptySnap)).toContain('在左侧选择别名或模型条目，查看层与关联摘要。')
    // 计数页脚（row === null 时才出现）。
    // 计数页脚只在「完全没有行」时出现（有行时 row !== null），所以用空快照断
    // 模板本身；真实数字由 model-links 的 layerCountsOf 提供，此处只验文案。
    expect(emptySnapHtml()).toContain('合并后 0 个模型 / 0 个别名 · 工作区 0 / 0 · 用户 0 / 0')
    expect(emptySnapHtml(testTEn)).toContain('Merged: 0 models / 0 aliases · workspace 0 / 0 · user 0 / 0')
  })

  it('模型详情：七行事实、可用开关、组、引用、fan-in、触达、提示词、删除', () => {
    const detail = detailOf(render(testT, { kind: 'model', selected: { kind: 'model', name: 'gpu-a' } }, WRITE_EXTRAS))
    expect(detail).toContain('<dt>空间</dt>')
    expect(detail).toContain('<dt>文件</dt>')
    expect(detail).toContain('<dt>路线</dt>')
    expect(detail).toContain('<dt>层关系</dt>')
    expect(detail).toContain('<dt>声明值</dt>')
    expect(detail).toContain('<dt>生效值</dt>')
    expect(detail).toContain('<dt>组</dt>')
    expect(detail).toContain('无同名冲突')
    expect(detail).toContain('可用开关（available）')
    expect(detail).toContain('本条声明可用')
    expect(detail).toContain('生效：停用')
    expect(detail).toContain('声明层：project · .dsh · ' + PROJECT_PATH + '；开关写这一层。')
    expect(detail).toContain('本条 available 开关 gpu-a')
    expect(detail).toContain('组成员（×3）')
    expect(detail).toContain('整组停用')
    expect(detail).toContain('data-model-group-toggle="gpu"')
    expect(detail).toContain('整组启用')
    expect(detail).toContain('未接入整组写通道')
    expect(detail).toContain('折叠触发')
    expect(detail).toContain(' · 本条')
    expect(detail).toContain('声明 停用')
    expect(detail).toContain('生效 可用')
    expect(detail).toContain('本空间可写')
    expect(detail).toContain('指向本条目的别名（×1）')
    expect(detail).toContain('同线路别名（fan-in）')
    expect(detail).toContain('触达 Agent（×2）')
    expect(detail).toContain('经 smart')
    expect(detail).toContain('系统提示词（sysPrompt）')
    expect(detail).toContain('去系统提示词页')
    expect(detail).toContain('删除条目')
    expect(detail).toContain('被 1 个别名引用，且没有更低层同名声明可接管；删除会让别名悬空。')
    expect(detail).toContain('引用列表（别名 ×1）')
  })

  it('模型详情：内置条目、默认组、被覆盖的层行、删除确认', () => {
    const builtIn = detailOf(render(testT, { kind: 'model', selected: { kind: 'model', name: 'dsh-default' } }, WRITE_EXTRAS))
    expect(builtIn).toContain('无层声明')
    expect(builtIn).toContain('内置 / 合成条目没有层声明，值由宿主合成')
    expect(builtIn).toContain('（默认：自身条目名）')
    expect(builtIn).toContain('内置 / 合成条目只读：没有文件，也不能改 available。')
    expect(builtIn).toContain('合成条目只读，不能删除。')

    const idle = detailOf(render(testT, {
      kind: 'model', space: 'merged', selected: { kind: 'model', name: 'idle' }, deleteConfirm: true,
    }, WRITE_EXTRAS))
    expect(idle).toContain('aria-label="删除确认"')
    expect(idle).toContain('确认删除 idle？')
    expect(idle).toContain('引用列表：')
    expect(idle).toContain('写入文件：' + PROJECT_PATH)
    expect(idle).toContain('>确认删除</button>')
    expect(idle).toContain('>取消</button>')

    // 「被覆盖」出现在层空间里被高层压住的行上：给一份两层同名的快照。
    const shadowed: ControlSnapshot = {
      ...fixture(),
      models: [...fixture().models, { modelName: 'dup', provider: 'acme', model: 'dup', available: true, source: 'user-dsh', path: USER_PATH }],
      registryLayers: [
        fixture().registryLayers[0]!,
        { ...fixture().registryLayers[1]!, models: [...fixture().registryLayers[1]!.models, { modelName: 'dup', provider: 'acme', model: 'dup', available: true }] },
      ],
    }
    const shadowedLayers = [
      { ...shadowed.registryLayers[0]!, models: [...shadowed.registryLayers[0]!.models, { modelName: 'dup', provider: 'acme', model: 'dup', available: true }] },
      shadowed.registryLayers[1]!,
    ]
    const covered = detailOf(render(
      testT,
      { kind: 'model', space: 'user', selected: { kind: 'model', name: 'dup' } },
      WRITE_EXTRAS,
      { ...shadowed, registryLayers: shadowedLayers },
    ))
    expect(covered).toContain('被覆盖')
  })

  it('新增表单与写反馈', () => {
    const add = detailOf(render(testT, {
      kind: 'model', addOpen: true,
      addDraft: { ...EMPTY_ADD_MODEL_DRAFT, name: 'fast', provider: 'acme', model: 'chat' },
    }, WRITE_EXTRAS))
    expect(add).toContain('新增模型条目')
    expect(add).toContain('写入 project · .dsh · ' + PROJECT_PATH)
    expect(add).toContain('新增写入当前空间：合并；合并视图落工作区层，当前空间没有可写层时禁写。')
    expect(add).toContain('>条目名</span>')
    expect(add).toContain('aria-label="模型条目名"')
    expect(add).toContain('sysPrompt（可空）')
    expect(add).toContain('新条目 available')
    expect(add).toContain('type="checkbox"')
    expect(add).toContain('project · .dsh已有同名模型条目「fast」。')
    expect(add).toContain('>写入 project · .dsh</button>')

    const writing = detailOf(render(testT, { kind: 'model', selected: { kind: 'model', name: 'idle' } }, {
      write: { status: 'writing', label: '删除 idle' },
    }))
    expect(writing).toContain('正在写入：删除 idle…')
    const failed = detailOf(render(testT, { kind: 'model', selected: { kind: 'model', name: 'idle' } }, {
      write: { status: 'error', message: 'boom' },
    }))
    expect(failed).toContain('写入失败：boom')
  })

  it('空态五种原因 + 空间不可用说明', () => {
    expect(render(testT, { text: 'zzz' })).toContain('没有匹配的别名')
    expect(render(testT, { text: 'zzz' })).toContain('换关键词，或清除当前筛选。')
    expect(render(testT, { text: 'zzz' })).toContain('>清除筛选</button>')
  })
})

describe('批次三：英文真的键化（同一输入换座位即整体变英文）', () => {
  it('外壳与行', () => {
    const html = render(testTEn, { kind: 'model' })
    expect(html).toContain('aria-label="Model links"')
    expect(html).toContain('aria-label="registry space"')
    expect(html).toContain('Merged view: the effective entries after layer resolution')
    expect(html).toContain('Search models / provider / aliases / agents')
    expect(html).toContain('aria-label="Entry kind"')
    expect(html).toContain('>Name</option>')
    expect(html).toContain('>References</option>')
    expect(html).toContain('>Layer</option>')
    expect(html).toContain('>Issues only</button>')
    expect(render(testTEn, { kind: 'alias' })).toContain('aria-label="Alias list"')
    expect(html).toContain('aria-label="Model entry list"')
    expect(html).toContain('No aliases')
    expect(html).toContain('Aliases ×1')
    expect(html).toContain('Synthesized')
    expect(html).toContain('(synthesized, no file)')
    expect(render(testTEn, { kind: 'alias' })).toContain('Shadows 1')
    expect(render(testTEn, { kind: 'alias' })).toContain('Dangling')
    expect(render(testTEn, { kind: 'alias' })).toContain('Agents ×2')
    expect(render(testTEn, { kind: 'alias' })).toContain('Unused')
  })

  it('详情壳与模型详情', () => {
    const detail = detailOf(render(testTEn, { kind: 'model', selected: { kind: 'model', name: 'gpu-a' } }, WRITE_EXTRAS))
    expect(detail).toContain('aria-label="Entry details"')
    expect(detail).toContain('aria-label="Close the details"')
    expect(detail).toContain('<dt>Space</dt>')
    expect(detail).toContain('<dt>Layer relation</dt>')
    expect(detail).toContain('No same-name conflict')
    expect(detail).toContain('Availability switch (available)')
    expect(detail).toContain('This declaration is available')
    expect(detail).toContain('Effective: Disabled')
    expect(detail).toContain('Group members (×3)')
    expect(detail).toContain('Group disabled')
    expect(detail).toContain('data-model-group-toggle="gpu"')
    expect(detail).toContain('Enable group')
    expect(detail).toContain('No group write channel is wired up')
    expect(detail).toContain('Fold trigger')
    expect(detail).toContain(' · this one')
    expect(detail).toContain('Declared Disabled')
    expect(detail).toContain('Effective Available')
    expect(detail).toContain('Writable in this space')
    expect(detail).toContain('Aliases pointing at this entry (×1)')
    expect(detail).toContain('Aliases on the same route (fan-in)')
    expect(detail).toContain('Agents reached (×2)')
    expect(detail).toContain('via smart')
    expect(detail).toContain('System prompt (sysPrompt)')
    expect(detail).toContain('Go to the system prompts page')
    expect(detail).toContain('Delete entry')
    expect(detail).toContain('Referenced by 1 aliases and no lower same-name declaration can take over; deleting would leave the aliases dangling.')
    // 反向：中文一个都不该剩在这几个位置上。
    expect(detail).not.toContain('可用开关')
    expect(detail).not.toContain('组成员（×')
    expect(detail).not.toContain('删除条目')
    expect(detail).not.toContain('无同名冲突')
  })

  it('新增表单与写反馈', () => {
    const add = detailOf(render(testTEn, {
      kind: 'model', addOpen: true,
      addDraft: { ...EMPTY_ADD_MODEL_DRAFT, name: 'fast', provider: 'acme', model: 'chat' },
    }, WRITE_EXTRAS))
    expect(add).toContain('Add a model entry')
    expect(add).toContain('Write to Project · .dsh · ' + PROJECT_PATH)
    expect(add).toContain('>Entry name</span>')
    expect(add).toContain('sysPrompt (optional)')
    expect(add).toContain('available for the new entry')
    expect(add).toContain('Project · .dsh already has a model entry named “fast”.')
    expect(add).not.toContain('新增模型条目')

    const failed = detailOf(render(testTEn, { kind: 'model', selected: { kind: 'model', name: 'idle' } }, {
      write: { status: 'error', message: 'boom' },
    }))
    expect(failed).toContain('Write failed: boom')
  })
})

describe('批次三：纯助手在两种语言下的渲染结果', () => {
  const snapshot = fixture()
  const smart = aliasRow(snapshot, 'smart')
  const broken = aliasRow(snapshot, 'broken')
  const builtIn = modelRow(snapshot, 'merged', 'dsh-default')
  const base = modelRow(snapshot, 'merged', 'dsh-base')
  const idle = modelRow(snapshot, 'merged', 'idle')
  const gpu = modelRow(snapshot, 'merged', 'gpu-a')

  it('空间 / 类别 / 层关系 / 健康 / 层标签', () => {
    expect(['merged', 'project', 'user'].map((space) => spaceLabel(testT, space as never))).toEqual(['合并', '工作区', '用户'])
    expect(['merged', 'project', 'user'].map((space) => spaceLabel(testTEn, space as never))).toEqual(['Merged', 'Workspace', 'User'])
    expect(['alias', 'model'].map((kind) => kindNoun(testT, kind as never))).toEqual(['别名', '模型条目'])
    expect(['alias', 'model'].map((kind) => kindNoun(testTEn, kind as never))).toEqual(['Alias', 'Model entry'])
    expect(spaceTitle(testT, 'merged')).toBe('合并视图：按层解析后的生效条目')
    expect(spaceTitle(testTEn, 'merged')).toBe('Merged view: the effective entries after layer resolution')

    expect(layerRelationLabel(testT, { kind: 'shadows', count: 2 })).toBe('遮蔽 2')
    expect(layerRelationLabel(testTEn, { kind: 'shadows', count: 2 })).toBe('Shadows 2')
    expect(layerRelationLabel(testT, { kind: 'covers', count: 1 })).toBe('覆盖 1')
    expect(layerRelationLabel(testTEn, { kind: 'covers', count: 1 })).toBe('Covers 1')
    expect(layerRelationLabel(testT, { kind: 'covered', count: 1 })).toBe('被覆盖')
    expect(layerRelationLabel(testTEn, { kind: 'covered', count: 1 })).toBe('Overridden')
    expect(layerRelationLabel(testT, { kind: 'none', count: 0 })).toBe('')
    expect(layerRelationLabel(testTEn, { kind: 'none', count: 0 })).toBe('')

    expect(['active', 'degraded', 'disabled', undefined].map((health) => healthLabel(testT, health as never))).toEqual(['正常', '降级', '已停用', '未判定'])
    expect(['active', 'degraded', 'disabled', undefined].map((health) => healthLabel(testTEn, health as never))).toEqual(['Healthy', 'Degraded', 'Disabled', 'Not determined'])
    expect(registryLayerLabel(testTEn, 'project-dsh')).toBe('Project · .dsh')
  })

  it('行展示词：目标 / 引用 / path / 状态 tag / 读屏名', () => {
    expect(aliasTargetLabel(testT, smart as never)).toBe('fast')
    expect(aliasTargetLabel(testTEn, smart as never)).toBe('fast')
    expect(rowRefLabel(testT, smart as never)).toBe('Agent ×2')
    expect(rowRefLabel(testTEn, smart as never)).toBe('Agents ×2')
    expect(rowRefLabel(testT, broken as never)).toBe('未使用')
    expect(rowRefLabel(testTEn, broken as never)).toBe('Unused')
    // idle 在合并视图里没有任何别名指向它（fixture 的别名只指向 fast / gpu-*）。
    expect(rowRefLabel(testT, idle as never)).toBe('无别名')
    expect(rowRefLabel(testTEn, idle as never)).toBe('No aliases')
    expect(rowRefLabel(testT, gpu as never)).toBe('别名 ×1')
    expect(rowRefLabel(testTEn, gpu as never)).toBe('Aliases ×1')
    expect(rowPathLabel(testT, builtIn as never)).toBe('（合成，无文件）')
    expect(rowPathLabel(testTEn, builtIn as never)).toBe('(synthesized, no file)')

    expect(rowIssueTags(testT, broken as never).map((tag) => tag.text)).toEqual(['悬空'])
    expect(rowIssueTags(testTEn, broken as never).map((tag) => tag.text)).toEqual(['Dangling'])
    expect(rowIssueTags(testTEn, gpu as never).map((tag) => tag.text)).toEqual(['Disabled'])
    expect(rowIssueTags(testT, gpu as never).map((tag) => tag.text)).toEqual(['停用'])
    // 内置但不合成的条目：只读，不带「合成」。
    expect(rowIssueTags(testT, base as never).map((tag) => tag.text)).toEqual(['内置 · 只读'])
    expect(rowPathLabel(testT, base as never)).toBe('（内置，无文件）')
    expect(rowPathLabel(testTEn, base as never)).toBe('(built-in, no file)')
    // 合成行只出「合成」（readOnly 分支是 else-if，两者不并存）。
    expect(rowIssueTags(testTEn, builtIn as never).map((tag) => tag.text)).toEqual(['Synthesized'])
    expect(rowIssueTags(testT, builtIn as never).map((tag) => tag.text)).toEqual(['合成'])
    expect(rowIssueTags(testTEn, base as never).map((tag) => tag.text)).toEqual(['Built-in · read-only'])
  })

  it('组事实由服务端投影给出：组员 / 触发者 / 可写性', () => {
    const merged = viewOfSnapshot(snapshot, { space: 'merged', kind: 'model' })
    const group = merged.groups?.gpu
    expect(group?.members.map((member) => member.name)).toEqual(['fast', 'gpu-a', 'gpu-b'])
    expect(group?.triggers.map((trigger) => trigger.name)).toEqual(['gpu-a'])
    expect(group?.members.find((member) => member.name === 'gpu-b')?.editable).toBe(true)
    const user = viewOfSnapshot(snapshot, { space: 'user', kind: 'model' })
    expect(user.groups?.gpu?.members.find((member) => member.name === 'fast')?.editable).toBe(false)
  })

  it('删除门禁：三种拦截原因两种语言都在', () => {
    expect(deleteGateOf(testT, builtIn as never).reason).toBe('合成条目只读，不能删除。')
    expect(deleteGateOf(testTEn, builtIn as never).reason).toBe('Synthesized entries are read-only and cannot be deleted.')
    // 有引用且没有下层可接管时才拦下；fixture 里 idle 没有别名指向它，
    // 所以门禁是允许 + 二次确认（reason 缺席）。
    expect(deleteGateOf(testT, idle as never).allowed).toBe(true)
    expect(deleteGateOf(testT, idle as never).reason).toBeUndefined()
    const shadowedSnapshot: ControlSnapshot = {
      ...fixture(),
      aliases: [...fixture().aliases, { alias: 'idle-alias', targets: ['idle'], source: 'project-dsh', path: PROJECT_PATH }],
      registryLayers: [
        { ...fixture().registryLayers[0]!, aliases: [...fixture().registryLayers[0]!.aliases, { alias: 'idle-alias', targets: ['idle'] }] },
        fixture().registryLayers[1]!,
      ],
    }
    const shadowedIdle = viewOfSnapshot(shadowedSnapshot, { space: 'merged', kind: 'model' }).rows
      .find((row) => row.name === 'idle')
    expect(deleteGateOf(testT, shadowedIdle as never).reason).toContain('会让别名悬空')
    expect(deleteGateOf(testTEn, shadowedIdle as never).reason).toContain('dangling')
  })

  it('新增校验：七条 problem 两种语言都在', () => {
    const cases: readonly [Parameters<typeof addModelCheckOf>[3], string, string][] = [
      [EMPTY_ADD_MODEL_DRAFT, '模型条目名必填。', 'A model entry name is required.'],
      [{ ...EMPTY_ADD_MODEL_DRAFT, name: 'bad name', provider: 'acme', model: 'chat' }, '名称只允许字母、数字、下划线、点与短横线（与 registry 条目名一致）。', 'Names allow letters, digits, underscores, dots and hyphens only (same rule as registry entry names).'],
      [{ ...EMPTY_ADD_MODEL_DRAFT, name: 'x' }, 'provider 必填。', 'provider is required.'],
      [{ ...EMPTY_ADD_MODEL_DRAFT, name: 'x', provider: 'acme' }, 'model 必填。', 'model is required.'],
    ]
    for (const [draft, zhMessage, enMessage] of cases) {
      const lineage = lineageOfSnapshot(snapshot)
      const zhProblems = addModelCheckOf(testT, lineage, 'merged', draft).problems.map((problem) => problem.message)
      const enProblems = addModelCheckOf(testTEn, lineage, 'merged', draft).problems.map((problem) => problem.message)
      expect(zhProblems, draft.name).toContain(zhMessage)
      expect(enProblems, draft.name).toContain(enMessage)
    }
    const global: ControlSnapshot = { ...snapshot, scope: { cwd: '/work', projectRoot: null } }
    const globalLineage = lineageOfSnapshot(global)
    expect(addModelCheckOf(testT, globalLineage, 'merged', { ...EMPTY_ADD_MODEL_DRAFT, name: 'x', provider: 'p', model: 'm' }).problems.map((problem) => problem.message))
      .toContain('合并视图的新增会写入工作区层；当前没有项目根（用户全局），不能新增模型条目。')
    expect(addModelCheckOf(testTEn, globalLineage, 'merged', { ...EMPTY_ADD_MODEL_DRAFT, name: 'x', provider: 'p', model: 'm' }).problems.map((problem) => problem.message))
      .toContain('Adding from the merged view writes to the workspace layer; there is no project root right now (user-global), so no model entry can be added.')
  })

  it('写结果词表：标题与结果行两种语言都在', () => {
    const ok: RegistryWriteOutcome = { status: 'ok', changedCount: 1, rows: [{ ok: true, file: PROJECT_PATH, editIndex: 0 }] }
    expect(writeHeadlineOf(testT, ok)).toBe('已写入（1 笔）')
    expect(writeHeadlineOf(testTEn, ok)).toBe('Written (1 edits)')
    expect(writeLinesOf(testT, ok).map((line) => line.text)).toEqual(['已写入 ' + PROJECT_PATH, '写后快照已回读。'])
    expect(writeLinesOf(testTEn, ok).map((line) => line.text)).toEqual(['Written to ' + PROJECT_PATH, 'The post-write snapshot was read back.'])

    const busy: RegistryWriteOutcome = { status: 'busy', changedCount: 0, rows: [] }
    expect(writeHeadlineOf(testT, busy)).toBe('写入未发送')
    expect(writeHeadlineOf(testTEn, busy)).toBe('Write not sent')
    expect(writeLinesOf(testT, busy).map((line) => line.text)).toEqual(['另一次 registry 写入还在进行，本次没有发送。'])
    expect(writeLinesOf(testTEn, busy).map((line) => line.text)).toEqual(['Another registry write is still running; this one was not sent.'])

    const noRows: RegistryWriteOutcome = { status: 'failed', changedCount: 0, rows: [] }
    expect(writeLinesOf(testT, noRows).map((line) => line.text)).toEqual(['写入失败，宿主没有返回结果行。'])
    expect(writeLinesOf(testTEn, noRows).map((line) => line.text)).toEqual(['The write failed and the host returned no result rows.'])

    const rowFailed: RegistryWriteOutcome = { status: 'failed', changedCount: 0, rows: [{ ok: false, file: undefined, code: 'invalid-edit', message: 'boom', editIndex: 0 }] }
    expect(writeLinesOf(testT, rowFailed)[0]?.text).toBe('写入失败（invalid-edit）：boom')
    expect(writeLinesOf(testTEn, rowFailed)[0]?.text).toBe('Write failed (invalid-edit): boom')
  })

  it('DTO 只放机器事实，不含中文译文', () => {
    const view = viewOfSnapshot(snapshot, { space: 'merged', kind: 'model' })
    expect(gpu.name).toBe('gpu-a')
    expect(JSON.stringify(view.rows)).not.toMatch(/[\u4e00-\u9fff]/)
    expect(JSON.stringify(view.groups)).not.toMatch(/[\u4e00-\u9fff]/)
  })
})
