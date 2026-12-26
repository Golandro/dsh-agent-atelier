/**
 * 智能体工作区的纯视图布局（票 #217 从 AgentsWorkspace 拆出）。
 *
 * 只收纯 props：页头 + 测量锚点容器 + renderViews 子槽；状态与回调由
 * use-agents-workspace.ts 编排，容器组件把 ViewRuntime 上下文包在外层。
 */
import { nsClass } from '../ui-core/class-names.ts'
import { PanelHeader } from '../ui-react/panel-header.tsx'

import type { ReactNode, RefObject } from 'react'
import type { AtelierView, AtelierViewsOwner } from '../../dsh/client/slot-contracts.ts'
import type { ReloadState } from '../ui-core/panel-types.ts'
import type { WorkspaceChoice } from '../ui-core/workspace-scope.ts'
import type { PanelHeaderScope } from '../ui-react/panel-header.tsx'

export interface AgentsWorkspaceViewProps {
  readonly views: readonly AtelierView[]
  readonly activeViewId: string
  onViewChange(viewId: string): void
  readonly reload: ReloadState
  onRefresh(): void
  readonly scope: PanelHeaderScope
  onSelectWorkspace(choice: WorkspaceChoice): void
  readonly containerRef: RefObject<HTMLDivElement | null>
  renderViews(owner: AtelierViewsOwner): ReactNode
}

export function AgentsWorkspaceView(props: AgentsWorkspaceViewProps): ReactNode {
  return (
    <>
      <PanelHeader
        views={props.views}
        activeViewId={props.activeViewId}
        onViewChange={props.onViewChange}
        reload={props.reload}
        onRefresh={props.onRefresh}
        scope={props.scope}
        onSelectWorkspace={props.onSelectWorkspace}
      />

      {/* 测量锚点放在始终可见的 wrapper：切到其它视图时 .agents-page 虽然 hidden，
          列表宽度仍按面板真实宽度夹取，切回来不会掉回最小值。 */}
      <div className={nsClass('panel-body')} ref={props.containerRef}>
        {props.renderViews({ activeViewId: props.activeViewId })}
      </div>
    </>
  )
}
