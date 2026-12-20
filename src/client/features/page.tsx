/**
 * 智能体工作区（票 05；票 37 接入工作空间范围；票 #155 视图条目化）。
 *
 * 布局：usePaneLayout + PaneSplitter 双栏——
 *   左 = 懒加载 ListChunk.AgentListView（同样的 loading / 失败 / 重试处理）
 *   右 = 选中 agent 时的编辑器 chrome（名称 / 路径 / 来源标签 / 关闭 / 保存全部 /
 *        全部回退 / plan 预览 chips / 保存状态）+ EditorMount；未选中时占位提示。
 *   容器宽度放不下两侧最小宽度时（styles.css 的 `@container pane`）切单栏：
 *        列表隐藏、编辑器独占主视图；JS 不再参与该决策。
 *   头部 = 题头行（标题 + 工作空间选择器）+ 页签行（SegmentedTabs，来自视图条目
 *        元数据）+ 状态 / 刷新目录；四个内置视图经 `agentAtelier.views` 子槽渲染、
 *        全部保持挂载（hidden 切换），选中 agent、草稿与滚动位置不丢。
 *
 * 数据流：页面持有本组件作用域内的一个 createHttpControlClient() 实例（由壳传入）；
 *   onSelect → compose(agentName, {cwd}) → ComposedAgentDocument；
 *   drafts 按「工作空间 + agent」分桶（Record<scopeKey, Record<agentName, Record<blockId, string>>>），
 *   草稿文本与块原文一致时清除（不打扰编辑器，仅记账）。
 *
 * 票 #155 边界：本组件仍是纯 props 主页面，持有 snapshot / drafts / save / reports /
 *   focus 回调等共享状态；它通过 React 上下文把纯 props 切片提供给四个条目薄组件，
 *   并只经 `renderViews` 回调渲染子槽（不接触宿主 renderer，也不把宿主细节带进视图）。
 *
 * 保存流程（票面验收：写操作必须经 /plan 预览 + /commit）：
 *   drafts → DocumentEdit[]（kind: 'setBlockText'）→ plan(agentName, edits, {cwd})
 *   → 有 rejections：展示且不 commit；有 entries：chips 预览 → 「确认写入」
 *   → commit(edits, {cwd}) → WriteReport 进操作历史 → 成功后重新 compose 并清掉已提交块草稿。
 *   块级保存 / 回退走同一条管线（仅该块 edit / 仅清该块草稿）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ControlClientError, abortError, errorMessage, isAbortError } from '../../control/client-errors.ts'
import { routeFocusRequest } from '../ui-core/panel-focus.ts'
import { REGISTRY_WRITE_BUSY, createRegistryWriter } from '../ui-core/registry-writes.ts'
import { previewHandlerOf } from '../ui-core/preview-request.ts'
import { registryViewHandlerOf } from '../ui-core/registry-view-request.ts'
import { nsClass } from '../ui-core/class-names.ts'
import { selectSnapshot } from '../ui-core/selectors.ts'
import { PanelHeader } from '../ui-react/panel-header.tsx'
import { usePaneLayout } from '../ui-react/pane.tsx'
import { workspaceChoiceLabel } from '../ui-react/workspace-select.tsx'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { ViewRuntimeProvider } from './view-runtime.tsx'
import {
  USER_CHOICE,
  choiceKey,
  cwdOf,
  listStatusOf,
  scopeNoticeOf,
  workspaceChoiceOf,
  writeRemembered,
} from '../ui-core/workspace-scope.ts'

import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AtelierView, AtelierViewsOwner } from '../../dsh/client/slot-contracts.ts'
import type {
  ControlClient,
  ComposedAgentDocument,
  ControlSnapshot,
  DocumentEdit,
  RegistryEdit,
  WriteReport,
} from '../../control/index.ts'
import type {
  PanelFocus,
  PromptPreviewHandler,
  RegistryDestination,
  RegistryViewHandler,
  RegistryWriteOutcome,
} from '../../dsh/client/chunk-contracts.ts'
import type { FocusPending } from '../ui-core/panel-focus.ts'
import type { HistoryEntry } from './operation-history.tsx'
import type { ReloadState } from '../ui-core/panel-types.ts'
import type { ScopeNotice, WorkspaceChoice, WorkspaceListLike, WorkspaceRow } from '../ui-core/workspace-scope.ts'
import type { DocState, SaveState } from './editor-parts.tsx'
import type { ViewRuntime } from './view-runtime.tsx'
import type { ReactNode } from 'react'

export interface AgentsWorkspaceProps {
  /** 页面持有的控制面客户端实例（快照取自壳；compose/plan/commit/invalidate 走这里）。 */
  readonly client: ControlClient
  /** 壳快照状态机就绪后的初始快照；刷新目录后会本地替换。 */
  readonly initialSnapshot: ControlSnapshot
  /** 壳推导的初始范围（票 37）：决定首次快照用的 cwd。 */
  readonly initialChoice: WorkspaceChoice
  /** 首帧推导时发现「记住的工作空间已不存在」：头部说明这次是被迫重选。 */
  readonly initialNotice?: ScopeNotice | undefined
  /** 宿主工作空间列表的快照选择函数（壳经 `PropsRuntime<'main'>` 的 `useWorkspaces` 下传）；返回缺失即「列表不可用」。 */
  readonly useWorkspaces: SnapshotSelectorHook<WorkspaceListLike>
  /** 记住范围选择的存储面（壳从 `sessionStorage` 取得后下传）；缺席时不记住。 */
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'> | undefined
  /** 当前视图元数据（壳经 `useViews` 快照下传）；页签顺序即条目账本顺序。 */
  readonly views: readonly AtelierView[]
  /** 渲染 `agentAtelier.views` 子槽的全部条目（壳把宿主 `renderSlot` 绑定成回调下传）。 */
  renderViews(owner: AtelierViewsOwner): ReactNode
  /** 首帧视图 id；缺省智能体（壳不传，测试 / 嵌入方可渲染指定视图）。 */
  readonly initialTab?: string | undefined
}

