/**
 * 票 83：宿主读面 `POST /agent-atelier/prompt-preview` 的服务端实现。
 *
 * 一次预览就是**把真实装配路径跑一遍**（规格 §4）：解析 agent → 取 `agent.ctx`
 * 作 `AssemblyScope` → `ToolStep.capture()` → `systemPrompt.assemble()`，然后把产物、
 * 注册侧账本与本仓 `AssemblyPlan` 原样交出去。这里不重跑层合并、也不替宿主补任何
 * 一节。分段投影（票 84 的纯函数）**在宿主侧跑**：它在装配层，浏览器 chunk 按
 * import 矩阵读不到，所以由这里折成 `segments` 随回答送出，客户端只渲染。
 *
 * ## 四档降级（规格 §5）+ ①的残缺形态
 *
 * - ① 宿主面可用 + agent 可解析 → `assembly` + `ledger` + `plan`。
 * - ② 链耗尽 → `degraded.tier = 'chain-exhausted'`，引擎的 report 原样带出。
 * - ③ 宿主面不可用 → `degraded.tier = 'static'`，给本仓 plan，`missing` 逐项
 *   说明缺什么；能读到补丁合成后的有效 config 就一并给，读不到就说不读不到。
 * - ④ registry 读不到 → `degraded.tier = 'empty'`，空态 + 错误。
 * - **①的残缺形态** → `degraded.tier = 'plan-failed'`：装配真的跑完了，只有本仓
 *   规划算不出来（清单第 13 项）。不能复用 ③——那一档的语义是「宿主面不可用」，
 *   用它等于抹掉「装配发生了」，而那是这一档其余字段可信的唯一理由。
 *
 * 未知 agent 不降级：它按 wire 既有约定走 404 `not-found`（`UnknownAgentError`
 * 从这里穿过去，由 wire 映射），因为「名字不存在」是调用方的错，不是能力缺失。
 *
 * ## 两个必须守住的边界
 *
 * 1. **只读不等于无副作用**：`assemble()` 会真实执行 waterfall handler。声明在
 *    契约层（`PROMPT_PREVIEW_SIDE_EFFECTS`），并且每次都进返回值。
 * 2. **abort 不留半装配状态**：`ToolStep.capture()` 是同步快照，没有 dispose
 *    生命周期（0.3.0 删掉了 `tools.resolve()` / `ResolvedToolSet`）；取消在装配
 *    前后各查一次，原样抛出，不折成降级。
 *
 * ## 与 summon 同源的健康观测（#206）
 *
 * `composeSession` 走显式 summon 路径：它只认调用方传入的 `observations` /
 * `now`，不读宿主闭包（见 `src/control/core.ts`）。所以预览每次请求从 summon
 * 行暴露的只读失败台账读一次（同一 recorder / 同一 clock，折叠成一个 `observedAt`），
 * 台账非空时把两者一起传给 `composeSession`；空台账、服务缺席或读取失败时都不传，
 * 保持既有报告形状。观测不改变预览的只读语义、降级档、回退形状或错误映射。
 */
import { AGENT_ASSEMBLY_SERVICE, AGENT_CONTROL_SERVICE, PROMPT_PREVIEW_SIDE_EFFECTS } from '../../contract/index.ts'
import { buildPromptSegments, emptyPromptSegments, planAssembly } from '../../assembly/index.ts'
import {
  ChainExhaustedError,
  ResourceNotFoundError,
  UnknownAgentError,
  errorMessage,
  isAbortError,
  throwIfAborted,
} from '../../control/index.ts'
import { PROMPT_LEDGER_SERVICE } from './assembly.ts'
import { AGENT_LIVE_AGENTS_SERVICE } from './live-agents.ts'
import { createObservationResolver } from './observation-reader.ts'
import { AGENT_SUMMON_HEALTH_SERVICE } from './summon-health.ts'

import type { Context } from '@deepseek-ai/cordis'
import type { PromptPreviewNote } from '../../contract/index.ts'
import type { DiagnosticParams, PreviewMissingKey } from '../../contract/index.ts'
import type {
  AssemblyPlan,
  AssemblySession,
  ChainResolutionReport,
  PromptPreviewAssembly,
  PromptPreviewDegradation,
  PromptPreviewLedgerEntry,
  PromptPreviewMissing,
  PromptPreviewMissingItem,
  PromptPreviewResponse,
  PromptPreviewStaticRow,
} from '../../contract/index.ts'
import type { ComposeSessionOptions, ComposedAgentSession, ObservationResolver } from '../../control/index.ts'
import type { HostLiveAgent, HostModelSelection, LiveAgents } from './live-agents.ts'
import type { SummonHealth } from './summon-health.ts'

