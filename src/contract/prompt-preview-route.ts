/**
 * 票 83：宿主读面的线上契约。
 *
 * `POST /agent-atelier/prompt-preview` 把宿主 `systemPrompt.assemble()` 的产物
 * 原样交出去，外加注册侧账本与本仓的 `AssemblyPlan`，并在**宿主侧**把它折成已投影的
 * 分段视图（票 84 的纯函数在装配层，浏览器 chunk 按 import 矩阵读不到它）。客户端
 * 只渲染这份视图，不重算、不拼装。
 *
 * ## 只读 ≠ 无副作用
 *
 * 这条路由不改文档、不改 registry、不写会话，但它会**真实执行**
 * `system-prompt/assemble` waterfall 的每个 handler——handler 是任意插件代码，
 * 可能做 IO、写缓存、发日志。声明不写在文档里就完事，它同时进返回值
 * （{@link PromptPreviewResponse.sideEffects}），因为调用方是浏览器里的 UI，
 * 它拿不到这里的中文注释。
 *
 * ## 为什么 assembly 用本文件自己的结构镜像
 *
 * 装配侧（`src/assembly/segments.ts`）已经有一份 `HostPromptAssembly` 镜像，
 * 那是**投影的入参**；这里是**线上传输的形状**（只允许 JSON 值，且要在浏览器
 * 侧可读）。两者结构一致但角色不同：前者是宿主形状的镜像，后者是线上 DTO。
 * 契约层不能 import 装配层，所以这里自带一份，由 `test/host-prompt-preview.test.ts`
 * 钉住两者可互相赋值。
 */
import type { DiagnosticParams, DiagnosticWire, PreviewMissingKey, PreviewNotesKey, PreviewSideEffectKey } from './diagnostics.ts'
import type { ChainResolutionReport } from './types.ts'
import type { AssemblyPlan } from './assembly.ts'
import type { PromptPart, PromptSegmentsView, PromptShadow, PromptSourceId } from './prompt-preview.ts'

/** 线上装配文本条目的共享基面：节与 runtime context 都是 name / text / interpolate。 */
export interface PromptPreviewTextEntry {
  readonly name: string
  readonly text: string
  readonly interpolate?: boolean | undefined
}

/** 线上装配产物里的一节：宿主 `AssembledSection` 的 JSON 形状。 */
export interface PromptPreviewSection extends PromptPreviewTextEntry {}

/** 线上装配产物里的一条运行时 context：宿主 `AssembledContext` 的 JSON 形状。 */
export interface PromptPreviewContext extends PromptPreviewTextEntry {}

/** 线上装配产物里的一条工具声明：宿主 `ToolSchema` 的 JSON 形状。 */
export interface PromptPreviewToolDeclaration {
  readonly name: string
  readonly description: string
  readonly parameters: Readonly<Record<string, unknown>>
  readonly deferLoading?: true | undefined
}

/**
 * 宿主 `assemble()` 的产物，原样透传。
 *
 * 四个通道都在：分段（`sections`）、运行时 context（`contexts`）、插值变量
 * （`variables`）与工具声明（`tools`）。投影方按 `name` 对齐账本，本契约不预
 * 先分组——分组是票 84 的事。
 */
export interface PromptPreviewAssembly {
  readonly sections: readonly PromptPreviewSection[]
  readonly contexts: readonly PromptPreviewContext[]
  readonly variables: Readonly<Record<string, string | undefined>>
  readonly tools: readonly PromptPreviewToolDeclaration[]
}

/**
 * 注册侧账本的一条记录，线上形状。
 *
 * 定义在装配侧（`src/assembly/segments.ts` 的 `PromptSectionLedgerEntry`，票 84
 * 冻结的字段集），这里只是它在契约层的镜像：账本由注册方写，读面只搬运。
 * 两个类型必须可互相赋值，由测试钉住。
 */
