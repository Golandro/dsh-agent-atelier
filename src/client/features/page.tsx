/**
 * 智能体工作区（票 05；票 37 接入工作空间范围）。
 *
 * 布局：usePaneLayout + PaneSplitter 双栏——
 *   左 = 懒加载 ListChunk.AgentListView（同样的 loading / 失败 / 重试处理）
 *   右 = 选中 agent 时的编辑器 chrome（名称 / 路径 / 来源标签 / 关闭 / 保存全部 /
 *        全部回退 / plan 预览 chips / 保存状态）+ EditorMount；未选中时占位提示。
 *   容器宽度放不下两侧最小宽度时（styles.css 的 `@container pane`）切单栏：
 *        列表隐藏、编辑器独占主视图；JS 不再参与该决策。
 *   头部 = 题头行（标题 + 工作空间选择器）+ 页签行（智能体 / 模型关联 / 系统提示词 /
 *        操作历史 + 状态 / 刷新目录）；四个视图都保持挂载（hidden 切换），选中 agent、
 *        草稿与滚动位置不丢。
 *
 * 数据流：页面持有本组件作用域内的一个 createHttpControlClient() 实例（由壳传入）；
 *   onSelect → compose(agentName, {cwd}) → ComposedAgentDocument；
 *   drafts 按「工作空间 + agent」分桶（Record<scopeKey, Record<agentName, Record<blockId, string>>>），
 *   草稿文本与块原文一致时清除（不打扰编辑器，仅记账）。
 *
 * 范围（票 37 / ADR-0007）：`choice` 决定每次调用的 cwd；用户全局 = 不传 cwd。
 *   切换 = invalidate → snapshot(新 cwd) → 重新 compose（与刷新目录同一条管线），
 *   选中与草稿按工作空间分开保存，切回还原。服务端回退（`snapshot.scope`）由头部
 *   提示与选择器警示态呈现，但只在快照与当前选择同代时判断——切换途中手里还是
 *   上一个范围的快照，拿它判「已回退」会报出与事实相反的警告。切换失败则退回原
 *   选择：选择器显示的范围必须与屏幕上实际读到的范围一致。
 *
 * 保存流程（票面验收：写操作必须经 /plan 预览 + /commit）：
 *   drafts → DocumentEdit[]（kind: 'setBlockText'）→ plan(agentName, edits, {cwd})
 *   → 有 rejections：展示且不 commit；有 entries：chips 预览 → 「确认写入」
 *   → commit(edits, {cwd}) → WriteReport 进操作历史 → 成功后重新 compose 并清掉已提交块草稿。
 *   块级保存 / 回退走同一条管线（仅该块 edit / 仅清该块草稿）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ControlClientError, abortError, errorMessage, isAbortError } from '../../control/client-errors.ts'
import { diagnosticText } from '../../control/diagnostic-text.ts'
import { useAbortableLoad } from '../ui-react/abortable-load.ts'
import { nsClass } from '../ui-core/class-names.ts'
import { loadListChunk } from '../../dsh/client/chunk-loader.ts'
import { routeFocusRequest } from '../ui-core/panel-focus.ts'
import { panelViewId } from '../ui-core/panel-types.ts'
import { RegistryMount } from '../ui-react/registry-mount.tsx'
import { REGISTRY_WRITE_BUSY, createRegistryWriter } from '../ui-core/registry-writes.ts'
import { previewHandlerOf } from '../ui-core/preview-request.ts'
import { EditorMount } from '../ui-react/editor-mount.tsx'
import { AdvisorPanel } from './advisor.tsx'
import { OperationHistory } from './operation-history.tsx'
import { PanelHeader } from '../ui-react/panel-header.tsx'
import { PaneSplitter, PANE_CONTENT_MIN_REM, PANE_LIST_MIN_REM, usePaneLayout } from '../ui-react/pane.tsx'
import { workspaceChoiceLabel } from '../ui-react/workspace-select.tsx'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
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
import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import type { ControlClient, ComposedAgentDocument, ControlSnapshot, DocumentEdit, RegistryEdit, WritePlan, WriteReport } from '../../control/index.ts'
import type { AgentListViewProps, PanelFocus, PromptPreviewHandler, RegistryDestination, RegistryWriteOutcome } from '../../dsh/client/chunk-contracts.ts'
import type { FocusPending } from '../ui-core/panel-focus.ts'
import type { HistoryEntry } from './operation-history.tsx'
import type { PanelTab, ReloadState } from '../ui-core/panel-types.ts'
import type { ScopeNotice, WorkspaceChoice, WorkspaceListLike, WorkspaceRow } from '../ui-core/workspace-scope.ts'
import type { CSSProperties, ReactNode } from 'react'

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
  /** 首帧页签；缺省智能体（壳不传，测试 / 嵌入方可渲染指定页签）。 */
  readonly initialTab?: PanelTab | undefined
}