/** 一次预览请求：wire 已校验过 `agentName` 与 `cwd`。 */
export interface PromptPreviewRequest {
  readonly agentName: string
  /** `null` 表示用户全局（ADR-0007 的软边界）。 */
  readonly cwd: string | null
  /** 本次请求的扫描令牌，原样回显。 */
  readonly scanId: number
  readonly signal?: AbortSignal | undefined
  /** 资源路由的严格 provider/origin 身份（#258）；旧兼容路由不给。 */
  readonly identity?: { readonly providerId: string; readonly origin: string } | undefined
}

/** 读面本体：一个方法，四档降级 + ①的残缺形态。 */
export interface PromptPreview {
  preview(request: PromptPreviewRequest): Promise<PromptPreviewResponse>
}

/**
 * 宿主工具注册表的结构切片。
 *
 * 0.3.0 删除了 `tools.resolve()` 与 `ResolvedToolSet`：工具可见集不再是一次异步
 * 解析出来的、需要 dispose 的资源，而是**每一步的同步快照** `ToolStep.capture(
 * tools, agent)`。本读面只需要那份「这一步会声明哪些条目」，所以镜像 `getAll`
 * 即可——`ToolStep.capture` 本身就是 `resolveToolList(tools.getAll(agent))`。
 */
interface HostTools {
  getAll(agent: object): readonly { readonly name: string }[]
}

/**
 * 宿主 `ToolStep` 的结构切片：本读面只把它原样递给装配。
 *
 * 宿主 tools 注册表按 `toolStep.agent === scope` 判定这份快照是不是本步的
 * （`packages/core/tools/src/index.ts:145-147`），是就用 `declarations`，否则回落到
 * `getAll(scope)`。两条路在原生 root 上等价，所以这里镜像出同样两项即可——
 * `ToolStep` 是类导出、非服务，本 bundle 不能运行期 import 宿主包（ADR-0001）。
 */
interface HostToolStep {
  /** 这份快照属于哪个 Agent；宿主用它和装配的 scope 对齐。 */
  readonly agent: object
  readonly declarations: readonly { readonly name: string }[]
}

/**
 * 宿主 `SystemPrompt.assemble` 的结构切片。
 *
 * `agent` 不能省：宿主侧多个 context provider 与 waterfall handler 直接判
 * `context.agent === undefined` 就跳过自己（先例
 * `vendor/packages/session/working-directory/src/index.ts:95` 的 provider 回空串、
 * `:98` 的 handler 直接 `return next()`）。少了这个字段，预览拿到的 ⑥ 运行时
 * context 会是**空文本**——那不是「这次没贡献」，是本仓没把宿主需要的东西递过去。
 * 真实回合里它由 `assembleContextFor(agent, signal)` 填（同形：`{ agent, scope: agent }`）。
 */
interface HostSystemPrompt {
  assemble(context: {
    readonly agent: object
    readonly scope: object
    readonly modelSelection: Readonly<HostModelSelection>
    /** 0.3.0 的座位：这一步声明的工具条目（取代已删除的 `toolSet`）。 */
    readonly toolStep: HostToolStep
    readonly signal: AbortSignal
  }): Promise<PromptPreviewAssembly>
}

/** 宿主 loader 的一行：只读生效 config 需要的那两个字段。 */
interface HostLoaderEntry {
  readonly options?: { readonly id?: unknown; readonly name?: unknown } | undefined
  readonly fiber?: { readonly effectiveConfig?: unknown } | undefined
}

/** 宿主 loader 服务。 */
interface HostLoader {
  entries(): Iterable<HostLoaderEntry>
}

/** `system-prompt` 行的模块名后缀：补丁里那一行就是它。 */
const SYSTEM_PROMPT_ROW_SUFFIX = 'dsh-system-prompt'

/**
 * 建一个读面。服务在**调用时**才从 context 读，所以这个工厂可以在
 * `applyUiHost` 里先建好、由后面的行补上服务，不需要挂载顺序。
 */
export function createPromptPreview(ctx: Context): PromptPreview {
  // #206: resolve the summon row's read-only ledger face at use time, with one
  // warning sink per preview row (same shape as the core row).
  const resolveObservations = createObservationResolver(ctx, (message) => ctx.logger.warn(message))
  return {
    async preview(request) {
      return previewOnce(ctx, request, resolveObservations)
    },
  }
}

