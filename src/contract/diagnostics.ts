/**
 * 诊断键的**闭集**（规格 #94 / 票 #98；裁决 #87 键形 + #89 wire 形状）。
 *
 * 这个文件只声明**形状**：零 import、零运行期值、零 ambient，所以它对
 * `lib/` 的字节增量为 0，也不给 import 矩阵添任何边（契约层不许 import）。
 *
 * ## 键形
 *
 * ```
 * diagnostic.<family>.<camelCode>[.<slot>]
 * ```
 *
 * - family 六值：`agent` / `alias` / `finding` / `write` / `segment` / `lint`
 * - 第七个前缀 `preview`：提示词预览里**根本没有 code** 的 20 条文案
 *   （`missing` / `notes` / `sideEffects` 走 `reason` 字段），用语义槽位作键
 * - 1:1 族：`code` 机械推出键，不带 slot
 * - **1:N 族必须带 slot**：闭集里**没有**无 slot 的写法，所以漏 slot 就是「键不在闭集」
 * - 明确不键化的 code 记作 `never`：给它们写键也是编译错误（ADR-0010 的后果一节）。
 *   「拼接型」消息一律落这里——一条消息里塞了 N 段原文，单键表达不了。
 *
 * ## 为什么键不从这里推导 code
 *
 * `code` 与 `messageKey` 是**两个正交的轴**（#89 第 1 条）：code 是机器分支，
 * 键是文案。闭集只描述「哪些键存在」，不与任何 code 联合类型做机械换算——
 * 那会让两轴的演化互相拖拽。
 *
 * ## 与字典的关系（重要，给 I5 的边界）
 *
 * 键的**运行期真相**仍是 `src/client/locales/zh.ts` 的 `keyof typeof zh`
 * （#92 甲路线：零第二处清单）。本文件是**wire 侧**的闭集声明，两者的关系是
 * **子集**：`DiagnosticKey` 必须 ⊆ `AtelierKey`。I5 往字典加键之后，应由测试
 * 钉住这条子集关系（契约层读不到 client 字典，断言只能放在能同时看见两者的层）。
 *
 * 键必须过宿主 `LOCALE_KEY` 正则
 * （`/^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$/`，#87 的外部仲裁者）。
 */

/**
 * 与键一起透传的参数：**原样**的模型名、路径、文件名、行号、上限数字。
 *
 * 只收 JSON 标量（`string` / `number`），因为键与参数都要过 wire。枚举词
 * （`ChainSkipReason` / `RouteHealth` / 层名）**不进**参数，继续由 UI 侧的
 * `healthLabel` / `registryLayerLabel` 翻（#89 第 3 条）。
 */
export type DiagnosticParams = Readonly<Record<string, string | number>>

/**
 * 键闭集的单一真相表。
 *
 * 每族一张 `camelCode → 槽位` 映射，三种取值：
 * - `null` —— 1:1，键不带 slot；
 * - 槽位字面量联合 —— 1:N，键**必须**带其中一个 slot；
 * - `never` —— 该 code 明确不键化（拼串 / 任意 OS 串 / 整链报告），写键即编译错误。
 */
export interface DiagnosticKeyTable {
  /** 发现阶段的 agent 诊断（`AgentDiagnosticCode` 七码）。 */
  readonly agent: {
    readonly invalidAgentName: null
    readonly reservedId: null
    readonly missingDocument: null
    readonly misplacedFile: null
    /** 不键化：`frontmatter.problems.join('; ')` 是文档原文的拼接（ADR-0010 后果一节）。 */
    readonly unparseableFrontmatter: never
    readonly unexpectedId: null
    readonly noModelOrder: null
  }

  /** registry.yaml 整层被丢弃的诊断（`AliasDiagnosticCode` 两码，1:N）。 */
  readonly alias: {
    /**
     * 不键化：语法层是**拼接**的。
     *
     * `registry-file.ts` 把这一层的 N 条问题折成**一条**消息
     * （`failures: [{ code: 'unparseable-registry', message: syntax.join('; ') }]`），
     * 所以单条 `messageKey` + `params` 表达不了「N 段拼在一起」。与
     * `agent.unparseableFrontmatter` 同理，只是拼的是解析器自己的行级问题。
     *
     * 实测：`{ provider p }` 与 `{ model m }` 两处错会合成
     * `mapping entry at line 2 …; mapping entry at line 3 …`。
     */
    readonly unparseableRegistry: never
    /** 模式层（`invalid-registry`）：**逐条**发射，15 个骨架各一条文案。 */
    readonly invalidRegistry:
      | 'unknownKey'
      | 'keyDeclaredTwice'
      | 'notAMapping'
      | 'modelDeclaredTwice'
      | 'modelNameReserved'
      | 'modelMustBeMapping'
      | 'modelUnknownField'
      | 'modelRequiresProvider'
      | 'modelRequiresModel'
      | 'aliasDeclaredTwice'
      | 'aliasNameReserved'
      | 'aliasMustBeList'
      | 'aliasMustNameOneModel'
      | 'aliasDuplicateTarget'
      | 'modelAvailableMustBeBoolean'
  }

