/**
 * 智能体工作区的状态编排 hook（票 #217 从 AgentsWorkspace 拆出）。
 *
 * 组合范围选择 / 快照回读 / 编辑器管线 / registry 写通道 / 页签与聚焦路由，
 * 只向页面容器与纯视图交付纯数据与回调；不直接渲染，不持有宿主 renderer。
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { ControlClientError } from '../../control/client-errors.ts'
import { agentChainReaderOf, agentIdentityOf } from '../ui-core/agent-identity.ts'
import { agentListHandlerOf } from '../ui-core/agent-list-request.ts'
import { groupAvailabilityHandlerOf } from '../ui-core/group-availability-request.ts'
import { routeFocusRequest } from '../ui-core/panel-focus.ts'
import { previewHandlerOf } from '../ui-core/preview-request.ts'
import { promptLineageHandlerOf } from '../ui-core/prompt-lineage-request.ts'
import { registryViewHandlerOf } from '../ui-core/registry-view-request.ts'
import { selectSnapshot } from '../ui-core/selectors.ts'
import {
  USER_CHOICE,
  choiceKey,
  cwdOf,
  listStatusOf,
  scopeNoticeOf,
  workspaceChoiceOf,
  writeRemembered,
} from '../ui-core/workspace-scope.ts'
import { usePaneLayout } from '../ui-react/pane.tsx'
import { workspaceChoiceLabel } from '../ui-react/workspace-select.tsx'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { useAgentEditor } from './use-agent-editor.ts'
import { useWorkspaceRegistryWrite } from './use-workspace-registry-write.ts'
import { useWorkspaceReload } from './use-workspace-reload.ts'

import type { RefObject } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  AgentDetailPayload,
  ControlClient,
  ControlSnapshot,
} from '../../control/index.ts'
import type {
  AgentListHandler,
  GroupAvailabilityHandler,
  PanelFocus,
  PromptPreviewHandler,
  PromptLineageHandler,
  RegistryDestination,
  RegistryChainHandler,
  RegistryViewHandler,
  RegistryWriteHandler,
} from '../../dsh/client/chunk-contracts.ts'
import type { ReloadState } from '../ui-core/panel-types.ts'
import type { FocusPending } from '../ui-core/panel-focus.ts'
import type {
  ScopeNotice,
  WorkspaceChoice,
  WorkspaceListLike,
  WorkspaceRow,
} from '../ui-core/workspace-scope.ts'
import type { PanelHeaderScope } from '../ui-react/panel-header.tsx'
import type { AgentsPaneLayout } from './views.tsx'
import type { DocState, SaveState } from './editor-parts.tsx'
import type { HistoryEntry } from './operation-history.tsx'

export interface AgentsWorkspaceHookProps {
  readonly client: ControlClient
  readonly initialSnapshot: ControlSnapshot
  readonly initialChoice: WorkspaceChoice
  readonly initialNotice?: ScopeNotice | undefined
  readonly useWorkspaces: SnapshotSelectorHook<WorkspaceListLike>
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'> | undefined
  readonly initialTab?: string | undefined
}

export interface AgentsWorkspaceController {
  readonly containerRef: RefObject<HTMLDivElement | null>
  readonly activeViewId: string
  readonly reload: ReloadState
  readonly handleViewChange: (viewId: string) => void
  readonly handleInvalidate: () => void
  readonly scope: PanelHeaderScope
  readonly handleSelectWorkspace: (next: WorkspaceChoice) => void
  readonly snapshot: ControlSnapshot
  readonly refreshKey: number
  readonly selected: string | null
  readonly draftsForAgent: Readonly<Record<string, string>>
  readonly dirtyCount: number
  readonly doc: AgentDetailPayload | null
  readonly docState: DocState
  readonly docError: string
  readonly save: SaveState
  readonly saveBusy: boolean
  readonly advisorOpen: boolean
  readonly toggleAdvisor: () => void
  readonly workspaceTitle: string
  readonly pane: AgentsPaneLayout
  readonly handleSelect: (name: string | null) => void
  readonly handleDraftText: (blockId: string, text: string) => void
  readonly handleSaveBlock: (blockId: string) => void
  readonly handleRevertBlock: (blockId: string) => void
  readonly handleSaveAll: () => void
  readonly handleRevertAll: () => void
  readonly handleCancelPlan: () => void
  readonly confirmCommit: () => void
  readonly requestCompose: () => void
  readonly pendingFocus: FocusPending | null
  readonly handleFocusConsumed: () => void
  readonly handleFocusRequest: (focus: PanelFocus, destination?: RegistryDestination) => void
  readonly handleRegistryWrite: RegistryWriteHandler | undefined
  readonly registryWriteBusy: boolean
  readonly handleChainReport: RegistryChainHandler | undefined
  readonly handleRegistryView: RegistryViewHandler | undefined
  readonly handleGroupAvailability: GroupAvailabilityHandler | undefined
  readonly handlePromptLineage: PromptLineageHandler | undefined
  readonly handleAgentList: AgentListHandler | undefined
  readonly handlePreviewRequest: PromptPreviewHandler | undefined
  readonly reports: readonly HistoryEntry[]
}

export function useAgentsWorkspace(props: AgentsWorkspaceHookProps): AgentsWorkspaceController {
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
  // 「上次记住的工作空间已不存在」只在用户自己重选之前挂着。
  const [bootNotice, setBootNotice] = useState<ScopeNotice | undefined>(props.initialNotice)
  const workspaceTitle = workspaceChoiceLabel(t, choice)

  const recomposeRef = useRef<(() => void) | null>(null)
  const onRecompose = useCallback((): void => { recomposeRef.current?.() }, [])
  const { snapshot, snapshotCwd, refreshKey, reload, reloadSnapshot, runReload } = useWorkspaceReload({
    client: props.client,
    initialSnapshot: props.initialSnapshot,
    initialChoice: props.initialChoice,
    onRecompose,
  })

  const {
    selected,
    draftsForAgent,
    dirtyCount,
    doc,
    docState,
    docError,
    save,
    saveBusy,
    reports,
    handleSelect,
    handleDraftText,
    handleSaveBlock,
    handleRevertBlock,
    handleSaveAll,
    handleRevertAll,
    handleCancelPlan,
    confirmCommit,
    requestCompose,
    resetSave,
  } = useAgentEditor({
    client: props.client,
    agents: snapshot.agents,
    cwd,
    scopeKey,
    workspaceTitle,
  })
  recomposeRef.current = requestCompose

  const { registryWriteBusy, handleRegistryWrite, abortRegistryWrite } = useWorkspaceRegistryWrite({
    client: props.client,
    cwd,
    reloadSnapshot,
  })

  const scopeNotice = scopeNoticeOf({
    choice,
    listStatus,
    scope: snapshot.scope,
    scopeSettled: snapshotCwd === cwd,
  }) ?? bootNotice
  const scope: PanelHeaderScope = {
    choice,
    choices,
    status: listStatus,
    notice: scopeNotice,
  }

  const paneLayout = usePaneLayout(containerRef)
  const pane: AgentsPaneLayout = {
    listWidth: paneLayout.listWidth,
    min: paneLayout.minList,
    max: paneLayout.maxListWidth,
    onResize: paneLayout.setListWidth,
    onReset: paneLayout.resetListWidth,
  }

  /* ── 页签 / 聚焦通道（票 60） ── */
  /* 当前视图 id（字符串）：内置条目与第三方条目共用同一 owner 契约；全部保持挂载。 */
  const [activeViewId, setActiveViewId] = useState<string>(props.initialTab ?? 'agents')
  /* 跨页聚焦：只有目的页的视图收到 focus，避免两页重复消费同一个目标。 */
  const [pendingFocus, setPendingFocus] = useState<FocusPending | null>(null)
  const [advisorOpen, setAdvisorOpen] = useState(false)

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
  const handleChainReport = useMemo<RegistryChainHandler | undefined>(() => {
    const reader = agentChainReaderOf(props.client)
    if (reader === undefined) return undefined
    return async (agentName, signal) => {
      const identity = agentIdentityOf(snapshot.agents, agentName)
      if (identity === undefined) {
        throw new ControlClientError(404, 'not-found', `unknown agent: "${agentName}"`)
      }
      return await reader.readAgentChainReport(identity, { cwd, signal })
    }
  }, [props.client, cwd, snapshot.agents])

  /**
   * 系统提示词预览（票 85）：宿主读面的一次按需调用，cwd 跟随当前工作空间。
   *
   * 面板只渲染**已经投影好的**分段视图：投影在宿主侧完成（`buildPromptSegments`
   * 在 `src/assembly/`，主壳按 import 矩阵读不到它），这里只负责把回答递过去，
   * 不重跑装配、不重跑层合并。
   */
  const handlePreviewRequest = useMemo<PromptPreviewHandler | undefined>(
    () => previewHandlerOf(props.client, cwd, snapshot.agents),
    [props.client, cwd, snapshot.agents],
  )

  /** 模型关联的关系投影读面：cwd 跟随当前工作空间，signal 让切换查询中止旧请求。 */
  const handleRegistryView = useMemo<RegistryViewHandler | undefined>(
    () => registryViewHandlerOf(props.client, cwd),
    [props.client, cwd],
  )

  /** 整组可用性写面：只提交 group + action，cwd 跟随当前工作空间。 */
  const handleGroupAvailability = useMemo<GroupAvailabilityHandler | undefined>(
    () => groupAvailabilityHandlerOf(props.client, cwd),
    [props.client, cwd],
  )

  /** 提示词继承投影读面：cwd 跟随当前工作空间，signal 让切换范围中止旧请求。 */
  const handlePromptLineage = useMemo<PromptLineageHandler | undefined>(
    () => promptLineageHandlerOf(props.client, cwd),
    [props.client, cwd],
  )

  /** agent 集合读面：提示词预览名单经 `/agents` 资源读取，cwd 跟随当前工作空间。 */
  const handleAgentList = useMemo<AgentListHandler | undefined>(
    () => agentListHandlerOf(props.client, cwd),
    [props.client, cwd],
  )

  /* ── 刷新目录 / 切换范围 / 写后回读：同一条管线 ── */

  const handleInvalidate = (): void => {
    // 手动刷新：先按当前 cwd 清该作用域缓存再重读；与在途 registry 写共用一条
    // 回读链，旧写的回读已无意义，先中止。
    abortRegistryWrite()
    runReload(cwd, { invalidate: true })
  }

  const handleSelectWorkspace = (next: WorkspaceChoice): void => {
    if (choiceKey(next) === scopeKey) return
    const previous = choice
    setChoice(next)
    writeRemembered(props.storage, next)
    setBootNotice(undefined)
    resetSave()
    // 旧 cwd 的在途写不再可信：先中止；切换只读新作用域，不发缓存删除。
    abortRegistryWrite()
    // 切换失败就把选择器退回原处：选择器显示的范围必须和屏幕上实际读到的范围一致。
    runReload(cwdOf(next), {
      onFailure: () => {
        setChoice(previous)
        writeRemembered(props.storage, previous)
      },
    })
  }

  const toggleAdvisor = (): void => setAdvisorOpen((open) => !open)

  return {
    containerRef,
    activeViewId,
    reload,
    handleViewChange,
    handleInvalidate,
    scope,
    handleSelectWorkspace,
    snapshot,
    refreshKey,
    selected,
    draftsForAgent,
    dirtyCount,
    doc,
    docState,
    docError,
    save,
    saveBusy,
    advisorOpen,
    toggleAdvisor,
    workspaceTitle,
    pane,
    handleSelect,
    handleDraftText,
    handleSaveBlock,
    handleRevertBlock,
    handleSaveAll,
    handleRevertAll,
    handleCancelPlan,
    confirmCommit,
    requestCompose,
    pendingFocus,
    handleFocusConsumed,
    handleFocusRequest,
    handleRegistryWrite,
    registryWriteBusy,
    handleChainReport,
    handleRegistryView,
    handleGroupAvailability,
    handlePromptLineage,
    handleAgentList,
    handlePreviewRequest,
    reports,
  }
}
