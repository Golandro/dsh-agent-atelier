/**
 * List chunk entry (ticket 05) — `lib/client.list.js`.
 *
 * 原型 Agent 列表的移植：TanStack Table v9（函数式 feature API）＋ 冻结的
 * 单点列表求值器 `evaluateAgentQuery`。UI 状态（搜索词 / 层筛选 / 排序 /
 * 视图模式）组装成 11 冻结词表的 `AgentListQuery` 交给求值器，表实例只做
 * 状态容器（manualSorting / manualFiltering，行模型管线直通），不做第二次
 * 过滤排序——同一份查询口径只有一个解释者。chunk 源码层自包含（不 import 主 bundle
 * 或其他 chunk；产物层可共享 Vite 拆出的共享 chunk），平台注入的外部依赖
 * 只有 React 运行时面（`react`；源码若用 JSX，automatic 转换还会合成
 * `react/jsx-runtime`，同一份平台面）与宿主平台模块 `ui-primitives`（控件经宿主
 * 加载器解析）；样式由主 bundle 与本包 chunk 共享的宿主原语样式注入，这里只挂布局类名。
 *
 * 票 #217：入口只做薄容器；状态 / 求值 / 表引擎在 use-agent-list.ts，纯视图在
 * list-view.tsx。
 */
import { AgentListViewLayout } from './list-view.tsx'
import { useAgentList } from './use-agent-list.ts'

import type { ReactNode } from 'react'
import type { AgentListViewProps } from '../../../dsh/client/chunk-contracts.ts'

export function AgentListView(props: AgentListViewProps): ReactNode {
  const model = useAgentList(props)
  return <AgentListViewLayout {...model} />
}