  /** 跨层检查的 finding（`AliasFindingCode` 六码；`unknown-alias` 是 1:2）。 */
  readonly finding: {
    /** 1:2——内建指针只在宿主给得出默认对时才存在，与「真的没有」是两条文案。 */
    readonly unknownAlias: 'builtInAliasNeedsDefaultPair' | 'notInRegistry'
    readonly unknownModelTarget: null
    readonly rawModelEscape: null
    readonly aliasFanIn: null
    readonly poolMixedModels: null
    readonly poolMixedGroups: null
  }

  /** 写面：规划拒绝（`WriteRejectionCode`）与提交失败（`WriteFailureCode`）共用一族。 */
  readonly write: {
    readonly unknownAgent: 'agentMismatch'
    readonly unknownBlock: 'noFrontmatterBlock'
    /**
     * `invalid-field` 的 reason 来自 frontmatter 编译器的**四条**骨架，覆盖 6 个发射点。
     *
     * 实测 `document/frontmatter-edit.ts` 的 `checkValue`：`unknown frontmatter field`
     * （:47 与 :54 共用）、`must be a string`（:50）、`must be spawn or fork`（:51）、
     * `must be an array of strings`（:55 与 :56 共用）。**单条**而非拼接，所以可键化。
     */
    readonly invalidField: 'unknownField' | 'mustBeString' | 'spawnMustBeSpawnOrFork' | 'mustBeArrayOfStrings'
    /** 不键化：与 `agent.unparseableFrontmatter` 同源，是 problems 的拼接。 */
    readonly unparseableFrontmatter: never
    readonly invalidEdit:
      | 'aliasTargetEmpty'
      | 'aliasTargetUnknown'
      | 'modelRequiresProviderAndModel'
      | 'layerUnavailable'
      | 'aliasReservedName'
      | 'invalidEntryName'
      | 'aliasesSectionMissing'
      | 'aliasNotInFile'
      | 'modelsSectionMissing'
      | 'modelNotInFile'
      | 'aliasAlreadyExists'
      | 'modelAlreadyExists'
    readonly conflict: 'changedOnDisk'
    /** 不键化：`problems.join('; ')` 拼接。 */
    readonly invalidContent: never
    /** 不键化：`io-error` 承载任意 OS 错误串（ADR-0010 背景）。 */
    readonly ioError: never
    /** 1:3——文件消失（`write-kernel/writes.ts` 提交时）、registry 条目缺失（`write-kernel/registry-edit.ts` 解析时）与组态记录缺失（组选择写面）。 */
    readonly notFound: 'fileDisappeared' | 'entryMissing' | 'groupStateMissing'
    readonly readOnly: 'notUserEditable'
    /** 组选择写面（`GroupSelectionRequest` / policy manager）：机器拒绝码的键化文案，逐条 1:1。 */
    readonly invalidGroupKey: null
    readonly invalidGroupEntry: null
    readonly unknownGroup: null
    readonly orphanGroupRecord: null
    readonly unknownLayer: null
    readonly unlinked: null
    readonly hostOwned: null
    readonly capabilityMissing: null
    readonly managerFailure: null
    readonly managerUnknown: null
    readonly corruptGroupState: null
    readonly unavailableLayer: null
    readonly invalidSelection: null
  }

  /** 分段视图的诊断（`PromptSegmentDiagnosticCode` 两码，各 1:1）。 */
  readonly segment: {
    readonly aliasMismatch: null
    readonly missingFromAssembly: null
  }

  /**
   * 装配顺序 lint（`AssemblyLintCode` 一码）。
   *
   * 键存在以保持闭集完整，但 ADR-0010 明确**不键化**它的 `message`：
   * `code` / `channel` / `section` 已经够 UI 自行组装。
   */
  readonly lint: {
    readonly volatileBeforeStable: null
  }

