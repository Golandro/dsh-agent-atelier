/**
 * 插件面板的视图状态（票 05；票 60 扩为四个顶层页签；票 #155 页签来源改为
 * 条目元数据、键盘契约交给宿主 SegmentedTabs）。
 *
 * 头部把条目元数据做成页签：`agents` = 智能体列表 + 编辑器（主视图）；
 * `models` = 模型关联（registry chunk）；`prompts` = 系统提示词（同一
 * registry chunk）；`history` = 操作历史。视图都保持挂载，用 hidden 切换。
 * 第三方条目可用任意字符串 id；此处仅保留内置页签的闭集供跨页聚焦路由使用。
 */
import type { AtelierViewId } from '../../dsh/client/slot-contracts.ts'

/** 内置页签 id 的闭集：直接派生自 slot 契约的 `ATELIER_VIEW_IDS`，不维护第二份清单。 */
export type PanelTab = AtelierViewId

/** 页签对应的 tabpanel id；头部 aria-controls 与视图根节点共用这一处（字符串以容纳第三方条目 id）。 */
export function panelViewId(tab: string): string {
  return `panel-view-${tab}`
}

/** invalidate 流程的状态（页面持有；头部只呈现，不参与刷新逻辑）。 */
export type ReloadState =
  | { readonly status: 'idle' }
  | { readonly status: 'reloading' }
  | { readonly status: 'failed'; readonly message: string }
