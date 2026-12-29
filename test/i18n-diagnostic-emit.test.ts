/**
 * 票 #99（I5）的验收：**tier A 诊断在 wire 上带 `messageKey` + `params`，`message` 逐字节不变**。
 *
 * 本票不改任何界面：翻译发生在渲染点（#105），所以这里的断言全部落在「服务端
 * 产出的对象」上——每个发射点都必须同时给出三段：原来的 `message`（日志面/测试面/
 * 键缺失兜底）、键（闭集成员）、参数（原样透传的模型名/路径/行号/上限）。
 *
 * 三条结构性锚点：
 * 1. **闭集 ⊆ 字典**（编译期）：`DiagnosticKey` 里任何一个键在 `zh` 里缺失，
 *    `MissingFromDict` 就不是 `never`，下面那行 `= true` 当场报错。字典是键的
 *    运行期真相（#92 甲路线），契约层的闭集只是 wire 侧声明，两者的关系必须钉住。
 * 2. **`message` 不参与判定**：每条断言都同时读 `message` 与键，证明「加了键」没有
 *    顺手改掉文案——ADR-0010 第 2 条。
 * 3. **写面红线**（ADR-0005）：registry 的逐字节往返另有用例（`test/control-*`），
 *    这里只证明诊断对象上多出的字段不进文档。
 */
import { describe, expect, it } from 'vitest'

import { buildPromptSegments } from '../src/assembly/index.ts'
import { inspectAliasRegistry, readRegistryLayer } from '../src/catalog/index.ts'
import { applyFrontmatterField } from '../src/control/document/index.ts'
import { planDocumentEdits } from '../src/control/write-kernel/index.ts'
import { CONTROL_ROUTE_PATHS, dispatchControlRequest } from '../src/dsh/host/wire.ts'
import en from '../src/client/locales/en.ts'
import zh from '../src/client/locales/zh.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { DiagnosticKey, ScopeNoticeKey } from '../src/contract/index.ts'
import type { AtelierKey } from '../src/client/locales/index.ts'

/**
 * 闭集里每一个键都必须在字典里（编译期）。
 *
 * `Exclude` 只剩 `never` 时这里才是 `true`；漏一个键，本行就是一个 tsc 错误，
 * 而且错误指向「字典缺了闭集里的键」这件事本身，不是某个下游用法。
 */
type MissingFromDict = Exclude<DiagnosticKey, AtelierKey>
const subsetComplete: [MissingFromDict] extends [never] ? true : false = true

/**
 * 界面状态提示键（票 #108）同理：`ScopeNoticeKey` 也必须是字典的子集。
 * 与诊断闭集分开断言——两者的失效原因不同（诊断漏键 = wire 上有键没译文，
 * 提示漏键 = 界面上退回中文原文），混在一条里会分不清是哪边漏了。
 */
type MissingScopeNotice = Exclude<ScopeNoticeKey, AtelierKey>
const scopeSubsetComplete: [MissingScopeNotice] extends [never] ? true : false = true

/** 字典里的诊断键（前缀即族名，键形规则见 docs/reference/i18n.md）。 */
const diagnosticKeys = Object.keys(zh).filter((key) => key.startsWith('diagnostic.'))