  /**
   * 提示词预览的**无 code** 文案（20 条）：走 `reason` / 常量数组，没有 code 可推。
   *
   * 字段名即第二段：`missing` 9 / `notes` 8 / `sideEffects` 3。
   *
   * `missing` 的 9 条是**实测**结果：`prompt-preview.ts` 里有 12 个 `missing(...)`
   * 发射点，其中 3 处（`tool-resolution`、`host-assembly` 的 catch 分支与清单第 13 项
   * 的 `plan`）直接传 `errorMessage(error)`——那是任意错误串，没有稳定骨架，所以
   * **不键化**，12 − 3 = 9 条可键化文案。9 + 8 + 3 = 20。
   *
   * `notes` 的两步增长：6 → 7 是清单第 11 项（`noPromptLedger`，账本服务缺席与
   * 「账本读到了但为空」必须分开说，两者互斥）；7 → 8 是 R2 F1
   * （`summonMaskUnapplied`，已存在 Agent 的掩码失败只能记录、必须可读）。
   *
   * ## `notes` / `sideEffects` 怎么挂键
   *
   * 它们**不是** `readonly string[]`：契约里是 `readonly PromptPreviewNote[]`
   * （`prompt-preview-route.ts` 的 `PromptPreviewNote`，`message` + `messageKey?` +
   * `params?`），所以每一条都能带键——本闭集的 `notes` 8 条与 `sideEffects` 3 条
   * 现在**全部带 `messageKey`**。
   *
   * 但「带键」不等于「走 `DiagnosticWire`」：这两族不进 `diagnosticText` 的 wire
   * 通道，翻译发生在渲染侧（客户端按 `messageKey` + `params` 查字典）。原因是不想
   * 为了它们改 wire 形状——`DiagnosticWire` 是「有 code 的诊断」，而预览说明没有
   * code。所以 `test/i18n-diagnostic-emit.test.ts` 的「已发射」计数不含这 11 条。
   */
  readonly preview: {
    readonly missing:
      | 'noControlService'
      | 'noLiveSession'
      | 'noScopedContext'
      | 'noModelSelection'
      | 'noToolsService'
      | 'noSystemPromptService'
      | 'chainExhausted'
      | 'registryUnreadable'
      | 'noEffectiveConfig'
    readonly notes:
      | 'freshness'
      | 'noAtelierSections'
      | 'noPromptLedger'
      | 'summonMaskUnapplied'
      | 'tierChainExhausted'
      | 'tierEmpty'
      | 'tierStatic'
      | 'staticConfigSource'
    readonly sideEffects:
      | 'executesWaterfall'
      | 'notSideEffectFree'
      | 'pointInTime'
  }
}

/** 把表里一行折成键：`never` 丢弃、`null` 不带 slot、其余按槽位展开。 */
type SlottedKey<F extends string, C extends string, S> = [S] extends [never]
  ? never
  : [S] extends [null]
    ? `diagnostic.${F}.${C}`
    : `diagnostic.${F}.${C}.${S & string}`

/** 某一族的全部键。 */
export type DiagnosticKeysOf<F extends keyof DiagnosticKeyTable> = {
  [C in keyof DiagnosticKeyTable[F] & string]: SlottedKey<F & string, C, DiagnosticKeyTable[F][C]>
}[keyof DiagnosticKeyTable[F] & string]

/**
 * 闭集本身：七族键的并集。
 *
 * 任何消息类型上的 `messageKey` 都取这个并集的**某一族子集**（见下方别名），
 * 所以「键不在闭集」与「1:N 族漏 slot」都表现为同一件事：该字面量不属于这个联合。
 */
export type DiagnosticKey = {
  [F in keyof DiagnosticKeyTable]: DiagnosticKeysOf<F>
}[keyof DiagnosticKeyTable]

/** agent 族键：`AgentDiagnostic.messageKey` 的取值域。 */
export type AgentDiagnosticKey = DiagnosticKeysOf<'agent'>
/** alias 族键：`AliasDiagnostic.messageKey` 的取值域（两个 code 都 1:N）。 */
export type AliasDiagnosticKey = DiagnosticKeysOf<'alias'>
/** finding 族键：`AliasFinding.messageKey` 的取值域。 */
export type AliasFindingKey = DiagnosticKeysOf<'finding'>
/** write 族键：`WriteRejection` 与 `WriteResult` 失败分支共用。 */
export type WriteDiagnosticKey = DiagnosticKeysOf<'write'>
/** segment 族键：`PromptSegmentDiagnostic.messageKey` 的取值域。 */
export type SegmentDiagnosticKey = DiagnosticKeysOf<'segment'>
/** lint 族键：闭集里存在，但 ADR-0010 不键化 `AssemblyLint.message`。 */
export type LintDiagnosticKey = DiagnosticKeysOf<'lint'>
/** preview 族键（无 code 的 20 条）。 */
export type PreviewDiagnosticKey = DiagnosticKeysOf<'preview'>
/** 预览缺口那条 `reason` 的取值域（`missing.*`）。 */
export type PreviewMissingKey = Extract<PreviewDiagnosticKey, `diagnostic.preview.missing.${string}`>
/** 预览「其余事实」那条 `reason` 的取值域（`notes.*`）。 */
export type PreviewNotesKey = Extract<PreviewDiagnosticKey, `diagnostic.preview.notes.${string}`>
/** 预览副作用声明的取值域（`sideEffects.*`，常量数组按下标定位）。 */
export type PreviewSideEffectKey = Extract<PreviewDiagnosticKey, `diagnostic.preview.sideEffects.${string}`>