export interface PromptPreviewLedgerEntry {
  /** 宿主装配名，与 {@link PromptPreviewAssembly.sections} 里的 `name` 对齐。 */
  readonly sectionName: string
  /** 本仓规划名；与 `sectionName` 不同即为别名不一致。 */
  readonly planName?: string | undefined
  /** 注册方声明的来源。 */
  readonly source?: PromptSourceId | undefined
  /** 这段文本来自哪个配置文件（若有）。 */
  readonly layer?: string | undefined
  /** 注册方观测到 waterfall 改写了自己注册的文本。 */
  readonly rewrittenByWaterfall?: boolean | undefined
  /** 这段被同名节遮蔽；只有自带账本的注册方知道。 */
  readonly shadowedBy?: PromptShadow | undefined
  /** 段内块。 */
  readonly parts?: readonly PromptPart[] | undefined
}

/**
 * 降级档位（规格 §5）：① 完整装配时没有这个字段。
 *
 * `plan-failed` 是清单第 13 项带来的**唯一例外**：装配真的发生了（`assembly` /
 * `ledger` / `segments` 都是真数据），只有本仓规划算不出来。它不能借用
 * `static`——那一档说的是「宿主面不可用」，用它等于把「装配跑过了」这件事
 * 抹掉；也不能什么都不说，因为 `plan` 缺席原本只有 ② ④ 两种解释，而这里是
 * 第三种。所以档位表里多一个名字，`missing` 里多一条 `plan` 缺口。
 */
export type PromptPreviewTier = 'chain-exhausted' | 'static' | 'empty' | 'plan-failed'

/**
 * 降级档位名字，顺序固定（②③④ + ① 的残缺形态）。
 *
 * ① 不在这里：它是「没有 degraded 字段」，不是另一个字符串——让 UI 用
 * `degraded === undefined` 判完整装配，比多一个 `'full'` 常量更难写错。
 * `plan-failed` 在末尾：它是最轻的一档（装配成功，只缺规划），排在四档之后
 * 表示「不是装配失败」。
 */
export const PROMPT_PREVIEW_TIERS: readonly PromptPreviewTier[] = ['chain-exhausted', 'static', 'empty', 'plan-failed']

/**
 * 逐项列出的缺口（闭集）。
 *
 * `plan` 是清单第 13 项带来的新项：规划函数抛错时 `plan` 字段缺席，而它原本
 * 只有「链耗尽」「服务缺席」两种解释；这条缺口让第三种（规划失败）可读。
 *
 * 第 11 项（账本服务缺席）**不在这里**：账本缺口不是降级档——装配仍然成功，
 * 只是归因这一面读不到，所以它走 `notes` 的 `noAtelierSections` 兄弟键
 * `noPromptLedger`，与「账本读到了但为空」那句并列而互斥。
 */
export type PromptPreviewMissingItem =
  | 'session'
  | 'live-agent'
  | 'model-selection'
  | 'tool-resolution'
  | 'host-assembly'
  | 'host-config'
  | 'plan'

/** 一项缺口：缺什么，为什么缺。 */
export interface PromptPreviewMissing extends DiagnosticWire<PreviewMissingKey> {
  readonly item: PromptPreviewMissingItem
  /** 给人看的一句话；键缺失时 UI 读它（ADR-0010 第 2 条）。 */
  readonly reason: string
}

/**
 * 降级说明：到哪一档、为什么、还缺什么。
 *
 * `messageKey` 在这里**只对档位 ③ 有意义**：那时 `reason` 是 `missing[0].reason`
 * 的逐字复制（键已在那个缺口项上）。档位 ② 的 `reason` 是引擎 `error.message`、
 * ④ 的是任意 `errorMessage(error)`，两者都是**原样透传的外部文本**，不键化——
 * 给它们写键等于把任意错误串伪装成一条固定文案。
 */
