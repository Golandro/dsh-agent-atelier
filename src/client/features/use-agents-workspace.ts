/**
 * 智能体工作区的状态编排 hook（票 #217 从 AgentsWorkspace 拆出；#274 / #279 按需读面）。
 *
 * 壳只持有当前工作空间状态（`/state`）、页签与聚焦路由；各页签按自己的清单和
 * 激活 / 陈旧模型读取：智能体页读 `/agents`，选中后只读一次父详情（不读 chunks），顾问展开
 * 才并行读四项诊断；registry 两页各自在首次激活时读取；历史页零服务端读面。
 * 写成功只推进 `refreshKey`，不再调用聚合快照。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ControlClientError } from '../../control/client-contract/client-errors.ts'
import { agentChainReaderOf, agentIdentityOf } from '../ui-core/agent-identity.ts'
import { agentListHandlerOf } from '../ui-core/agent-list-request.ts'
import { advisorReadHandlerOf } from '../ui-core/diagnostic-read-request.ts'
import { groupAvailabilityHandlerOf } from '../ui-core/group-availability-request.ts'
import { focusedAgentName, routeFocusRequest } from '../ui-core/panel-focus.ts'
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
import { useAdvisorData } from './use-advisor-data.ts'
import { useAgentCollection } from './use-agent-collection.ts'
import { useAgentEditor } from './use-agent-editor.ts'
import { useWorkspaceRegistryWrite } from './use-workspace-registry-write.ts'
import { useWorkspaceReload } from './use-workspace-reload.ts'

import type { RefObject } from 'react'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  AgentDetailPayload,
  AgentResource,
  ControlClient,
  ControlStatePayload,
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
import type { AgentIdentitySource } from '../ui-core/agent-identity.ts'
import type {
  ScopeNotice,
  WorkspaceChoice,
  WorkspaceListLike,
  WorkspaceRow,
} from '../ui-core/workspace-scope.ts'
import type { PanelHeaderScope } from '../ui-react/panel-header.tsx'
import type { AdvisorLoad } from './use-advisor-data.ts'
import type { AgentCollectionStatus } from './use-agent-collection.ts'
import type { AgentsPaneLayout } from './views.tsx'
import type { DocState, SaveState } from './editor-parts.tsx'
import type { HistoryEntry } from './operation-history.tsx'

export interface AgentsWorkspaceHookProps {
  readonly client: ControlClient
  readonly initialState: ControlStatePayload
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
  readonly agents: readonly AgentResource[]
  readonly agentsStatus: AgentCollectionStatus
  readonly agentsError: string
  readonly handleRetryAgents: () => void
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
  readonly advisor: AdvisorLoad
  readonly handleRetryAdvisor: () => void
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
  const [bootNotice, setBootNotice] = useState<ScopeNotice | undefined>(props.initialNotice)
  const workspaceTitle = workspaceChoiceLabel(t, choice)

  /* ── 页签状态 ── */
  const [activeViewId, setActiveViewId] = useState<string>(props.initialTab ?? 'agents')
  const agentsActive = activeViewId === 'agents'

  /* ── 壳的最小状态读面 / 写后 refreshKey ── */
  const { state, stateCwd, refreshKey, reload, runReload, bumpRefreshKey } = useWorkspaceReload({
    client: props.client,
    initialState: props.initialState,
    initialChoice: props.initialChoice,
  })
  const onWriteApplied = bumpRefreshKey

  /* ── 智能体页：/agents 集合（仅激活时读，隐藏期间不取） ── */
  const agentListHandler = useMemo<AgentListHandler | undefined>(
    () => agentListHandlerOf(props.client, cwd),
    [props.client, cwd],
  )
  const [agentsRetryTick, setAgentsRetryTick] = useState(0)
  const collection = useAgentCollection({
    handler: agentListHandler,
    cwd,
    active: agentsActive,
    refreshKey,
    retryTick: agentsRetryTick,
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
    agents: collection.agents,
    agentsStatus: collection.status,
    agentsError: collection.error,
    active: agentsActive,
    refreshKey,
    onWriteApplied,
    cwd,
    scopeKey,
    workspaceTitle,
  })

  const { registryWriteBusy, handleRegistryWrite, abortRegistryWrite } = useWorkspaceRegistryWrite({
    client: props.client,
    cwd,
    onWriteApplied,
  })

  const scopeNotice = scopeNoticeOf({
    choice,
    listStatus,
    scope: state.scope,
    scopeSettled: stateCwd === cwd,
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

  /* ── 页签 / 跨页聚焦通道（票 60；#279 等目标页数据就绪再消费） ── */
  const [pendingFocus, setPendingFocus] = useState<FocusPending | null>(null)
  const [advisorOpen, setAdvisorOpen] = useState(false)

  const handleViewChange = (next: string): void => {
    setActiveViewId(next)
    setPendingFocus(null)
  }

  const handleFocusRequest = (focus: PanelFocus, destination?: RegistryDestination): void => {
    const outcome = routeFocusRequest(focus, destination)
    setActiveViewId(outcome.tab)
    setPendingFocus(outcome.pending)
  }

  const handleFocusConsumed = (): void => setPendingFocus(null)

  // 智能体目标等 `/agents` 就绪再选中；找不到只切页不假装选中。
  const pendingAgentFocus = pendingFocus !== null
    && pendingFocus.destination === 'agents'
    && pendingFocus.focus.kind === 'agent'
    ? pendingFocus
    : null
  useEffect(() => {
    if (pendingAgentFocus === null || !agentsActive || collection.status !== 'ready') return
    const name = focusedAgentName(pendingAgentFocus.focus, collection.agents)
    if (name !== null) handleSelect(name)
    setPendingFocus(null)
  }, [pendingAgentFocus, agentsActive, collection.status, collection.agents, handleSelect])

  /* ── 顾问面板数据：仅展开时并行读四项，关闭清状态 ── */
  const advisorReadHandler = useMemo(
    () => advisorReadHandlerOf(props.client, cwd),
    [props.client, cwd],
  )
  const advisorData = useAdvisorData({
    open: advisorOpen,
    active: agentsActive,
    handler: advisorReadHandler,
    refreshKey,
  })

  /** 模型关联的关系投影读面：cwd 跟随当前工作空间，signal 让切换查询中止旧请求。 */
  const registryViewBase = useMemo<RegistryViewHandler | undefined>(
    () => registryViewHandlerOf(props.client, cwd),
    [props.client, cwd],
  )
  /**
   * 模型关联页自己的投影返回本次作用域的 agent 身份（#274：该页不读 /agents）。
   * 这里只记录该页最近一次 fresh 读取附带的身份，供按需链报告解析，不跨视图共享整份集合。
   */
  const modelAgentIdentitiesRef = useRef<{
    readonly handler: RegistryViewHandler
    readonly cwd: string | undefined
    readonly identities: readonly AgentIdentitySource[]
  } | null>(null)
  const handleRegistryView = useMemo<RegistryViewHandler | undefined>(() => {
    if (registryViewBase === undefined) return undefined
    return async (query, options) => {
      const result = await registryViewBase(query, options)
      if (result.kind === 'fresh') {
        const identities = Array.isArray(result.view.agentIdentities) ? result.view.agentIdentities : []
        modelAgentIdentitiesRef.current = identities.length === 0
          ? null
          : { handler: registryViewBase, cwd, identities }
      }
      return result
    }
  }, [registryViewBase, cwd])

  /**
   * 别名详情的链诊断（票 64）：复用规范资源读面，不新开路由、不重跑解析；
   * 身份优先取模型关联页自己的 registry-view（切空间后模型页不读 /agents），
   * 回退到智能体页集合（兼容直接调用与旧测试座位）。
   */
  const handleChainReport = useMemo<RegistryChainHandler | undefined>(() => {
    const reader = agentChainReaderOf(props.client)
    if (reader === undefined) return undefined
    return async (agentName, signal) => {
      const cached = modelAgentIdentitiesRef.current
      const agents = cached !== null && cached.handler === registryViewBase && cached.cwd === cwd
        ? cached.identities
        : collection.agents
      const identity = agentIdentityOf(agents, agentName)
      if (identity === undefined) {
        throw new ControlClientError(404, 'not-found', `unknown agent: "${agentName}"`)
      }
      return await reader.readAgentChainReport(identity, { cwd, signal })
    }
  }, [props.client, cwd, collection.agents, registryViewBase])

  /** 提示词页自己的 /agents 集合读面；记录其身份，预览不依赖智能体页私有集合。 */
  const promptAgentListBase = useMemo<AgentListHandler | undefined>(
    () => agentListHandlerOf(props.client, cwd),
    [props.client, cwd],
  )
  const promptAgentIdentitiesRef = useRef<{
    readonly handler: AgentListHandler
    readonly cwd: string | undefined
    readonly identities: readonly AgentIdentitySource[]
  } | null>(null)
  const handleAgentList = useMemo<AgentListHandler | undefined>(() => {
    if (promptAgentListBase === undefined) return undefined
    return async (signal) => {
      const payload = await promptAgentListBase(signal)
      if (signal?.aborted !== true) {
        promptAgentIdentitiesRef.current = { handler: promptAgentListBase, cwd, identities: payload.agents }
      }
      return payload
    }
  }, [promptAgentListBase, cwd])

  /**
   * 系统提示词预览（票 85）：宿主读面的一次按需调用，cwd 跟随当前工作空间；
   * 身份优先取提示词页自己读到的 /agents 名单，回退到智能体页集合。
   */
  const handlePreviewRequest = useMemo<PromptPreviewHandler | undefined>(
    () => previewHandlerOf(props.client, cwd, () => {
      const cached = promptAgentIdentitiesRef.current
      return cached !== null && cached.handler === promptAgentListBase && cached.cwd === cwd
        ? cached.identities
        : collection.agents
    }),
    [props.client, cwd, collection.agents, promptAgentListBase],
  )

  /** 整组可用性写面：成功后备忘 refreshKey，只让当前视图按自己清单重读。 */
  const groupAvailabilityBase = useMemo<GroupAvailabilityHandler | undefined>(
    () => groupAvailabilityHandlerOf(props.client, cwd),
    [props.client, cwd],
  )
  const handleGroupAvailability = useMemo<GroupAvailabilityHandler | undefined>(() => {
    if (groupAvailabilityBase === undefined) return undefined
    return async (request, signal) => {
      const report = await groupAvailabilityBase(request, signal)
      onWriteApplied()
      return report
    }
  }, [groupAvailabilityBase, onWriteApplied])

  /** 提示词继承投影读面：cwd 跟随当前工作空间，signal 让切换范围中止旧请求。 */
  const handlePromptLineage = useMemo<PromptLineageHandler | undefined>(
    () => promptLineageHandlerOf(props.client, cwd),
    [props.client, cwd],
  )

  /* ── 手动刷新 / 切换范围：只走 /state 校验与当前页签清单 ── */

  const handleInvalidate = (): void => {
    abortRegistryWrite()
    runReload(cwd, { invalidate: true })
  }

  const handleSelectWorkspace = (next: WorkspaceChoice): void => {
    if (choiceKey(next) === scopeKey) return
    // 先读新 cwd 的 /state 校验；验证通过才提交选择与视图读取，失败保持原选择并显示失败。
    abortRegistryWrite()
    runReload(cwdOf(next), {
      onSuccess: () => {
        setChoice(next)
        writeRemembered(props.storage, next)
        setBootNotice(undefined)
        resetSave()
      },
    })
  }

  const toggleAdvisor = (): void => setAdvisorOpen((open) => !open)
  const handleRetryAgents = (): void => setAgentsRetryTick((value) => value + 1)

  return {
    containerRef,
    activeViewId,
    reload,
    handleViewChange,
    handleInvalidate,
    scope,
    handleSelectWorkspace,
    agents: collection.agents,
    agentsStatus: collection.status,
    agentsError: collection.error,
    handleRetryAgents,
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
    advisor: advisorData.load,
    handleRetryAdvisor: advisorData.retry,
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
