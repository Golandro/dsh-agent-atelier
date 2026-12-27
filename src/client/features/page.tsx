/**
 * 智能体工作区（票 05；票 37 接入工作空间范围；票 #155 视图条目化；票 #217 拆分为 hook + 纯视图）。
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
 * 数据流：页面持有本组件作用域内的一个控制客户端实例（由壳按座位优先、缺席回退选出）；
 *   onSelect → compose(agentName, {cwd}) → ComposedAgentDocument；
 *   drafts 按「工作空间 + agent」分桶（Record<scopeKey, Record<agentName, Record<blockId, string>>>），
 *   草稿文本与块原文一致时清除（不打扰编辑器，仅记账）。
 *
 * 票 #155 边界：本组件仍是纯 props 入口，通过 React 上下文把纯 props 切片提供给
 *   四个条目薄组件，并只经 `renderViews` 回调渲染子槽（不接触宿主 renderer，也不把
 *   宿主细节带进视图）。
 * 票 #217：状态 / effect / 写读管线收进 use-agents-workspace.ts 与三个专用 hook；
 *   `AgentsWorkspaceView` 只收纯 props；本文件只做入口、装配 ViewRuntime 切片与上下文。
 *
 * 保存流程（票面验收：写操作必须经 /plan 预览 + /commit）：
 *   drafts → DocumentEdit[]（kind: 'setBlockText'）→ plan(agentName, edits, {cwd})
 *   → 有 rejections：展示且不 commit；有 entries：chips 预览 → 「确认写入」
 *   → commit(edits, {cwd}) → WriteReport 进操作历史 → 成功后重新 compose 并清掉已提交块草稿。
 *   块级保存 / 回退走同一条管线（仅该块 edit / 仅清该块草稿）。
 */
import { AgentsWorkspaceView } from './agents-workspace-view.tsx'
import { useAgentsWorkspace } from './use-agents-workspace.ts'
import { ViewRuntimeProvider } from './view-runtime.tsx'

import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AtelierView, AtelierViewsOwner } from '../../dsh/client/slot-contracts.ts'
import type { ControlClient, ControlStatePayload } from '../../control/index.ts'
import type { WorkspaceChoice, ScopeNotice, WorkspaceListLike } from '../ui-core/workspace-scope.ts'
import type { ReactNode } from 'react'
import type { ViewRuntime } from './view-runtime.tsx'

export interface AgentsWorkspaceProps {
  /** 页面持有的控制面客户端实例（各页签读面 / 写面 / 缓存清理都走这里）。 */
  readonly client: ControlClient
  /** 壳 `/state` 就绪后的初始状态（`{ cwd, scope }`）；切空间校验与手动刷新会本地替换。 */
  readonly initialState: ControlStatePayload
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

export function AgentsWorkspace(props: AgentsWorkspaceProps): ReactNode {
  const {
    containerRef,
    activeViewId,
    reload,
    handleViewChange,
    handleInvalidate,
    scope,
    handleSelectWorkspace,
    agents,
    agentsStatus,
    agentsError,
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
    advisor,
    handleRetryAdvisor,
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
  } = useAgentsWorkspace(props)

  // 共享状态切片：主页面持有全部状态与回调，视图条目薄组件只拿 owner 与这份上下文。
  const runtime: ViewRuntime = {
    agents: {
      agents,
      agentsStatus,
      agentsError,
      onRetryAgents: handleRetryAgents,
      selected,
      draftsForAgent,
      dirtyCount,
      doc,
      docState,
      docError,
      save,
      saveBusy,
      advisorOpen,
      advisor,
      onRetryAdvisor: handleRetryAdvisor,
      onToggleAdvisor: toggleAdvisor,
      workspaceTitle,
      pane,
      onSelect: handleSelect,
      onDraftText: handleDraftText,
      onSaveBlock: handleSaveBlock,
      onRevertBlock: handleRevertBlock,
      onSaveAll: handleSaveAll,
      onRevertAll: handleRevertAll,
      onCancelPlan: handleCancelPlan,
      onConfirmCommit: confirmCommit,
      onRetryCompose: requestCompose,
    },
    models: {
      refreshKey,
      focus: pendingFocus?.destination === 'models' ? pendingFocus.focus : null,
      onFocusConsumed: handleFocusConsumed,
      onRequestFocus: handleFocusRequest,
      onRegistryWrite: handleRegistryWrite,
      registryWriteBusy,
      onChainReport: handleChainReport,
      onRegistryView: handleRegistryView,
      onGroupAvailability: handleGroupAvailability,
      onPromptLineage: handlePromptLineage,
    },
    prompts: {
      refreshKey,
      focus: pendingFocus?.destination === 'prompts' ? pendingFocus.focus : null,
      onFocusConsumed: handleFocusConsumed,
      onRequestFocus: handleFocusRequest,
      onRegistryWrite: handleRegistryWrite,
      registryWriteBusy,
      onChainReport: handleChainReport,
      onPromptLineage: handlePromptLineage,
      onAgentList: handleAgentList,
      onPreviewRequest: handlePreviewRequest,
    },
    history: {
      plan: save.status === 'planned' || save.status === 'committing' ? save.plan : null,
      reports,
    },
  }

  return (
    <ViewRuntimeProvider value={runtime}>
      <AgentsWorkspaceView
        views={props.views}
        activeViewId={activeViewId}
        onViewChange={handleViewChange}
        reload={reload}
        onRefresh={handleInvalidate}
        scope={scope}
        onSelectWorkspace={handleSelectWorkspace}
        containerRef={containerRef}
        renderViews={props.renderViews}
      />
    </ViewRuntimeProvider>
  )
}
