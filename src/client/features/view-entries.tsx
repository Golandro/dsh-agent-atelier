/**
 * 四个内置视图条目的薄适配层（票 #155）。
 *
 * 每个条目只拿 owner `{ activeViewId }`；共享状态从主页面提供的 React 上下文读取，
 * 再以纯 props 交给对应业务视图（`views.tsx`）。条目本身不读宿主 renderer、不读
 * 服务，也不把渲染器细节带进业务组件；连接器在 `apply` 时把它们同步注册到
 * `agentAtelier.views`。
 */
import { useViewRuntime } from './view-runtime.tsx'
import { AgentsView, HistoryView, ModelsView, PromptsView } from './views.tsx'

import type { AtelierViewId, AtelierViewsOwner } from '../../dsh/client/slot-contracts.ts'
import type { ReactNode } from 'react'

function AgentsEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  return <AgentsView activeViewId={activeViewId} {...runtime.agents} />
}

function ModelsEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  return <ModelsView activeViewId={activeViewId} {...runtime.models} />
}

function PromptsEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  return <PromptsView activeViewId={activeViewId} {...runtime.prompts} />
}

function HistoryEntry({ activeViewId }: AtelierViewsOwner): ReactNode {
  const runtime = useViewRuntime()
  return <HistoryView activeViewId={activeViewId} {...runtime.history} />
}

/** 四个内置条目的入口组件；连接器把它们注册到 `agentAtelier.views`。 */
export const ATELIER_VIEW_COMPONENTS: Readonly<Record<AtelierViewId, (props: AtelierViewsOwner) => ReactNode>> = {
  agents: AgentsEntry,
  models: ModelsEntry,
  prompts: PromptsEntry,
  history: HistoryEntry,
}
