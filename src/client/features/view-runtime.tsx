/**
 * 视图条目共享状态上下文（票 #155）。
 *
 * 主页 `AgentsWorkspace` 持有 snapshot / drafts / save / reports / 焦点回调和页签状态，
 * 经本上下文供给四个内置条目的薄适配层；业务视图组件（`views.tsx`）仍只收纯 props。
 */
import { createContext, useContext } from 'react'

import type { ReactNode } from 'react'
import type { AgentsViewProps, HistoryViewProps, ModelsViewProps, PromptsViewProps } from './views.tsx'

/** 四个内置视图的共享状态与回调（owner 的 activeViewId 由条目逐次注入）。 */
export interface ViewRuntime {
  readonly agents: Omit<AgentsViewProps, 'activeViewId'>
  readonly models: Omit<ModelsViewProps, 'activeViewId'>
  readonly prompts: Omit<PromptsViewProps, 'activeViewId'>
  readonly history: Omit<HistoryViewProps, 'activeViewId'>
}

const ViewRuntimeContext = createContext<ViewRuntime | undefined>(undefined)

/** 向 `agentAtelier.views` 条目薄组件提供主页面共享状态。 */
export function ViewRuntimeProvider(props: { readonly value: ViewRuntime; readonly children: ReactNode }): ReactNode {
  return <ViewRuntimeContext.Provider value={props.value}>{props.children}</ViewRuntimeContext.Provider>
}

/**
 * 读取主页面共享状态（供条目薄适配层使用）。
 * @returns 当前视图运行时。
 */
export function useViewRuntime(): ViewRuntime {
  const runtime = useContext(ViewRuntimeContext)
  if (runtime === undefined) {
    throw new Error('Agent Atelier view runtime is unavailable: render view entries under AgentsWorkspace')
  }
  return runtime
}