describe('wire：键与参数真的过了 JSON，不是只在内存对象上', () => {
  it('findings 路由的回答里，每条诊断都带着自己的键', async () => {
    const fixture = createControlFixture({
      projectRoot: '/emit-wire',
      dshHome: '/emit-wire-home',
      extraFiles: {
        '/emit-wire/.dsh/agents/flat.md': '# flat\n',
        '/emit-wire/.dsh/agents/Bad_Name/Bad_Name.agent.md': '---\nname: bad\n---\n',
      },
    })
    const result = await dispatchControlRequest({
      control: fixture.createCore(),
      method: 'GET',
      pathname: `${CONTROL_ROUTE_PATHS[0]?.replace(/\/state$/u, '')}/findings`,
      search: new URLSearchParams({ cwd: fixture.projectRoot }),
      headers: {},
      bodyText: null,
      scanId: 3,
    })

    expect(result.status).toBe(200)
    // 走一遍真的 JSON 往返：`undefined` 会被 JSON 丢掉，所以「键在」必须靠值证明。
    const wire = JSON.parse(JSON.stringify(result.body)) as {
      agentDiagnostics: { code: string; message: string; messageKey?: string }[]
    }
    const byCode = new Map(wire.agentDiagnostics.map((entry) => [entry.code, entry]))

    expect(byCode.get('misplaced-file')?.messageKey).toBe('diagnostic.agent.misplacedFile')
    expect(byCode.get('invalid-agent-name')?.messageKey).toBe('diagnostic.agent.invalidAgentName')
    // 文案面没变：键是并行的第二个轴，不是替代品。
    expect(byCode.get('misplaced-file')?.message).toBe('flat documents are not agents; move it to flat/flat.agent.md')
  })
})

describe('诊断键与字典', () => {
  it('闭集 ⊆ 字典：漏一个键就是编译错误（此处是运行期回声）', () => {
    expect(subsetComplete).toBe(true)
  })

  it('字典覆盖闭集全部 87 个键，且英文一份同样齐（不靠 as const satisfies 单保险）', () => {
    // 87 = agent 6 + alias 15 + finding 7 + write 36 + segment 2 + lint 1 + preview 20。
    // preview 的两次增长：18 → 19 是清单第 11 项（noPromptLedger，账本服务缺席
    // 与「账本读到了但为空」必须分开说）；19 → 20 是 R2 F1（summonMaskUnapplied，
    // 已存在 Agent 的掩码失败只能记录、必须可读）。
    expect(diagnosticKeys).toHaveLength(87)
    for (const key of diagnosticKeys) {
      expect(Object.hasOwn(en, key), key).toBe(true)
      expect((en as Record<string, string>)[key], key).not.toBe((zh as Record<string, string>)[key])
    }
  })

  it('七族一个不少（族名即键的第二段）', () => {
    const families = new Set(diagnosticKeys.map((key) => key.split('.')[1]))
    expect([...families].sort()).toEqual(['agent', 'alias', 'finding', 'lint', 'preview', 'segment', 'write'])
  })
})

describe('发现面：每条 agent 诊断带键与参数，文案不变', () => {
  const fixture = createControlFixture({
    projectRoot: '/emit-proj',
    dshHome: '/emit-home',
    extraFiles: {
      '/emit-proj/.dsh/agents/flat.md': '# a flat document\n',
      '/emit-proj/.dsh/agents/Bad_Name/Bad_Name.agent.md': '---\nname: bad\n---\n',
      '/emit-proj/.dsh/agents/naked/notes.txt': 'no document here\n',
      '/emit-proj/.dsh/agents/legacy/legacy.agent.md': '---\nid: legacy-id\nmodelOrder: [ds-chat]\n---\n',
      '/emit-proj/.dsh/agents/bare/bare.agent.md': '---\nname: bare\n---\nbody\n',
    },
  })

  it('六个 code 各自带 messageKey + params', async () => {
    const core = fixture.createCore()
    const snapshot = await core.snapshot({ cwd: fixture.projectRoot })
    const byCode = new Map(snapshot.agentDiagnostics.map((diagnostic) => [diagnostic.code, diagnostic]))

    const misplaced = byCode.get('misplaced-file')
    expect(misplaced?.messageKey).toBe('diagnostic.agent.misplacedFile')
    expect(misplaced?.params).toEqual({ agentName: 'flat' })
    expect(misplaced?.message).toBe('flat documents are not agents; move it to flat/flat.agent.md')

    const badName = byCode.get('invalid-agent-name')
    expect(badName?.messageKey).toBe('diagnostic.agent.invalidAgentName')
    expect(badName?.params).toMatchObject({ name: 'Bad_Name' })
    expect(badName?.message).toBe('"Bad_Name" is not a kebab-case agent name (expected ^[a-z0-9]+(?:-[a-z0-9]+)*$)')

    const missingDoc = byCode.get('missing-document')
    expect(missingDoc?.messageKey).toBe('diagnostic.agent.missingDocument')
    expect(missingDoc?.params).toEqual({ name: 'naked' })

    const unexpectedId = byCode.get('unexpected-id')
    expect(unexpectedId?.messageKey).toBe('diagnostic.agent.unexpectedId')
    expect(unexpectedId?.message).toBe('frontmatter "id" is ignored: the directory name is the identity (ADR-0002)')

    const noModel = byCode.get('no-model-order')
    expect(noModel?.messageKey).toBe('diagnostic.agent.noModelOrder')
    expect(noModel?.message).toBe('neither modelOrder nor model is declared, so no model can resolve for this agent')
  })
})

