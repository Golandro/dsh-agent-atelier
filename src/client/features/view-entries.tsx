/**
 * 四个内置视图条目的薄适配层（票 #155）。
 *
 * 每个条目只拿 owner `{ activeViewId }`；共享状态从主页面提供的 React 上下文读取，
 * 再以纯 props 交给对应业务视图（`views.tsx`）。条目本身不读宿主 renderer、不读
 * 服务，也不把渲染器细节带进业务组件；连接器在 `apply` 时把它们同步注册到
 * `agentAtelier.views`。
 *
 * 票 #274 / #279：内置视图首次激活才挂载，之后切走只 hidden 保活；隐藏期间冻结
 * 最近一次激活时的数据切片（cwd / refreshKey / 处理器都不更新），因此不会响应
 * 隐藏期间的刷新；重新激活时若 cwd 或 refreshKey 变了才把新切片交给视图重取，
 * 未陈旧纯切页零请求。第三方条目仍沿用宿主同时渲染的既有行为。
 */
import { useRef } from 'react'
import { useViewRuntime } from './view-runtime.tsx'
import { AgentsView, HistoryView, ModelsView, PromptsView } from './views.tsx'

import type { AtelierViewId, AtelierViewsOwner } from '../../dsh/client/slot-contracts.ts'
import type { ReactNode } from 'react'

/** 首次激活前不渲染；隐藏时保持上次激活的切片，陈旧只在重新激活时传入。 */
function useActivatedSlice<T>(active: boolean, value: T): T | undefined {
  const frozen = useRef<T | undefined>(undefined)
  if (active) frozen.current = value
  return frozen.current
}

function AgentsEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  const slice = useActivatedSlice(activeViewId === 'agents', runtime.agents)
  if (slice === undefined) return null
  return <AgentsView activeViewId={activeViewId} {...slice} />
}

function ModelsEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  const slice = useActivatedSlice(activeViewId === 'models', runtime.models)
  if (slice === undefined) return null
  return <ModelsView activeViewId={activeViewId} {...slice} />
}

function PromptsEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  const slice = useActivatedSlice(activeViewId === 'prompts', runtime.prompts)
  if (slice === undefined) return null
  return <PromptsView activeViewId={activeViewId} {...slice} />
}

function HistoryEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  const slice = useActivatedSlice(activeViewId === 'history', runtime.history)
  if (slice === undefined) return null
  return <HistoryView activeViewId={activeViewId} {...slice} />
}

/** 四个内置条目的入口组件；连接器把它们注册到 `agentAtelier.views`。 */
export const ATELIER_VIEW_COMPONENTS: Readonly<Record<AtelierViewId, (props: AtelierViewsOwner) => ReactNode>> = {
  agents: AgentsEntry,
  models: ModelsEntry,
  prompts: PromptsEntry,
  history: HistoryEntry,
}