export interface PromptPreviewDegradation extends DiagnosticWire<PreviewMissingKey> {
  readonly tier: PromptPreviewTier
  /** 给人看的一句话；宿主/引擎自己的消息原样带出，不改写。 */
  readonly reason: string
  /** 档位 ② 的链解析报告（引擎原样），其余档位缺席。 */
  readonly report?: ChainResolutionReport | undefined
  readonly missing: readonly PromptPreviewMissing[]
}

/**
 * 静态回退里的一行补丁配置：补丁合成后真正生效的 `system-prompt` 行 config。
 *
 * `config` 是宿主 loader 的 `fiber.effectiveConfig`（`!!js` 已求值），**不是**
 * `entry.options.config` 的原文——后者还带着未求值的表达式，当成生效值就是在
 * 撒谎。拿不到有效值时这里就没有这一行，缺口进 {@link PromptPreviewDegradation.missing}。
 */
export interface PromptPreviewStaticRow {
  /** 行 id（`entry.options.id`），缺席时退化成索引。 */
  readonly id: string
  /** 行名（`entry.options.name`）。 */
  readonly name: string
  /** 已求值的生效 config。 */
  readonly config: unknown
}

/**
 * 一次预览的完整回答。
 *
 * 档位与字段的对应关系（规格 §5）：
 * - ① 完整装配：`assembly` + `ledger` + `plan`，没有 `degraded`。
 * - ② 链耗尽：`degraded.tier = 'chain-exhausted'` + `degraded.report`，没有 `assembly`。
 * - ③ 宿主面不可用：`degraded.tier = 'static'` + `plan`（本仓规划不依赖宿主）
 *   + 可能有的 `staticConfig`，`missing` 逐项说明缺什么。
 * - ④ registry 读不到：`degraded.tier = 'empty'`，什么都没有。
 * - **①的残缺形态**：`degraded.tier = 'plan-failed'`——装配真的发生了
 *   （`assembly` / `ledger` / `segments` 都是本次真数据），只有本仓规划算不出来，
 *   `missing` 里带一条 `plan` 缺口。这是清单第 13 项带来的**契约变更**：
 *   原文写的是「`plan` 只有档位 ②④ 会缺席」，实际存在第三种原因（规划函数抛错），
 *   而 UI 那句「模型链无法解析，或组装服务未挂载」会把用户支去查一个不存在的问题。
 *   给它独立档位而不是复用 ③，是因为 ③ 说的是「宿主面不可用」——用它等于抹掉
 *   「装配跑过了」这件事，而那正是这一档其余字段可信的原因。
 *
 * 未知 agent 不走降级：它按 wire 既有约定回 404 `not-found`。
 */