async function previewOnce(
  ctx: Context,
  request: PromptPreviewRequest,
  resolveObservations: ObservationResolver,
): Promise<PromptPreviewResponse> {
  const signal = request.signal ?? new AbortController().signal
  throwIfAborted(signal)

  const control = ctx.get(AGENT_CONTROL_SERVICE) as
    | {
      composeSession(
        name: string,
        options?: Omit<ComposeSessionOptions, 'cwd'> & { readonly cwd?: string | null | undefined },
      ): Promise<ComposedAgentSession>
    }
    | undefined
  if (control === undefined) {
    return staticFallback(ctx, request, undefined, keyedMissing(
      'session',
      'diagnostic.preview.missing.noControlService',
      { service: AGENT_CONTROL_SERVICE },
      `${AGENT_CONTROL_SERVICE} 不可用：读面拿不到会话参数，也就没有本仓规划`,
    ))
  }

  let session: ComposedAgentSession
  try {
    // #206: read the failure ledger once for this request and hand the same
    // instant to chain resolution; an empty ledger contributes nothing.
    session = await control.composeSession(request.agentName, {
      cwd: request.cwd,
      ...(request.identity === undefined ? {} : { identity: request.identity }),
      ...previewObservation(resolveObservations),
    })
  } catch (error) {
    if (isAbortError(error)) throw error
    // 未知 agent / 未知三元身份是调用方的错，不是能力缺失：交给 wire 映射成 404。
    if (error instanceof UnknownAgentError || error instanceof ResourceNotFoundError) throw error
    if (error instanceof ChainExhaustedError) return chainExhausted(request, error)
    // ④ registry 读不到：空态 + 错误，绝不吞成 500。
    return emptyState(request, error)
  }
  throwIfAborted(signal)

  const plan = safePlan(ctx, session)
  const live = ctx.get(AGENT_LIVE_AGENTS_SERVICE) as LiveAgents | undefined
  const agent = live?.get(request.agentName)
  if (agent === undefined) {
    return staticFallback(ctx, request, plan, keyedMissing(
      'live-agent',
      'diagnostic.preview.missing.noLiveSession',
      { agentName: request.agentName },
      `"${request.agentName}" 当前没有活跃会话：只有 summon_agent 建出来的 Agent 才有名字可查`,
    ))
  }

  const agentCtx = contextOf(agent)
  if (agentCtx === undefined) {
    return staticFallback(ctx, request, plan, keyedMissing(
      'live-agent',
      'diagnostic.preview.missing.noScopedContext',
      { agentName: request.agentName },
      '这个 Agent 没有可读的 scoped context，取不到它自己的服务',
    ))
  }

  const selection = modelSelectionOf(agent)
  if (selection === undefined) {
    return staticFallback(ctx, request, plan, keyedMissing(
      'model-selection',
      'diagnostic.preview.missing.noModelSelection',
      { agentName: request.agentName },
      '宿主没有给出模型选择（agent.model.current() 为空），不替它编一个',
    ))
  }

  const tools = serviceOf<HostTools>(agentCtx, 'tools')
  if (tools === undefined) {
    return staticFallback(ctx, request, plan, keyedMissing(
      'tool-resolution',
      'diagnostic.preview.missing.noToolsService',
      { agentName: request.agentName },
      '这个 Agent 的 scope 上没有 tools 服务，工具可见集无从解析',
    ))
  }

  const systemPrompt = serviceOf<HostSystemPrompt>(agentCtx, 'systemPrompt')
  if (systemPrompt === undefined) {
    return staticFallback(ctx, request, plan, keyedMissing(
      'host-assembly',
      'diagnostic.preview.missing.noSystemPromptService',
      { agentName: request.agentName },
      '这个 Agent 的 scope 上没有 systemPrompt 服务，装配无从发生',
    ))
  }

  // 0.3.0: the step's tool surface is a SYNCHRONOUS snapshot, not a disposable
  // resolution. Capturing it can still throw (no available root for the Agent,
  // or one name offered by two definitions), and that is the same "cannot
  // resolve the tool surface" degradation tier the old `resolve()` failure was.
  let toolStep: HostToolStep
  try {
    toolStep = { agent, declarations: tools.getAll(agent) }
  } catch (error) {
    if (isAbortError(error)) throw error
    return staticFallback(ctx, request, plan, missing('tool-resolution', errorMessage(error)))
  }
  throwIfAborted(signal)

  let assembly: PromptPreviewAssembly
  try {
    // `agent` 必须传真实 Agent（与宿主 `assembleContextFor` 同形）：provider 与
    // waterfall handler 靠它取 session / 工作目录，缺了它们会静默跳过自己。
    assembly = await systemPrompt.assemble({ agent, scope: agent, modelSelection: selection, toolStep, signal })
  } catch (error) {
    if (isAbortError(error)) throw error
    // handler 是任意插件代码，它可以在回合之外抛；route 必须降级而不是冒 500。
    return staticFallback(ctx, request, plan, missing('host-assembly', errorMessage(error)))
  }
  throwIfAborted(signal)

  // 账本缺席与「账本空」是两个事实（清单第 11 项）：前者是读取通路断了，后者才是
  // 「本仓这次没注册节」。只有后者能用 NO_ATELIER_SECTIONS_NOTE。
  const ledger = ledgerOf(ctx, agentCtx)
  const maskNote = maskUnappliedNote(ctx)
  // 上面那次 `safePlan` 的结果这里复用：纯函数，同一个 session 只有一个答案。
  // 它决定本档是否再加一条缺口（清单第 13 项）。
  const response: PromptPreviewResponse = {
    cwd: request.cwd,
    scanId: request.scanId,
    assembledAt: new Date().toISOString(),
    assembly,
    ledger: ledger ?? [],
    // 投影在宿主侧发生（票 82/85）：投影函数在装配层，浏览器 chunk 按 import 矩阵
    // 读不到它，所以由这里把产物 + 账本折成分段视图，随回答一起送出。
    // 档位 ②③④ 走各自的降级构造函数，那里给的是**空骨架**（`emptyPromptSegments`）：
    // 没装配就没有分段，空骨架组内无段，UI 在降级档也不摆来源组，所以它不会被读成
    // 「装配了但这次没贡献」（那是另一种事实）。形状恒定是为了让消费方只按 `degraded`
    // 判档位，不必每处写 `?.segments ?? 空`。
    segments: buildPromptSegments(assembly, ledger ?? [], {
      // ③ 预设遮蔽：产物里看不见，只有读面能观测（先例：catalog.ts 的 readPresetMode）。
      // 观测失败时这里是 `undefined`，投影据此标 `opaque`（清单第 12 项）。
      presetComposed: presetComposedIn(ctx, agentCtx),
    }),
    ...plan.kind === 'planned' ? { plan: plan.plan } : {},
    sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS,
    notes: [
      freshnessNote(),
      // ADR-0009：账本只有自带账本的注册方写，所以空表不等于「这次没有节」。
      // 但那句只在账本**读到了**时才成立；读不到时说另一句（清单第 11 项）。
      ...ledger === undefined
        ? [NO_LEDGER_SERVICE_NOTE]
        : ledger.length === 0 ? [NO_ATELIER_SECTIONS_NOTE] : [],
      // R2 F1：掩码没能施加的 Agent 也要在这里说出来。summon 行对「已存在的
      // Agent」不抛错（抛错只会连带拿掉工具与监听器，那是更糟的静默），
      // 所以可读性必须由读面提供——只写 logger.error 不算可见。
      ...maskNote === undefined ? [] : [maskNote],
    ],
  }
  // 装配成功了，只有本仓规划算不出来：这不是 ②③④ 任何一档，给它自己的一档
  // （清单第 13 项）。`plan` 缺席原本只有「链耗尽」「服务缺席」两种解释，
  // 现在有第三种，而且必须是可读的第三种。
  if (plan.kind !== 'failed') return response
  return {
    ...response,
    degraded: {
      tier: 'plan-failed',
      reason: plan.reason,
      missing: [missing('plan', plan.reason)],
    },
  }
}