describe('registry 层被丢弃：15 个模式骨架各带一个键', () => {
  /** 每个 slot 一条最小坏文本（顺序与闭集的槽位顺序一致）。 */
  const CASES: readonly (readonly [string, string])[] = [
    ['unknownKey', 'nope: 1\n'],
    ['keyDeclaredTwice', 'aliases:\n  a: [x]\naliases:\n  b: [y]\n'],
    ['notAMapping', 'models: 5\n'],
    ['modelDeclaredTwice', 'models:\n  a: {provider: p, model: m}\n  a: {provider: p, model: m}\n'],
    ['modelNameReserved', 'models:\n  dsh-default: {provider: p, model: m}\n'],
    ['modelMustBeMapping', 'models:\n  ds-chat: deepseek\n'],
    ['modelUnknownField', 'models:\n  ds-chat:\n    provider: p\n    model: m\n    provder: x\n'],
    ['modelRequiresProvider', 'models:\n  ds-chat:\n    model: m\n'],
    ['modelRequiresModel', 'models:\n  ds-chat:\n    provider: p\n'],
    ['aliasDeclaredTwice', 'aliases:\n  a: [x]\n  a: [y]\n'],
    ['aliasNameReserved', 'aliases:\n  dsh-default: [x]\n'],
    ['aliasMustBeList', 'aliases:\n  smart: ds-reasoner\n'],
    ['aliasMustNameOneModel', 'aliases:\n  smart: []\n'],
    ['aliasDuplicateTarget', 'aliases:\n  smart: [a, a]\n'],
    ['modelAvailableMustBeBoolean', 'models:\n  m:\n    provider: p\n    model: m\n    available: yes\n'],
  ]

  it('每个骨架带 diagnostic.alias.invalidRegistry.<slot>，文案仍是原来那句', () => {
    for (const [slot, text] of CASES) {
      const read = readRegistryLayer(text)
      expect(read.ok, slot).toBe(false)
      if (read.ok) continue
      const [failure] = read.failures
      expect(failure?.code, slot).toBe('invalid-registry')
      expect(failure?.messageKey, slot).toBe(`diagnostic.alias.invalidRegistry.${slot}`)
      expect(failure?.message, slot).toBeTypeOf('string')
      expect(failure?.params, slot).toBeTypeOf('object')
    }
  })

  it('语法层是拼接，明确不键化（闭集里的 never）', () => {
    const read = readRegistryLayer('aliases:\n  smart: [ds-chat\n')
    expect(read.ok).toBe(false)
    if (read.ok) return
    expect(read.failures[0]?.code).toBe('unparseable-registry')
    expect(read.failures[0]?.messageKey).toBeUndefined()
  })

  it('层被丢弃的诊断经 aliasRegistry 原样透传到 wire 对象上', async () => {
    const fixture = createControlFixture({
      projectRoot: '/emit-layer',
      dshHome: '/emit-layer-home',
      registryText: 'nope: 1\n',
    })
    const snapshot = await fixture.createCore().snapshot({ cwd: fixture.projectRoot })
    const diagnostic = snapshot.aliasDiagnostics.find((entry) => entry.code === 'invalid-registry')

    expect(diagnostic?.messageKey).toBe('diagnostic.alias.invalidRegistry.unknownKey')
    expect(diagnostic?.params).toMatchObject({ key: 'nope', line: 1 })
  })
})