export interface PromptPreviewResponse {
  /** 本次请求的扫描起点，`null` 表示用户全局（ADR-0007 的软边界）。 */
  readonly cwd: string | null
  /** 本次请求的扫描令牌，与 `/state` 同一计数器，用来丢弃过期回答。 */
  readonly scanId: number
  /** 装配时刻（ISO 8601）。**不是**文档 mtime：本仓没有 mtime 数据源。 */
  readonly assembledAt: string
  /** 宿主 `assemble()` 的产物；档位 ②③④ 缺席。 */
  readonly assembly?: PromptPreviewAssembly | undefined
  /**
   * 已投影的分段视图：**每次回答都有**，但含义分两档。
   *
   * - 档位 ①：宿主拿到 `assembly` + `ledger` 之后立刻投影（`buildPromptSegments`）。
   *   投影必须在宿主侧发生——浏览器 chunk 按 import 矩阵读不到装配层。
   * - 档位 ②③④：装配没有发生，这里是**空骨架**（7 条来源、组内无段）。
   *
   * 空骨架不等于「装配了但 7 条来源都没贡献」：那种事实由 `degraded` 的**缺席**
   * 表达。UI 的口径是「降级档不摆来源组」，所以空骨架不会被渲染成 7 个空组
   * （规格 §9 第 1 条）。给空骨架而不是省略字段，是因为消费方（UI 的
   * `previewSegmentCount` 等）按「视图总是存在」写；让形状恒定，降级判断就只剩
   * `degraded` 一个来源，不需要每处都写 `?.segments ?? 空`。
   */
  readonly segments: PromptSegmentsView
  /**
   * 注册侧账本；档位 ②③④ 为空表（不是「没有节」，是「这次没装配」）。
   *
   * ① 档的空表有两种来源，由 `notes` 区分（清单第 11 项）：账本服务**没挂载**时是
   * `noPromptLedger`（归因通路断了），账本**读到了但为空**时是 `noAtelierSections`
   * （本仓这次没注册节）。两者互斥，且都是 200 回答里的说明，不是降级档。
   */
  readonly ledger: readonly PromptPreviewLedgerEntry[]
  /**
   * 本仓的装配规划；**档位 ①③ 有**（纯函数，不依赖宿主）。
   *
   * ② 没有：链耗尽发生在 `composeSession` 里，读面拿不到 session，也就没有规划可算。
   * ④ 没有：连文档都读不到。① 的 `plan-failed` 形态也没有——那时它**算不出来**，
   * 原因在 `degraded.missing` 的 `plan` 缺口里，不是「没有规划这回事」。
   * 这里的口径与实现一致——不要按「①②③ 都有」写文档，那会让 UI 在 ② 档期待
   * 一个永远不会来的字段。
   */
  readonly plan?: AssemblyPlan | undefined
  /** 补丁合成后生效的 `system-prompt` 行 config；只有档位 ③ 且读得到时才有。 */
  readonly staticConfig?: readonly PromptPreviewStaticRow[] | undefined
  /** 降级说明；档位 ① 缺席。 */
  readonly degraded?: PromptPreviewDegradation | undefined
  /** 这条路由的副作用声明；每次回答都带，UI 直接展示。 */
  readonly sideEffects: readonly PromptPreviewNote[]
  /** 其余事实：新鲜度口径等。 */
  readonly notes: readonly PromptPreviewNote[]
}

/**
 * 预览里的一条说明文字（`notes` / `sideEffects` 的元素）。
 *
 * 与 {@link DiagnosticWire} 同构，理由与 ADR-0010 第 2、3 条相同：
 * - `message` **永久保留**——日志面、测试面、键缺失兜底都靠它，它也是「日志面
 *   仍读得到可读串」这条验收的唯一载体；
 * - `messageKey` + `params` 并行给渲染点翻译用；
 * - **永不把键名上屏**：键缺席或不在闭集里，渲染点退回 `message`。
 *
 * 为什么不用机器码闭集（票 #109 裁决）：`notes` 的内容是宿主装配的说明文字，
 * 会随宿主演进。机器码闭集一旦落后于宿主，就只能显示键名或空——那是比中文更差的
 * 失败形态。`message` 在场时，落后只表现为「这句还没翻译」，不会退化成空白。
 *
 * @typeParam K - 该条文案所属族的键域（`notes.*` 或 `sideEffects.*`）。
 */
export interface PromptPreviewNote<K extends PreviewNotesKey | PreviewSideEffectKey = PreviewNotesKey | PreviewSideEffectKey> {
  /** 原文；永久保留，渲染点退路与日志面都读它。 */
  readonly message: string
  /** 文案键；缺席 = 这条还没键化，渲染点退回 {@link message}。 */
  readonly messageKey?: K | undefined
  /** 键模板里的 `{name}` 参数，原样透传。 */
  readonly params?: DiagnosticParams | undefined
}