/** ② 链耗尽：引擎的 report 原样带出，装配没有发生。 */
function chainExhausted(request: PromptPreviewRequest, error: ChainExhaustedError): PromptPreviewResponse {
  const degradation: PromptPreviewDegradation = {
    tier: 'chain-exhausted',
    reason: error.message,
    report: error.report as ChainResolutionReport,
    missing: [keyedMissing(
      'session',
      'diagnostic.preview.missing.chainExhausted',
      { agentName: request.agentName },
      '链耗尽：没有选中的路由，就没有可装配的会话',
    )],
  }
  return {
    cwd: request.cwd,
    scanId: request.scanId,
    assembledAt: new Date().toISOString(),
    ledger: [],
    // ② 装配没有发生：给空骨架，让形状恒定（不是「7 条来源都没贡献」）。
    segments: emptyPromptSegments(),
    degraded: degradation,
    sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS,
    notes: [freshnessNote(), {
      message: '档位 ②：装配没有发生，因此没有 assembly；report 是链解析引擎的原样输出。',
      messageKey: 'diagnostic.preview.notes.tierChainExhausted',
    }],
  }
}

/** ④ registry 读不到：空态 + 错误。 */
function emptyState(request: PromptPreviewRequest, error: unknown): PromptPreviewResponse {
  return {
    cwd: request.cwd,
    scanId: request.scanId,
    assembledAt: new Date().toISOString(),
    ledger: [],
    segments: emptyPromptSegments(),
    degraded: {
      tier: 'empty',
      reason: errorMessage(error),
      missing: [keyedMissing(
        'session',
        'diagnostic.preview.missing.registryUnreadable',
        { agentName: request.agentName },
        'registry 读不到：连 agent 文档与模型链都取不到，没有可预览的对象',
      )],
    },
    sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS,
    notes: [freshnessNote(), {
      message: '档位 ④：空态。错误原文在 degraded.reason，未改写。',
      messageKey: 'diagnostic.preview.notes.tierEmpty',
    }],
  }
}