/**
 * 可选的键化载荷：与 `message` 并行，`message` 永久保留。
 *
 * 三个字段都可选，所以**不传时对象与今天逐字节相同**——生产侧与渲染侧可以分两批
 * 独立落地，中间态不会半中半英地坏掉（票 #98 的验收前提）。
 *
 * @typeParam K - 该消息类型所属族的键域。
 */
/* ── 界面自己的提示文案（票 #108）─────────────────────────────────────
 *
 * 上面的七族是**诊断**（服务端在 wire 上发 code + message）。这一族不是诊断：
 * 它是界面自己算出来的状态提示（工作区列表不可用、已回退、项目根不同…），
 * 从来没有 code，也没有 wire。放进同一份闭集的理由是**渲染点只该有一套翻译器**：
 * 形状同构（`{message, messageKey?, params?}` ↔ `{text, textKey?, params?}`），
 * 走 `diagnosticText` 的独立闭集键类型，不发明第二份「键 → 译文」的映射表。
 *
 * 键形仍是 `diagnostic.<family>.<camelCode>` 的兄弟形态 `scopeNotice.<camelCode>`。
 * 与诊断族的关键差别：这些键的**取值域是闭的、由界面自己产生**，所以不存在
 * 「宿主比本包新、键不认识」的情况——但渲染点仍保留退回原文的分支，因为
 * `textKey` 缺席是合法状态（中间态与第三方构造的 notice）。
 */

/**
 * 界面状态提示的键（票 #108）。
 *
 * 独立成表而不是塞进 {@link DiagnosticKeyTable}：那张表的每行都对应一个
 * **wire 上的 `code`**，而这里的四条没有 code。混进去会让「闭集 ↔ code 1:1/1:N」
 * 这条不变式失真（`DiagnosticKeysOf` 是按键名机械推导的，塞一行进去就会凭空
 * 长出一族没有 code 的诊断键，让 `DiagnosticKey` 不再等于「wire 可能出现的键」）。
 *
 * 键的**运行期真相**仍是 `zh.ts`；这里只声明闭集，两者的子集关系由测试钉住。
 */
export interface ScopeNoticeKeyTable {
  /** 列表服务读不到（`scopeNoticeOf` 的第一个分支）。 */
  readonly listUnavailable: null
  /** 服务端把范围回退到了用户全局。 */
  readonly fellBackToUser: null
  /** 项目根与所选目录不同：带一个 `{path}` 参数。 */
  readonly projectRoot: 'path'
  /** 记住的工作空间已不存在，本次是被迫重选（模块级常量也要能键化）。 */
  readonly staleRemembered: null
}

/** 把表里一行折成键：`null` 不带 slot、其余按槽位展开。 */
type ScopeSlottedKey<C extends string, S> = [S] extends [never]
  ? never
  : [S] extends [null]
    ? `scopeNotice.${C}`
    : `scopeNotice.${C}.${S & string}`

/** 界面状态提示键的闭集（四条）。 */
export type ScopeNoticeKey = {
  [C in keyof ScopeNoticeKeyTable & string]: ScopeSlottedKey<C, ScopeNoticeKeyTable[C]>
}[keyof ScopeNoticeKeyTable & string]
export interface DiagnosticWire<K extends DiagnosticKey = DiagnosticKey> {
  /**
   * 文案键；缺席 = 这条诊断还没键化，UI 退回读 `message` / `reason`。
   *
   * 永不把键名上屏：键缺失时 UI 读的是 `message`（ADR-0010 第 2 条）。
   */
  readonly messageKey?: K | undefined
  /** 键模板里的 `{name}` 参数，原样透传，不在这里翻译。 */
  readonly params?: DiagnosticParams | undefined
}