/** 副作用的固定说法：契约层持有唯一一份，路由与 UI 都读它。 */
export const PROMPT_PREVIEW_SIDE_EFFECTS: readonly PromptPreviewNote[] = [
  {
    message: '本接口会真实执行 system-prompt/assemble waterfall 的每个 handler：任何插件注册的 handler 都会被调用，它自己的副作用（IO、缓存、日志）照常发生。',
    messageKey: 'diagnostic.preview.sideEffects.executesWaterfall',
  },
  {
    message: '只读指的是不改 agent 文档、不改 registry、不写会话；不是「无副作用」。',
    messageKey: 'diagnostic.preview.sideEffects.notSideEffectFree',
  },
  {
    message: '装配产物是「此刻这一次调用」的结果，不等于任何真实回合：handler 可以按自己的状态返回不同文本，工具声明也只是本次解析的可见集。',
    messageKey: 'diagnostic.preview.sideEffects.pointInTime',
  },
]
/**
 * 渲染信封：客户端拿到的那一份回答（票 82 / 85）。
 *
 * 与 {@link PromptPreviewResponse} 的分工是本文件最重要的一条边界：
 * - `PromptPreviewResponse` 是**线上回答**：装配产物、账本、规划、降级说明，
 *   凡是宿主知道的都如实带出（含调试需要的原始数据）。
 * - `PromptPreviewView` 是**渲染信封**：只装 UI 要摆的东西，且 `segments` 必填——
 *   UI 只渲染已经投影好的分段，它没有、也不该有投影能力（chunk 读不到装配层）。
 *
 * `segments` **恒在**，但含义分两档：档位 ① 是真投影（宿主 `buildPromptSegments`
 * 的结果），②③④ 是**空骨架**（7 条来源、组内无段）。空骨架不表示「装配了但 7 条
 * 来源都没贡献」——那个区别**只由 `degraded` 的在场表达**，UI 在降级档不摆来源组，
 * 所以骨架不会被渲染成假事实。
 *
 * `plan` 与 `staticConfig` 是**渲染字段**：档位 ③ 的 UI 要把本仓规划与生效 config
 * 摊开给人看（那正是「宿主面不可用但本仓还知道什么」的全部内容），所以它们必须
 * 随信封到达，而不是只留在线上回答里。
 */
export interface PromptPreviewView {
  /** 本次回答对应的 agent 名（请求原样回显）。 */
  readonly agentName: string
  /** 读面用的扫描起点；`null` 表示用户全局（ADR-0007 的软边界）。 */
  readonly cwd: string | null
  /** 装配时刻（ISO 8601）。**不是**文档 mtime。 */
  readonly assembledAt: string
  /** 本次请求的计数器；**不是**数据代次。 */
  readonly scanId: number
  /** 已投影的分段视图（7 条来源固定顺序）。 */
  readonly segments: PromptSegmentsView
  /** 哪一档回答的；缺席 = 完整装配（档位 ①）。 */
  readonly degraded?: PromptPreviewDegradation | undefined
  /**
   * 本仓的装配规划（agent 声明面，纯函数产物）。
   *
   * 只有档位 ①③ 有：② 链耗尽拿不到 session（规划算不出来），④ 连文档都读不到。
   */
  readonly plan?: AssemblyPlan | undefined
  /**
   * 补丁合成后生效的 `system-prompt` 行 config；只有档位 ③ 且读得到时才有。
   *
   * 这是「宿主面不可用，但配置还能看见」的唯一证据来源，UI 在 ③ 档把它摊开。
   */
  readonly staticConfig?: readonly PromptPreviewStaticRow[] | undefined
  /** 读面自己的副作用声明；UI 必须展示，因为预览不是免费的。 */
  readonly sideEffects: readonly PromptPreviewNote[]
  /** 其余事实（新鲜度口径、账本注意事项）。 */
  readonly notes: readonly PromptPreviewNote[]
}

/**
 * 一次按需预览请求（票 85），与 `RegistryChainHandler` 同一条接缝纪律：
 * 页面把它接到宿主读面，chunk 只等回答。没有回调就是「预览没接线」的唯一信号。
 */
export type PromptPreviewHandler = (
  agentName: string,
  signal?: AbortSignal,
) => Promise<PromptPreviewView>