/**
 * ③ 静态回退：宿主面不可用，但本仓的规划不依赖宿主，仍然给。
 *
 * 能读到补丁合成后**已求值**的 `system-prompt` 行 config 就给 `staticConfig`；
 * 读不到就逐项说读不到——`entry.options.config` 还带着未求值的 `!!js` 表达式，
 * 拿它充当生效值就是在撒谎。
 */
function staticFallback(
  ctx: Context,
  request: PromptPreviewRequest,
  plan: PlanAttempt | undefined,
  first: PromptPreviewMissing,
): PromptPreviewResponse {
  const missingItems: PromptPreviewMissing[] = [first]
  const staticConfig = readStaticConfig(ctx)
  if (staticConfig === undefined) {
    missingItems.push(keyedMissing(
      'host-config',
      'diagnostic.preview.missing.noEffectiveConfig',
      {},
      '拿不到有效 config：loader 上没有 system-prompt 行，或那一行的 fiber 还没激活（未求值的 options.config 不算生效值）',
    ))
  }
  return {
    cwd: request.cwd,
    scanId: request.scanId,
    assembledAt: new Date().toISOString(),
    ...staticConfig === undefined ? {} : { staticConfig },
    ledger: [],
    segments: emptyPromptSegments(),
    // 档位 ③ 的规划：算出来了就给（本仓规划不依赖宿主），抛了就在 missing 里说，
    // `undefined` 表示连 session 都没有（第一项缺口已经说了），没有规划可算。
    ...plan?.kind === 'planned' ? { plan: plan.plan } : {},
    degraded: {
      tier: 'static',
      reason: first.reason,
      // 档位 ③ 的 `reason` 就是第一条缺口的原文，所以键与参数也随它走：渲染侧
      // 拿到的是同一条事实的两个面，不是两次独立判断。
      ...(first.messageKey === undefined ? {} : { messageKey: first.messageKey }),
      ...(first.params === undefined ? {} : { params: first.params }),
      missing: missingItems,
    },
    sideEffects: PROMPT_PREVIEW_SIDE_EFFECTS,
    notes: [
      freshnessNote(),
      {
        message: '档位 ③：这不是宿主装配结果——没有跑 assemble()，没有 waterfall，也没有工具声明。',
        messageKey: 'diagnostic.preview.notes.tierStatic',
      },
      ...staticConfig === undefined ? [] : [STATIC_CONFIG_SOURCE_NOTE],
    ],
  }
}

/**
 * 读补丁合成后的 `system-prompt` 行生效 config；一条都读不到时返回 `undefined`。
 *
 * 形状照 .vendor 里的源码钉：`Loader extends EntryTree`，`entries()` 是生成器
 * （`vendor/loader/src/config/tree.ts:64-70`）；`Entry.options` 是 `{id,name,config,…}`
 * （`config/entry.ts:10-23`），`Entry.fiber?: Fiber`（`:47`）；`fiber.effectiveConfig`
 * 是 `_effectiveConfig` 的 getter（`vendor/cordis/src/fiber.ts:664-666`），**未激活前
 * 是 undefined**，所以这里逐行判 undefined，不做「取不到就用原文」的兜底。
 * `ctx.get('loader')`：loader 提供在根 context 上，而 `ctx.get` 沿 scope 链上溯到
 * 根，所以 ui-host 行自己的 ctx（未必是根）照样读得到。cordis 4.2 删掉了旧的
 * `ctx.root` 属性（改为静态 symbol `Context.root`），但那从来不是必需的：服务查找
 * 本身就是链式解析，`ctx.get` 已经是根可见的入口。
 *
 * 验证口径：`@deepseek-ai/cordis-plugin-loader` 不是本仓 devDependency（bundle 不能
 * 依赖宿主包），所以这条路径用结构 fixture 验（`test/host-prompt-preview.test.ts`
 * 的「有效 config 口径」两条）：一条证明没有 effectiveConfig 时不给 staticConfig、
 * 且未求值的 options.config 不会漏进返回值；一条证明有 effectiveConfig 时只挑
 * system-prompt 那一行。真机上读不到就走 `host-config` 缺口，绝不拿原文顶替。
 */