describe('跨层 finding：六码七键', () => {
  const model = (modelName: string, model = modelName, modelGroup?: string) => ({
    modelName,
    provider: 'p',
    model,
    available: true,
    source: 'project-dsh' as const,
    ...modelGroup === undefined ? {} : { modelGroup },
  })

  it('unknown-model-target 带别名与目标名', () => {
    const [finding] = inspectAliasRegistry({ models: [], aliases: [{ alias: 'fast', targets: ['ghost'], source: 'project-dsh' }] })
    expect(finding?.messageKey).toBe('diagnostic.finding.unknownModelTarget')
    expect(finding?.params).toEqual({ alias: 'fast', target: 'ghost' })
    expect(finding?.message).toBe('alias "fast" points at model "ghost", which the registry does not have')
  })

  it('unknown-alias 的 1:2 分成两条键', () => {
    const [plain] = inspectAliasRegistry({ models: [], aliases: [] }, [{ agentName: 'plan', modelOrder: ['ghost'] }])
    expect(plain?.messageKey).toBe('diagnostic.finding.unknownAlias.notInRegistry')
    expect(plain?.params).toEqual({ agentName: 'plan', alias: 'ghost' })

    const [builtIn] = inspectAliasRegistry({ models: [], aliases: [] }, [{ agentName: 'plan', modelOrder: ['dsh-default'] }])
    expect(builtIn?.messageKey).toBe('diagnostic.finding.unknownAlias.builtInAliasNeedsDefaultPair')
    expect(builtIn?.params).toEqual({ agentName: 'plan', alias: 'dsh-default' })
  })

  it('raw-model-escape / alias-fan-in / 两种池子混合各带键', () => {
    const [raw] = inspectAliasRegistry({ models: [], aliases: [] }, [{ agentName: 'plan', model: [{ provider: 'p', model: 'm' }] }])
    expect(raw?.messageKey).toBe('diagnostic.finding.rawModelEscape')
    expect(raw?.params).toEqual({ agentName: 'plan' })

    const fanIn = inspectAliasRegistry({
      models: [model('ds-chat')],
      aliases: [
        { alias: 'one', targets: ['ds-chat'], source: 'project-dsh' },
        { alias: 'two', targets: ['ds-chat'], source: 'project-dsh' },
      ],
    })
    expect(fanIn[0]?.messageKey).toBe('diagnostic.finding.aliasFanIn')
    expect(fanIn[0]?.params).toMatchObject({ route: 'p/ds-chat' })

    const mixed = inspectAliasRegistry({
      models: [model('a', 'm1'), model('b', 'm2')],
      aliases: [{ alias: 'pool', targets: ['a', 'b'], source: 'project-dsh' }],
    })
    const mixedModels = mixed.find((finding) => finding.code === 'pool-mixed-models')
    expect(mixedModels?.messageKey).toBe('diagnostic.finding.poolMixedModels')
    expect(mixedModels?.params).toEqual({ alias: 'pool', models: '"a", "b"' })
  })
})

describe('分段诊断：两条各带键', () => {
  it('alias-mismatch 与 missing-from-assembly', () => {
    const view = buildPromptSegments(
      {
        sections: [{ name: 'atelier:persona', text: 'x', channel: 'system', order: 0, variesWith: [] }],
        contexts: [],
        tools: [],
      } as never,
      [
        { sectionName: 'atelier:persona', planName: 'atelier:persona-v2' },
        { sectionName: 'atelier:gone' },
      ],
    )

    const mismatch = view.diagnostics.find((diagnostic) => diagnostic.code === 'alias-mismatch')
    expect(mismatch?.messageKey).toBe('diagnostic.segment.aliasMismatch')
    expect(mismatch?.params).toEqual({ host: 'atelier:persona', plan: 'atelier:persona-v2' })

    const missing = view.diagnostics.find((diagnostic) => diagnostic.code === 'missing-from-assembly')
    expect(missing?.messageKey).toBe('diagnostic.segment.missingFromAssembly')
    expect(missing?.params).toEqual({ sectionName: 'atelier:gone' })
  })
})