type DocState = 'idle' | 'loading' | 'ready' | 'error'

export type SaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'planning' }
  | { readonly status: 'planned'; readonly plan: WritePlan; readonly edits: readonly DocumentEdit[] }
  | { readonly status: 'committing'; readonly plan: WritePlan; readonly edits: readonly DocumentEdit[] }
  | { readonly status: 'failed'; readonly message: string }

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

/** 取整份快照的稳定选择函数（避免每次渲染换选择器引用）。 */
function selectSnapshot<T>(snapshot: T): T {
  return snapshot
}

export function AgentsWorkspace(props: AgentsWorkspaceProps): ReactNode {
  const { client } = props
  const { t, T } = useTranslator()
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
  /* 面板页签：智能体 / 模型关联 / 系统提示词 / 操作历史。四个视图都保持挂载。 */
  const [tab, setTab] = useState<PanelTab>(props.initialTab ?? 'agents')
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

  const agent = selected !== null ? snapshot.agents.find((a) => a.agentName === selected) : undefined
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

  /** 手动切页签：作废未消费的跳转目标，避免回到旧页后再误跳。 */
  const handleTab = (next: PanelTab): void => {
    setTab(next)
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
    setTab(outcome.tab)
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

  // 单栏/双栏由 styles.css 的 `@container pane` 决定；这里只标记「有没有打开编辑器」。
  const pageClass = `${nsClass('agents-page')}${selected !== null ? '' : ' editor-closed'}`
  const workspaceTitle = workspaceChoiceLabel(t, choice)

  return (
    <>
      <PanelHeader
        tab={tab}
        onTab={handleTab}
        reload={reload}
        onRefresh={handleInvalidate}
        scope={{ choice, choices, status: listStatus, notice: scopeNotice }}
        onSelectWorkspace={handleSelectWorkspace}
      />

      {/* 测量锚点放在始终可见的 wrapper：切到其它页签时 .agents-page 虽然 hidden，
          列表宽度仍按面板真实宽度夹取，切回来不会掉回最小值。 */}
      <div className={nsClass('panel-body')} ref={containerRef}>
        <div
          className={pageClass}
          id={panelViewId('agents')}
          role="tabpanel"
          aria-labelledby="panel-tab-agents"
          hidden={tab !== 'agents'}
          style={{ '--list-width': `${Math.round(pane.listWidth)}px` } as CSSProperties}
        >
          <div className={nsClass('agent-list')}>
            <LazyAgentListView snapshot={snapshot} selected={selected} onSelect={handleSelect} />
          </div>

          {selected !== null && (
            <PaneSplitter
              label={t('panel.editor.splitterLabel', {
                listMin: String(PANE_LIST_MIN_REM),
                editorMin: String(PANE_CONTENT_MIN_REM),
              })}
              value={pane.listWidth}
              min={pane.minList}
              max={pane.maxListWidth}
              onResize={pane.setListWidth}
              onReset={pane.resetListWidth}
            />
          )}

          {selected !== null && (
            <section className={nsClass('agent-editor')}>
              <div className="editor-head">
                <div className="editor-titlebar">
                  <span className="editor-title">{agent?.name ?? selected}</span>
                  {doc !== null && (
                    <span className={`tag ${doc.source === 'bundled' ? 'tag-bundled' : 'tag-user'}`}>
                      {/* 只读后缀走参数化的整条键：拼串会让后半段落在守卫的盲区外。 */}
                      {doc.source === 'bundled'
                        ? t('panel.editor.layerTagReadonly', { layer: layerLabel(t, doc.source) })
                        : layerLabel(t, doc.source)}
                    </span>
                  )}
                  <span className="editor-path" title={doc?.path ?? ''}>
                    <code className="editor-path-text">{doc?.path ?? ''}</code>
                  </span>
                  <span className="editor-spacer" />
                  <div className="editor-utils">
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-pressed={advisorOpen}
                      onClick={() => setAdvisorOpen(!advisorOpen)}
                    >
                      {t('panel.editor.advisorToggle')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-icon editor-close"
                      aria-label={t('panel.editor.closeAria', { name: selected })}
                      title={t('panel.editor.closeHint')}
                      onClick={() => handleSelect(null)}
                    >
                      ×
                    </button>
                  </div>
                </div>

                <EditorToolbar
                  dirtyCount={dirtyCount}
                  save={save}
                  busy={saveBusy}
                  onRevertAll={handleRevertAll}
                  onSaveAll={handleSaveAll}
                />
              </div>

              <PlanPreview save={save} onCancel={handleCancelPlan} onConfirm={confirmCommit} />

              <div className="editor-body">
                <DocStatus
                  state={docState}
                  error={docError}
                  onRetry={() => setComposeAttempt((a) => a + 1)}
                />
                {/* 挂载器从全局运行时取当前座位并下传到编辑器 chunk（票 #101 / #153）。 */}
                {docState === 'ready' && doc !== null && (
                  <EditorMount
                    agentName={doc.agentName}
                    framing={doc.framing}
                    blocks={doc.blocks}
                    drafts={draftsForAgent}
                    readonly={doc.source === 'bundled'}
                    onDraftText={handleDraftText}
                    onSaveBlock={handleSaveBlock}
                    onRevertBlock={handleRevertBlock}
                  />
                )}
              </div>

              {advisorOpen && (
                <div className={nsClass('advisor-panel')}>
                  <AdvisorPanel snapshot={snapshot} selectedAgent={selected} workspaceTitle={workspaceTitle} onSelectAgent={handleSelect} />
                </div>
              )}
            </section>
          )}

          {selected === null && (
            <div className={nsClass('pane-placeholder')}>
              <T k="panel.placeholder.title" as="p" />
              <T k="panel.placeholder.hint" as="p" className="dim" />
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={advisorOpen}
                onClick={() => setAdvisorOpen(!advisorOpen)}
              >
                {t(advisorOpen ? 'panel.advisor.close' : 'panel.advisor.open')}
              </button>
              {advisorOpen && (
                <div className={nsClass('advisor-panel')}>
                  <AdvisorPanel snapshot={snapshot} selectedAgent={selected} workspaceTitle={workspaceTitle} onSelectAgent={handleSelect} />
                </div>
              )}
            </div>
          )}
        </div>

        <section
          className={nsClass('registry-view')}
          id={panelViewId('models')}
          role="tabpanel"
          aria-labelledby="panel-tab-models"
          hidden={tab !== 'models'}
        >
          {/* 挂载器从全局运行时取当前座位并下传到 registry chunk（票 #100 / #153）。 */}
          <RegistryMount
            view="models"
            snapshot={snapshot}
            focus={pendingFocus?.destination === 'models' ? pendingFocus.focus : null}
            onFocusConsumed={handleFocusConsumed}
            onRequestFocus={handleFocusRequest}
            onRegistryWrite={handleRegistryWrite}
            registryWriteBusy={registryWriteBusy}
            onChainReport={handleChainReport}
          />
        </section>

        <section
          className={nsClass('registry-view')}
          id={panelViewId('prompts')}
          role="tabpanel"
          aria-labelledby="panel-tab-prompts"
          hidden={tab !== 'prompts'}
        >
          <RegistryMount
            view="prompts"
            snapshot={snapshot}
            focus={pendingFocus?.destination === 'prompts' ? pendingFocus.focus : null}
            onFocusConsumed={handleFocusConsumed}
            onRequestFocus={handleFocusRequest}
            onRegistryWrite={handleRegistryWrite}
            registryWriteBusy={registryWriteBusy}
            onChainReport={handleChainReport}
            onPreviewRequest={handlePreviewRequest}
          />
        </section>

        <OperationHistory
          plan={save.status === 'planned' || save.status === 'committing' ? save.plan : null}
          reports={reports}
          hidden={tab !== 'history'}
        />
      </div>
    </>
  )
}


/* ── 编辑器三块可测接缝（票 #102） ────────────────────────────────────
 *
 * 这三块原本内联在页面里，静态渲染够不着（选中 agent 只能靠交互产生），于是
 * 它们的文案永远没有断言。抽成收 props 的函数后，测试可以直接渲染它们——
 * 键化后的文案才有「断言渲染结果」这条路可走，而不是只靠基线数字。
 */

/** 编辑器工具条：脏计数 / 保存状态 + 回退与保存两个动作。 */
export interface EditorToolbarProps {
  readonly dirtyCount: number
  readonly save: SaveState
  readonly busy: boolean
  onRevertAll(): void
  onSaveAll(): void
}

export function EditorToolbar(props: EditorToolbarProps): ReactNode {
  const { save, dirtyCount } = props
  const { T } = useTranslator()
  return (
    <div className="editor-toolbar">
      <span className="editor-status">
        {dirtyCount === 0
          ? <T k="panel.editor.noDirty" className="dim" />
          : (
            <span className="editor-dirty-chip">
              <T k="panel.editor.dirtyCount" params={{ count: String(dirtyCount) }} className="lbl-full" />
              <T k="panel.editor.dirtyCountCompact" params={{ count: String(dirtyCount) }} className="lbl-tiny" />
            </span>
            )}
      </span>
      <span className="editor-tool-sep" aria-hidden="true">·</span>
      {save.status === 'planning' && <T k="panel.editor.planning" className="dim" />}
      {save.status === 'committing' && <T k="panel.editor.committing" className="dim" />}
      {save.status === 'failed' && <T k="panel.editor.saveFailed" params={{ message: save.message }} className="save-failed" role="alert" />}
      <span className="editor-spacer" />
      <button
        type="button"
        className="btn btn-sm"
        disabled={dirtyCount === 0 || props.busy}
        onClick={props.onRevertAll}
      >
        <T k="panel.editor.revertAll" className="lbl-full" />
        <T k="panel.editor.revertAllCompact" className="lbl-compact" />
      </button>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        disabled={dirtyCount === 0 || props.busy}
        onClick={props.onSaveAll}
      >
        <T k="panel.editor.saveAll" className="lbl-full" />
        <T k="panel.editor.saveAllCompact" className="lbl-compact" />
      </button>
    </div>
  )
}

/** 计划预览：拒绝清单（逐条 code + 序号）或待写入确认。 */
export interface PlanPreviewProps {
  readonly save: SaveState
  onCancel(): void
  onConfirm(): void
}

export function PlanPreview(props: PlanPreviewProps): ReactNode {
  const { save } = props
  const { t, T } = useTranslator()
  if (save.status !== 'planned') return null
  if (save.plan.rejections.length > 0) {
    return (
      <div className="plan-rejects" role="alert">
        <T k="panel.editor.planRejected" as="div" className="dim" />
        {save.plan.rejections.map((rejection, i) => (
          <div key={i} className="plan-reject-row">
            <span className="tag tag-err">{rejection.code}</span>
            <T k="panel.editor.editIndex" className="dim" params={{ index: String(rejection.editIndex) }} />
            <span>{diagnosticText(t, rejection, rejection.message)}</span>
          </div>
        ))}
      </div>
    )
  }
  const entries = save.plan.entries
  return (
    <div className="plan-preview">
      {entries.length > 0
        ? (
          <>
            <div className="plan-chips">
              {entries.map((entry, i) => (
                <span key={i} className="plan-chip">
                  <code>{entry.file}</code>
                  {` · ${entry.blockIds.join(' / ')}`}
                </span>
              ))}
            </div>
            <span className="editor-spacer" />
            <button type="button" className="btn btn-sm" onClick={props.onCancel}>
              {t('panel.editor.cancel')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={props.onConfirm}>
              {t('panel.editor.confirmWrite', { count: String(entries.length) })}
            </button>
          </>
        )
        : <T k="panel.editor.nothingToWrite" className="dim" />}
      {entries.length === 0 && <span className="editor-spacer" />}
      {entries.length === 0 && (
        <button type="button" className="btn btn-sm" onClick={props.onCancel}>
          {t('panel.editor.cancel')}
        </button>
      )}
    </div>
  )
}

/** 文档状态区：加载中 / 失败（带 message 与重试）/ 就绪（交给挂载器）。 */
export interface DocStatusProps {
  readonly state: DocState
  readonly error: string
  onRetry(): void
}

export function DocStatus(props: DocStatusProps): ReactNode {
  const { t, T } = useTranslator()
  if (props.state === 'loading') {
    return <T k="panel.editor.docLoading" as="div" className="doc-editor-status" />
  }
  if (props.state === 'error') {
    return (
      <div className="doc-editor-status doc-editor-status-error" role="alert">
        <T k="panel.editor.docFailed" as="p" params={{ message: props.error }} />
        <button type="button" className="btn btn-sm" onClick={props.onRetry}>{t('shell.retry')}</button>
      </div>
    )
  }
  return null
}

/* ── 懒加载列表（与编辑器同样的 loading / 失败 / 重试处理） ───────────── */

function LazyAgentListView(props: Omit<AgentListViewProps, 't'>): ReactNode {
  // chunk 加载与失败重试走共享状态机（票 26 / 簇 G）；重试重跑同一个 loader。
  const chunk = useAbortableLoad(() => loadListChunk())
  const { t, T } = useTranslator()

  if (chunk.status === 'loading') {
    return <T k="list.mount.loading" as="div" className="list-chunk-status" />
  }
  if (chunk.status === 'error') {
    return (
      <div className="list-chunk-status list-chunk-status-error" role="alert">
        <T k="list.mount.failed" as="p" params={{ message: chunk.error }} />
        <button type="button" className="btn btn-sm" onClick={chunk.retry}>{t('shell.retry')}</button>
      </div>
    )
  }
  const ListView = chunk.value.AgentListView as (p: AgentListViewProps) => ReactNode
  return <ListView {...props} t={t} />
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

/**
 * 来源层标签（视图文案，照搬原型 model.ts 的 layerLabel）。
 *
 * 票 #102：**收座位、返回译文**（与 #100 / #101 的盲区助手同一形状，`t` 放第一个
 * 参数）。返回值拼进 JSX 子节点，守卫在拼接表达式里就停，看不见这些字面量
 * （简报 §12）——手工清点才数得到。
 *
 * 键复用批次一列表 chunk 的 `list.layer.*`：层标签是**跨视图共用的同一套文案**，
 * 编辑器头与列表行必须说同一个词，所以不另立一组 `panel.editor.layer.*`。
 */
function layerLabel(t: AtelierT<AtelierKey, AtelierDict>, source: ComposedAgentDocument['source']): string {
  switch (source) {
    case 'project-dsh': return t('list.layer.projectDsh')
    case 'project-agents': return t('list.layer.projectAgents')
    case 'user-dsh': return t('list.layer.userDsh')
    case 'user-agents': return t('list.layer.userAgents')
    case 'bundled': return t('list.layer.bundled')
  }
}