/** 一个工作空间内部的状态：选中项与草稿（切回时原样还原）。 */
interface ScopeLocalState {
  readonly selected: string | null
  readonly drafts: Record<string, Record<string, string>>
}

/** 页面唯一 reload 管线的一次调用（刷新 / 切空间 / 写后回读）。 */
interface ReloadSnapshotOptions {
  readonly cwd: string | undefined
  readonly signal?: AbortSignal | undefined
  readonly invalidate: boolean
  readonly recompose: boolean
}

const EMPTY_DRAFTS: Readonly<Record<string, string>> = Object.freeze({})
const EMPTY_LOCAL_STATE: ScopeLocalState = Object.freeze({ selected: null, drafts: {} })

export function AgentsWorkspace(props: AgentsWorkspaceProps): ReactNode {
  const { client } = props
  const { t } = useTranslator()
  const containerRef = useRef<HTMLDivElement | null>(null)

  /* ── 范围（票 37）：选择器当前值 + 宿主列表 ── */
  const [choice, setChoice] = useState<WorkspaceChoice>(props.initialChoice)
  // 宿主标准 hooks 的订阅面经 props 传下来（纯 props 组件不直接读宿主）；列表缺席即列表不可用。
  const workspaces = props.useWorkspaces(selectSnapshot)
  const rows = useMemo<readonly WorkspaceRow[]>(
    () => (Array.isArray(workspaces?.items) ? workspaces.items : []),
    [workspaces],
  )
  const listStatus = listStatusOf(workspaces)
  const choices = useMemo<readonly WorkspaceChoice[]>(
    () => [USER_CHOICE, ...rows.map(workspaceChoiceOf)],
    [rows],
  )
  const scopeKey = choiceKey(choice)
  const cwd = cwdOf(choice)

  /* ── 快照（壳的初始快照作种子；刷新目录 / 切换范围后本地替换） ── */
  const [snapshot, setSnapshot] = useState(props.initialSnapshot)
  // 产生当前快照的 cwd：切换后新快照到达前，旧 scope 不能拿来判断「已回退」。
  const [snapshotCwd, setSnapshotCwd] = useState<string | undefined>(() => cwdOf(props.initialChoice))
  // 「上次记住的工作空间已不存在」只在用户自己重选之前挂着。
  const [bootNotice, setBootNotice] = useState<ScopeNotice | undefined>(props.initialNotice)
  const scopeNotice = scopeNoticeOf({
    choice,
    listStatus,
    scope: snapshot.scope,
    scopeSettled: snapshotCwd === cwd,
  }) ?? bootNotice

  /* ── 选中与文档（按工作空间分桶） ── */
  const [localStates, setLocalStates] = useState<Record<string, ScopeLocalState>>({})
  const local = localStates[scopeKey] ?? EMPTY_LOCAL_STATE
  const selected = local.selected
  const drafts = local.drafts
  const [doc, setDoc] = useState<ComposedAgentDocument | null>(null)
  const [docState, setDocState] = useState<DocState>('idle')
  const [docError, setDocError] = useState('')
  const [composeAttempt, setComposeAttempt] = useState(0)

  /* ── 保存流程 ── */
  const [save, setSave] = useState<SaveState>({ status: 'idle' })
  const [reports, setReports] = useState<HistoryEntry[]>([])
  const [reload, setReload] = useState<ReloadState>({ status: 'idle' })
  const [registryWriteBusy, setRegistryWriteBusy] = useState(false)
  const [advisorOpen, setAdvisorOpen] = useState(false)
  /* 当前视图 id（字符串）：内置条目与第三方条目共用同一 owner 契约；全部保持挂载。 */
  const [activeViewId, setActiveViewId] = useState<string>(props.initialTab ?? 'agents')
  /* 跨页聚焦：只有目的页的视图收到 focus，避免两页重复消费同一个目标。 */
  const [pendingFocus, setPendingFocus] = useState<FocusPending | null>(null)

  const updateLocal = (updater: (state: ScopeLocalState) => ScopeLocalState): void => {
    setLocalStates((prev) => {
      const current = prev[scopeKey] ?? EMPTY_LOCAL_STATE
      const next = updater(current)
      return next === current ? prev : { ...prev, [scopeKey]: next }
    })
  }

  // 写路径 / 刷新目录是事件驱动的异步操作：卸载时中止在途请求。
  const writeAbortRef = useRef<AbortController | null>(null)
  const reloadAbortRef = useRef<AbortController | null>(null)
  const registryWriteAbortRef = useRef<AbortController | null>(null)

  /** 中止在途 registry 写；写与刷新 / 切空间共用这一个取消点。 */
  const abortRegistryWrite = (): void => {
    registryWriteAbortRef.current?.abort()
  }

  useEffect(() => () => {
    writeAbortRef.current?.abort()
    reloadAbortRef.current?.abort()
    abortRegistryWrite()
  }, [])

  // compose：随选中 / 范围变化；重跑（换 agent / 重试 / 刷新后 recompose）即中止上一次。
  useEffect(() => {
    if (selected === null) {
      setDoc(null)
      setDocState('idle')
      return
    }
    const controller = new AbortController()
    setDocState('loading')
    client.compose(selected, { signal: controller.signal, cwd })
      .then((next) => {
        if (controller.signal.aborted) return
        setDoc(next)
        setDocState('ready')
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        setDocState('error')
        setDocError(errorMessage(error))
      })
    return () => controller.abort()
  }, [client, selected, composeAttempt, cwd])

  const pane = usePaneLayout(containerRef)

  const draftsForAgent = selected !== null ? (drafts[selected] ?? EMPTY_DRAFTS) : EMPTY_DRAFTS
  const dirtyCount = Object.keys(draftsForAgent).length
  const saveBusy = save.status === 'planning' || save.status === 'committing'

  /* ── 选中 / 草稿 ── */

  const handleSelect = (name: string | null): void => {
    if (name === '' || name === selected) return
    // 换 agent：草稿按 workspace + agent 分桶保留，未确认的 plan 作废。
    updateLocal((state) => ({ ...state, selected: name }))
    setSave({ status: 'idle' })
  }

  const handleDraftText = (blockId: string, text: string): void => {
    if (selected === null) return
    const sourceBlock = doc?.blocks.find((block) => block.id === blockId)
    updateLocal((state) => {
      const agentDrafts = state.drafts[selected] ?? {}
      const next = { ...agentDrafts }
      // 与块原文一致即清草稿（不算未保存改动）。
      if (sourceBlock !== undefined && text === sourceBlock.text) delete next[blockId]
      else next[blockId] = text
      return { ...state, drafts: { ...state.drafts, [selected]: next } }
    })
    // 草稿变化使未确认的 plan 失效（提交中的不折腾，成功路径会自行收尾）。
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  /* ── 页签 / 聚焦通道（票 60） ── */

  /** 手动切视图：作废未消费的跳转目标，避免回到旧页后再误跳。 */
  const handleViewChange = (next: string): void => {
    setActiveViewId(next)
    setPendingFocus(null)
  }

  /**
   * 跨页跳转的唯一入口（三条方向都走它）：按目标种类选目的页签并挂起目标。
   * 智能体目标由页面自己消费（选中即落点，目标不在列表时只切页不假装选中）；
   * 模型 / 别名目标交给目的页，由页内定位（必要时切合并空间）后调
   * onFocusConsumed 清空。
   */
  const handleFocusRequest = (focus: PanelFocus, destination?: RegistryDestination): void => {
    const outcome = routeFocusRequest(focus, destination, snapshot)
    setActiveViewId(outcome.tab)
    if (outcome.selection !== null) handleSelect(outcome.selection)
    setPendingFocus(outcome.pending)
  }

  const handleFocusConsumed = (): void => setPendingFocus(null)

  /**
   * 别名详情的链诊断（票 64）：复用 /agent-atelier/chain 读面（票 58），不新开
   * 路由、不重跑解析；cwd 跟随当前工作空间，signal 让页内切换中止在途请求。
   */
  const handleChainReport = useCallback(
    (agentName: string, signal?: AbortSignal) => client.chainReport(agentName, { cwd, signal }),
    [client, cwd],
  )

  /**
   * 系统提示词预览（票 85）：宿主读面的一次按需调用，cwd 跟随当前工作空间。
   *
   * 面板只渲染**已经投影好的**分段视图：投影在宿主侧完成（`buildPromptSegments`
   * 在 `src/assembly/`，主壳按 import 矩阵读不到它），这里只负责把回答递过去，
   * 不重跑装配、不重跑层合并。
   */
  const handlePreviewRequest = useMemo<PromptPreviewHandler | undefined>(
    () => previewHandlerOf(client, cwd),
    [client, cwd],
  )

  /** 模型关联的关系投影读面：cwd 跟随当前工作空间，signal 让切换查询中止旧请求。 */
  const handleRegistryView = useMemo<RegistryViewHandler | undefined>(
    () => registryViewHandlerOf(client, cwd),
    [client, cwd],
  )

  /* ── 保存流程：drafts → edits → /plan → 预览 → /commit ── */

  const runPlan = (edits: readonly DocumentEdit[]): void => {
    if (selected === null) return
    writeAbortRef.current?.abort()
    const controller = new AbortController()
    writeAbortRef.current = controller
    setSave({ status: 'planning' })
    client.plan(selected, edits, { signal: controller.signal, cwd })
      .then((plan) => {
        if (!controller.signal.aborted) setSave({ status: 'planned', plan, edits })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        setSave({ status: 'failed', message: errorMessage(error) })
      })
  }

  const handleSaveAll = (): void => {
    if (selected === null || doc === null) return
    const agentDrafts = drafts[selected] ?? {}
    const edits: DocumentEdit[] = []
    for (const block of doc.blocks) {
      const text = agentDrafts[block.id]
      if (text !== undefined && text !== block.text) {
        edits.push({ kind: 'setBlockText', agentName: selected, blockId: block.id, text })
      }
    }
    if (edits.length > 0) runPlan(edits)
  }

  // 块级保存：同一条 plan/commit 管线，只提交该块。
  const handleSaveBlock = (blockId: string): void => {
    if (selected === null || doc === null) return
    const block = doc.blocks.find((b) => b.id === blockId)
    const text = drafts[selected]?.[blockId]
    if (block === undefined || text === undefined || text === block.text) return
    runPlan([{ kind: 'setBlockText', agentName: selected, blockId: block.id, text }])
  }

  // 块级回退：只清该块草稿，编辑器经 sync 对账回已保存文本。
  const handleRevertBlock = (blockId: string): void => {
    if (selected === null) return
    updateLocal((state) => {
      const current = state.drafts[selected]
      if (current === undefined || !(blockId in current)) return state
      const next = { ...current }
      delete next[blockId]
      return { ...state, drafts: { ...state.drafts, [selected]: next } }
    })
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  const handleRevertAll = (): void => {
    if (selected === null) return
    updateLocal((state) => {
      if (state.drafts[selected] === undefined) return state
      const draftsNext = { ...state.drafts }
      delete draftsNext[selected]
      return { ...state, drafts: draftsNext }
    })
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  const confirmCommit = (): void => {
    if (save.status !== 'planned' || save.plan.rejections.length > 0) return
    const { plan, edits } = save
    writeAbortRef.current?.abort()
    const controller = new AbortController()
    writeAbortRef.current = controller
    setSave({ status: 'committing', plan, edits })
    client.commit(edits, { signal: controller.signal, cwd })
      .then((report) => {
        if (controller.signal.aborted) return
        recordReport(report)
        // 成功后重新 compose（编辑器对账到已保存文本）并只清已提交块的草稿。
        clearCommittedDrafts(edits)
        setSave({ status: 'idle' })
        setComposeAttempt((a) => a + 1)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        // 适配层把「任一文件失败」表达为携带 report 的 ControlClientError，照常入账。
        const report = error instanceof ControlClientError ? error.report : undefined
        if (report !== undefined) recordReport(report)
        setSave({ status: 'failed', message: errorMessage(error) })
      })
  }

  const recordReport = (report: WriteReport): void => {
    setReports((prev) => [{ report, workspace: workspaceChoiceLabel(t, choice) }, ...prev])
  }

  const clearCommittedDrafts = (edits: readonly DocumentEdit[]): void => {
    if (selected === null) return
    updateLocal((state) => {
      const current = state.drafts[selected]
      if (current === undefined) return state
      const next = { ...current }
      for (const edit of edits) {
        if (edit.kind === 'setBlockText') delete next[edit.blockId]
      }
      return { ...state, drafts: { ...state.drafts, [selected]: next } }
    })
  }

  const handleCancelPlan = (): void => {
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  /* ── 刷新目录 / 切换范围 / 写后回读：同一条管线 ── */

  /**
   * 页面唯一的回读实现。刷新 / 切空间传 `invalidate: true`；registry 写绑定
   * 只读快照分支（`invalidate: false`）——/registry 已在宿主侧 invalidate。
   * 每次运行先中止上一次；调用方信号（写批次）也会中止本次。回读成功的新快照
   * 直接替换页面状态，所有已挂载视图看到的都是写后事实，不做二次合并。
   */
  const reloadSnapshot = useCallback((options: ReloadSnapshotOptions): Promise<ControlSnapshot> => {
    reloadAbortRef.current?.abort()
    const controller = new AbortController()
    reloadAbortRef.current = controller
    const release = linkAbort(options.signal, controller)
    setReload({ status: 'reloading' })
    const call = { signal: controller.signal, cwd: options.cwd }
    const started = options.invalidate ? client.invalidate(call) : Promise.resolve()
    return started
      .then(() => client.snapshot(call))
      .then((next) => {
        if (controller.signal.aborted) throw abortError()
        setSnapshot(next)
        setSnapshotCwd(options.cwd)
        setReload({ status: 'idle' })
        if (options.recompose) setComposeAttempt((attempt) => attempt + 1)
        return next
      })
      .catch((error: unknown) => {
        if (isAbortError(error) || controller.signal.aborted) {
          // 被更新的回读取代时不动 reload 状态（新回读已经置为 reloading）；
          // 真是本次被中止且没有后继时，清掉 reloading，避免永久转圈。
          if (reloadAbortRef.current === controller) setReload({ status: 'idle' })
          throw abortError()
        }
        setReload({ status: 'failed', message: errorMessage(error) })
        throw error
      })
      .finally(() => {
        release()
        if (reloadAbortRef.current === controller) reloadAbortRef.current = null
      })
  }, [client])

  /** 唯一写通道：一批在途、写后一次只读快照回读。 */
  const registryWriter = useMemo(
    () => createRegistryWriter({
      applyRegistryEdit: (edit, options) => client.applyRegistryEdit(edit, options),
      reloadAfterWrite: (options) => reloadSnapshot({
        cwd: options.cwd,
        signal: options.signal,
        invalidate: false,
        recompose: false,
      }),
    }),
    [client, reloadSnapshot],
  )

  /** registry 页拿到的写入口；写失败是数据，只有 abort 会 reject。 */
  const handleRegistryWrite = async (edits: readonly RegistryEdit[]): Promise<RegistryWriteOutcome> => {
    if (registryWriter.isBusy()) return REGISTRY_WRITE_BUSY
    abortRegistryWrite()
    const controller = new AbortController()
    registryWriteAbortRef.current = controller
    setRegistryWriteBusy(true)
    try {
      return await registryWriter.run(edits, { cwd, signal: controller.signal })
    } finally {
      if (registryWriteAbortRef.current === controller) registryWriteAbortRef.current = null
      setRegistryWriteBusy(false)
    }
  }

  const runReload = (nextCwd: string | undefined, onFailure?: () => void): void => {
    void reloadSnapshot({ cwd: nextCwd, invalidate: true, recompose: true }).catch((error: unknown) => {
      if (isAbortError(error)) return
      onFailure?.()
    })
  }

  const handleInvalidate = (): void => {
    // 刷新与在途 registry 写共用一条回读链：旧写的回读已无意义，先中止。
    abortRegistryWrite()
    runReload(cwd)
  }

  const handleSelectWorkspace = (next: WorkspaceChoice): void => {
    if (choiceKey(next) === scopeKey) return
    const previous = choice
    setChoice(next)
    writeRemembered(props.storage, next)
    setBootNotice(undefined)
    setSave({ status: 'idle' })
    // 旧 cwd 的在途写不再可信：先中止，再让新范围走同一条 reload。
    abortRegistryWrite()
    // 切换失败就把选择器退回原处：选择器显示的范围必须和屏幕上实际读到的范围一致。
    runReload(cwdOf(next), () => {
      setChoice(previous)
      writeRemembered(props.storage, previous)
    })
  }

  /* ── 渲染 ── */

  const workspaceTitle = workspaceChoiceLabel(t, choice)

  // 共享状态切片：主页面持有全部状态与回调，视图条目薄组件只拿 owner 与这份上下文。
  const runtime: ViewRuntime = {
    agents: {
      snapshot,
      selected,
      draftsForAgent,
      dirtyCount,
      doc,
      docState,
      docError,
      save,
      saveBusy,
      advisorOpen,
      onToggleAdvisor: () => setAdvisorOpen((open) => !open),
      workspaceTitle,
      pane: {
        listWidth: pane.listWidth,
        min: pane.minList,
        max: pane.maxListWidth,
        onResize: pane.setListWidth,
        onReset: pane.resetListWidth,
      },
      onSelect: handleSelect,
      onDraftText: handleDraftText,
      onSaveBlock: handleSaveBlock,
      onRevertBlock: handleRevertBlock,
      onSaveAll: handleSaveAll,
      onRevertAll: handleRevertAll,
      onCancelPlan: handleCancelPlan,
      onConfirmCommit: confirmCommit,
      onRetryCompose: () => setComposeAttempt((attempt) => attempt + 1),
    },
    models: {
      snapshot,
      focus: pendingFocus?.destination === 'models' ? pendingFocus.focus : null,
      onFocusConsumed: handleFocusConsumed,
      onRequestFocus: handleFocusRequest,
      onRegistryWrite: handleRegistryWrite,
      registryWriteBusy,
      onChainReport: handleChainReport,
      onRegistryView: handleRegistryView,
    },
    prompts: {
      snapshot,
      focus: pendingFocus?.destination === 'prompts' ? pendingFocus.focus : null,
      onFocusConsumed: handleFocusConsumed,
      onRequestFocus: handleFocusRequest,
      onRegistryWrite: handleRegistryWrite,
      registryWriteBusy,
      onChainReport: handleChainReport,
      onPreviewRequest: handlePreviewRequest,
    },
    history: {
      plan: save.status === 'planned' || save.status === 'committing' ? save.plan : null,
      reports,
    },
  }

  return (
    <ViewRuntimeProvider value={runtime}>
      <PanelHeader
        views={props.views}
        activeViewId={activeViewId}
        onViewChange={handleViewChange}
        reload={reload}
        onRefresh={handleInvalidate}
        scope={{ choice, choices, status: listStatus, notice: scopeNotice }}
        onSelectWorkspace={handleSelectWorkspace}
      />

      {/* 测量锚点放在始终可见的 wrapper：切到其它视图时 .agents-page 虽然 hidden，
          列表宽度仍按面板真实宽度夹取，切回来不会掉回最小值。 */}
      <div className={nsClass('panel-body')} ref={containerRef}>
        {props.renderViews({ activeViewId })}
      </div>
    </ViewRuntimeProvider>
  )
}

/* ── 小工具 ─────────────────────────────────────────────────────────── */

/** 把调用方信号挂到回读控制器上；返回解除监听的清理函数。 */
function linkAbort(signal: AbortSignal | undefined, controller: AbortController): () => void {
  if (signal === undefined) return () => {}
  if (signal.aborted) {
    controller.abort()
    return () => {}
  }
  const onAbort = (): void => controller.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  return () => signal.removeEventListener('abort', onAbort)
}