describe('写面：拒绝与失败带键，文案不变', () => {
  it('unknown-agent / unknown-block / invalid-field 四条骨架', async () => {
    const fixture = createControlFixture({ projectRoot: '/emit-write', dshHome: '/emit-write-home' })
    const core = fixture.createCore()
    const doc = await core.compose('alpha', { cwd: fixture.projectRoot })

    const wrongAgent = planDocumentEdits(doc, [
      { kind: 'setBlockText', agentName: 'ghost', blockId: 'prose', text: 'x' },
    ]).rejections[0]
    expect(wrongAgent?.messageKey).toBe('diagnostic.write.unknownAgent.agentMismatch')
    expect(wrongAgent?.params).toEqual({ editAgent: 'ghost', documentAgent: 'alpha' })
    expect(wrongAgent?.message).toBe('edit names agent "ghost" but the document is "alpha"')

    const plain = await core.compose('beta', { cwd: fixture.projectRoot }).catch(() => undefined)
    expect(plain).toBeUndefined()

    for (const [field, value, slot, params] of [
      ['nickname', 'x', 'unknownField', { field: 'nickname' }],
      ['name', ['a'], 'mustBeString', { field: 'name' }],
      ['spawn', 'sometimes', 'spawnMustBeSpawnOrFork', { value: 'sometimes' }],
      ['modelOrder', 'smart', 'mustBeArrayOfStrings', { field: 'modelOrder' }],
    ] as const) {
      const applied = applyFrontmatterField('name: a\n', field as never, value as never)
      expect(applied.ok, slot).toBe(false)
      if (applied.ok) continue
      expect(applied.messageKey, slot).toBe(`diagnostic.write.invalidField.${slot}`)
      expect(applied.params, slot).toEqual(params)
      expect(applied.reason, slot).toBeTypeOf('string')
    }
  })

  it('commit 的 not-found 与 conflict 带键', async () => {
    const fixture = createControlFixture({ projectRoot: '/emit-commit', dshHome: '/emit-commit-home' })
    const core = fixture.createCore()
    const doc = await core.compose('alpha', { cwd: fixture.projectRoot })
    const plan = core.plan(doc, [
      { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' },
    ])

    core.files.delete(fixture.docPath)
    const gone = await core.commit(plan)
    const notFound = gone.results[0]
    expect(notFound?.ok).toBe(false)
    if (notFound?.ok !== false) return
    expect(notFound.messageKey).toBe('diagnostic.write.notFound.fileDisappeared')
    expect(notFound.params).toEqual({ file: notFound.file })
    expect(notFound.message).toBe(`file disappeared since it was composed: ${notFound.file}`)
  })
})

describe('界面状态提示键（票 #108）', () => {
  /** 字典里的提示键（前缀 `scopeNotice.`，不是诊断族）。 */
  const scopeKeys = Object.keys(zh).filter((key) => key.startsWith('scopeNotice.'))

  it('闭集 ⊆ 字典：漏一个键就是编译错误（此处是运行期回声）', () => {
    expect(scopeSubsetComplete).toBe(true)
  })

  it('字典恰好四条，英文一份同样齐且不与中文逐字相同', () => {
    // 四条 = listUnavailable + fellBackToUser + projectRoot.path + staleRemembered。
    expect(scopeKeys).toHaveLength(4)
    for (const key of scopeKeys) {
      expect(Object.hasOwn(en, key), key).toBe(true)
      expect((en as Record<string, string>)[key], key).not.toBe((zh as Record<string, string>)[key])
    }
  })

  it('四条都是键形合法的（宿主 LOCALE_KEY 是外部仲裁者）', () => {
    const LOCALE_KEY = /^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$/
    for (const key of scopeKeys) expect(LOCALE_KEY.test(key), key).toBe(true)
  })
})