function readStaticConfig(ctx: Context): readonly PromptPreviewStaticRow[] | undefined {
  const loader = ctx.get('loader') as HostLoader | undefined
  if (loader === undefined || typeof loader.entries !== 'function') return undefined
  const rows: PromptPreviewStaticRow[] = []
  let index = 0
  for (const entry of loader.entries()) {
    index += 1
    const name = entry.options?.name
    if (typeof name !== 'string' || !name.endsWith(SYSTEM_PROMPT_ROW_SUFFIX)) continue
    const config = entry.fiber?.effectiveConfig
    if (config === undefined) continue
    const id = entry.options?.id
    rows.push({ id: typeof id === 'string' ? id : String(index), name, config })
  }
  return rows.length === 0 ? undefined : rows
}

/**
 * 该 Agent 的 scope 上有没有 preset 在 compose（票 82 §2 ③）。
 *
 * 宿主 `agentPresets.composedPreset(ctx)` 是唯一口径（先例：
 * `src/dsh/host/catalog.ts` 的 readPresetMode）。
 *
 * ## 三态，不是两态（清单第 12 项）
 *
 * 返回 `boolean | undefined`：`undefined` 是**观测失败**，不是「没有」。
 * 原来它返回 `false`，而 `false` 在投影侧的含义是「没观测到 preset 在 compose」
 * → 不标 `shadowedBy`，等于用「未记录」冒充「没有」，违反 ADR-0009 的
 * 「遮蔽关系看不见就说不看不见，不猜」。
 *
 * 边界（#129 裁决时定下的）：**只有「抛错」映射成 `undefined`**。方法返回
 * 非字符串（`undefined` / 数字 / 空串）仍算「观测到了，结论是没有 preset」——
 * 宿主没抛错就是给出了答案，把它也算成「不知道」会把 `test/host-prompt-preview`
 * 的「没有 preset 在 compose：不标遮蔽」那条一起打红，而那条钉的是另一件事。
 *
 * 服务不在场时返回 `false` 而不是 `undefined`：没有 `agentPresets` 面意味着
 * 这个部署根本没有 preset 这一层，不是「读失败」。
 */
function presetComposedIn(ctx: Context, agentCtx: object): boolean | undefined {
  const candidate: unknown = ctx.get('agentPresets')
  if (typeof candidate !== 'object' || candidate === null) return false
  const composedPreset = (candidate as { composedPreset?: unknown }).composedPreset
  if (typeof composedPreset !== 'function') return false
  try {
    const mode: unknown = composedPreset.call(candidate, agentCtx)
    return typeof mode === 'string' && mode !== ''
  } catch {
    // 观测失败：遮蔽关系看不见，不等于没发生。
    return undefined
  }
}

/**
 * 注册侧账本：与 sink 写入时用的同一个 scope 键（Agent 的 scoped context）。
 *
 * 返回 `undefined` 表示**账本服务没挂载**，与「账本读到了、但是空的」是两件事
 * （清单第 11 项）。原来两者都折成 `[]`，于是「读不到账本」被渲染成「本仓没注册
 * 任何节」——前者说明读取通路断了（装配行与读面是两个 bundle row，漏挂一行完全
 * 可能），后者说明装配配置错了。把这两个结论混成一个是在撒谎。
 */
function ledgerOf(ctx: Context, agentCtx: object): readonly PromptPreviewLedgerEntry[] | undefined {
  const ledger = ctx.get(PROMPT_LEDGER_SERVICE) as { of(scope: object): readonly PromptPreviewLedgerEntry[] } | undefined
  if (ledger === undefined) return undefined
  return ledger.of(agentCtx)
}

/**
 * 本仓规划的结果：算出来了 / 真的抛了。
 *
 * 两态而不是 `AssemblyPlan | undefined`（清单第 13 项）：`undefined` 在消费侧
 * 无法区分「没有可算的规划」与「算的时候炸了」，而后者是 bug、必须说出来。
 * 「不该毁掉一次预览」是对的，但「不毁掉」不等于「不说」。
 */
type PlanAttempt =
  | { readonly kind: 'planned'; readonly plan: AssemblyPlan }
  | { readonly kind: 'failed'; readonly reason: string }

/**
 * 本仓规划：**优先问装配服务**，与注册走同一份 `plan()`。
 *
 * 为什么不能自己再算一遍：装配行可以带 `AssemblyServiceOptions.config`（节序覆盖），
 * 那会让 `planAssembly(session, config)` 与本仓直算的结果不同。预览若自己算，
 * 就会展示一份「注册时并不生效」的规划——两处口径必须同源。
 *
 * 服务不在（没有装配行）时才回落到直算：那时没有 config 可覆盖，直算与注册一致。
 * 两条路径**任一**抛错都返回 `failed`：规划是纯函数，抛错说明有真 bug，
 * 而预览仍要继续（其余证据面都是真的），只是把这件事说出来。
 */
function safePlan(ctx: Context, session: ComposedAgentSession): PlanAttempt {
  const service = ctx.get(AGENT_ASSEMBLY_SERVICE) as { plan?: unknown } | undefined
  if (service !== undefined && typeof service.plan === 'function') {
    try {
      return { kind: 'planned', plan: (service.plan as (value: unknown) => AssemblyPlan)(session) }
    } catch (error) {
      return { kind: 'failed', reason: errorMessage(error) }
    }
  }
  try {
    return { kind: 'planned', plan: planAssembly(session as unknown as AssemblySession) }
  } catch (error) {
    return { kind: 'failed', reason: errorMessage(error) }
  }
}

function contextOf(agent: HostLiveAgent): Context | undefined {
  const candidate: unknown = agent.ctx
  if (typeof candidate !== 'object' || candidate === null) return undefined
  return typeof (candidate as { get?: unknown }).get === 'function' ? candidate as Context : undefined
}

function modelSelectionOf(agent: HostLiveAgent): Readonly<HostModelSelection> | undefined {
  const current = agent.model?.current
  if (typeof current !== 'function') return undefined
  const selection: unknown = current.call(agent.model)
  if (typeof selection !== 'object' || selection === null) return undefined
  const { provider, model } = selection as { provider?: unknown; model?: unknown }
  if (typeof provider !== 'string' || typeof model !== 'string') return undefined
  return selection as Readonly<HostModelSelection>
}

function serviceOf<T>(ctx: Context, name: string): T | undefined {
  const candidate: unknown = ctx.get(name)
  if (typeof candidate !== 'object' || candidate === null) return undefined
  return candidate as T
}

/**
 * 一条缺口，**没有**键：`reason` 是任意错误串（`errorMessage(error)`），
 * 没有稳定骨架可表达，闭集里也没有对应槽位。
 *
 * 文案参数叫 `reason` 而不是 `message`：守卫按本地函数的参数名判输出位，
 * 叫 `message` 会让每个调用点都进计数（凭空抬高基线）。
 */
function missing(item: PromptPreviewMissingItem, reason: string): PromptPreviewMissing {
  return { item, reason }
}

/**
 * 一条缺口，带键：文案、键、参数在这里一次成形。
 *
 * 九条有稳定骨架的缺口走这里，两条 `errorMessage(error)` 走 {@link missing}。
 * 两者都保留 `reason`，所以渲染侧在键缺失时永远能退回原文（ADR-0010 第 2 条）。
 */
function keyedMissing(
  item: PromptPreviewMissingItem,
  messageKey: PreviewMissingKey,
  params: DiagnosticParams,
  reason: string,
): PromptPreviewMissing {
  return { item, reason, messageKey, params }
}

/**
 * 账本为空时那条说明。
 *
 * 抽成模块常量而不是内联在条件展开里：`as const` 会让 `messageKey` 的值变成
 * `AsExpression`，而守卫的「伴生键豁免」只认非空**字符串字面量**——加了
 * `as const` 反而不被豁免（#109 rebase 实测）。带类型标注的常量两全：
 * 类型对得上，字面量还在。
 */
const NO_ATELIER_SECTIONS_NOTE: PromptPreviewNote = {
  message: '本次装配的 scope 上没有本仓注册的节：产物里的节来自别的插件，它们不写本仓账本，因此不归因。',
  messageKey: 'diagnostic.preview.notes.noAtelierSections',
}

/**
 * 掩码没能施加的那条说明（R2 F1 的读侧；R5 F1 修成**行级**）。
 *
 * ## 为什么它必须存在
 *
 * summon 行对「已经存在的 Agent」不抛错——把行加载失败并不能撤销一个已存在的
 * Agent，只会连带拿掉 `summon_agent` 与 `agent/created` 监听器，那是 R2 实测到
 * 的更糟的静默 fail-open。于是那条路径把失败记进 `AGENT_SUMMON_HEALTH_SERVICE`，
 * 由这里呈现。只写 `logger.error` 不算「可见」，这条 note 才算。
 *
 * ## 为什么读 `all()` 而不是按本 Agent 的 id 查
 *
 * R5 实测的 bug：两个键空间按构造不相交。健康表只对**非 reserved** Agent 写，键是
 * 宿主 `agent.id`；活表只对 **reserved** 子 Agent 写，键是 atelier 的 `agentName`。
 * 而这里拿到的是 `live.get(agentName)` 那个 Agent 的 id——它必然是 reserved 的，
 * 而 reserved 的掩码失败是**抛错**、根本不写表。所以按 id 查永远查不到，真实接线
 * 里这条 note 一次都不会出现。
 *
 * 改成行级读 `all()`：非 reserved Agent 的掩码失败本来就是「这个部署里有些宿主
 * Agent 没被掩码」这一件事，而它们没有 atelier 名字（不是本仓的专家），所以措辞
 * 说的是**部署**而不是「这个专家」。代价是这条说明对每一次预览都出现——那是对的：
 * 只要还有没被掩码的 Agent，这个事实就一直成立。
 *
 * 表不在场（summon 行没挂）时返回 `undefined`：没有表就没有记录，不能把
 * 「没记录」说成「没失败」——但也不能反过来说失败过，所以什么都不说。
 */
function maskUnappliedNote(ctx: Context): PromptPreviewNote | undefined {
  const health = ctx.get(AGENT_SUMMON_HEALTH_SERVICE) as SummonHealth | undefined
  const failures = health?.all() ?? []
  if (failures.length === 0) return undefined
  // 只列 id 与原因：这些 Agent 没有 atelier 名字，编一个会更糟。
  const affected = failures.map((failure) => failure.agentId + '（' + failure.reason + '）').join('；')
  return {
    message: '这个部署里有 ' + String(failures.length) + ' 个已存在的宿主 Agent 没能施加工具掩码：' + affected + '。它们仍能用原生 subagent 入口，本仓的深度护栏对它们是空的。已存在的 Agent 无法靠「创建失败」拦下，所以只记录不打断；这条说明是那份记录，只要还有这样的 Agent 就会一直出现。',
    messageKey: 'diagnostic.preview.notes.summonMaskUnapplied',
    params: { count: failures.length, affected },
  }
}

/**
 * 账本服务**没挂载**时那条说明（清单第 11 项）。
 *
 * 与 {@link NO_ATELIER_SECTIONS_NOTE} 互斥：那句说「读到了，本仓没注册节」，
 * 这句说「读不到账本，所以不判断」。把两者混成一句就是拿「未记录」冒充「没有」。
 * 抽成常量的理由同上（`as const` 会破坏守卫的伴生键豁免）。
 */
const NO_LEDGER_SERVICE_NOTE: PromptPreviewNote = {
  message: '账本服务没有挂载：本仓的分段归因读不到，所以这里不判断「有没有本仓注册的节」。装配行与读面是两个 bundle row，漏挂一行就会这样。',
  messageKey: 'diagnostic.preview.notes.noPromptLedger',
}

/** 档位 ③ 能读到生效 config 时那条来源说明；理由同 {@link NO_ATELIER_SECTIONS_NOTE}。 */
const STATIC_CONFIG_SOURCE_NOTE: PromptPreviewNote = {
  message: 'staticConfig 来自宿主 loader 的 fiber.effectiveConfig（补丁合成后、!!js 已求值）。',
  messageKey: 'diagnostic.preview.notes.staticConfigSource',
}

/** 新鲜度口径：只有装配时刻与 scanId，没有 mtime。 */
function freshnessNote(): PromptPreviewNote {
  return {
    message: '新鲜度：只带装配时刻（assembledAt）与本次请求的 scanId；本仓没有文档 mtime 的数据源，因此不提供 mtime，也不假装文档是新的。',
    messageKey: 'diagnostic.preview.notes.freshness',
  }
}

/**
 * 一次预览要带给 `composeSession` 的观测选项（#206）。
 *
 * 与 summon 工具同一规则：台账里没有路由时不传 `observations` / `now`，报告的
 * 形状保持 R2 之前的样子；服务缺席、形状漂移或读取失败（resolver 已 warn 一次）
 * 同样按「没有观测」处理，不影响预览的降级档与错误映射。观测折叠与解析共用
 * `observedAt`，不出现「读一次台账、用另一个时钟判窗口」的分叉。
 */
function previewObservation(resolve: ObservationResolver): Pick<ComposeSessionOptions, 'observations' | 'now'> {
  const resolution = resolve()
  if (resolution === undefined) return {}
  if ('state' in resolution && resolution.state === 'error') return {}
  if (resolution.observations.routes.length === 0) return {}
  return { observations: resolution.observations, now: resolution.observedAt }
}
