/**
 * 插件面板头部（票 05；票 37 接入工作空间选择器；票 60 扩为四个页签；票 #95 键化；
 * 票 #155 页签条换成宿主 `SegmentedTabs`）。
 *
 * 两行：
 *   题头行 = 标题（字典键 `panel.title`）+ 右侧工作空间选择器；
 *   页签行 = 主要视图页签（来自条目元数据）靠左，状态区（工作空间提示 / 刷新中的
 *   忙碌态 / 失败信息）与刷新目录靠右。
 *
 * 页签键的 ←/→/Home/End 自动激活与焦点跟随由 `SegmentedTabs` 自己实现；本组件只
 * 把条目元数据投影成 `{ value, label, id, panelId }` 并回传选中的视图 id（不保留
 * 本地键盘处理）。选择器与状态提示都由页面算好（纯 props）：头部不读服务、不推导范围。
 *
 * 票 #157：刷新按钮换成宿主 `Button` + 宿主 icon（普通组件组合，不设 header 扩展点）；
 * 其余状态文本仍是页面算好的只读提示，不换原语。
 *
 * 译者座位：主 bundle 组件经全局译者运行时取 `t` / `T`，头部不接收显式 `t` props。
 */
import { Button, IconRefreshOutlineRegular, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { scopeNoticeText } from '../../control/client-contract/diagnostic-text.ts'
import { nsClass } from '../ui-core/class-names.ts'
import { panelViewId } from '../ui-core/panel-types.ts'
import { useTranslator } from './translator-runtime.tsx'
import { WorkspaceSelect } from './workspace-select.tsx'

import type { SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AtelierView } from '../../dsh/client/slot-contracts.ts'
import type { ReactNode } from 'react'
import type { ReloadState } from '../ui-core/panel-types.ts'
import type { ScopeListStatus, ScopeNotice, WorkspaceChoice } from '../ui-core/workspace-scope.ts'

/** 头部要呈现的范围面（页面算好，头部只画）。 */
export interface PanelHeaderScope {
  readonly choice: WorkspaceChoice
  readonly choices: readonly WorkspaceChoice[]
  readonly status: ScopeListStatus
  /** 已回退 / 列表不可用 / 项目根提示；`undefined` 表示无需提示。 */
  readonly notice?: ScopeNotice | undefined
}

export interface PanelHeaderProps {
  /** 当前视图元数据（条目槽快照的投影）；顺序即页签顺序。 */
  readonly views: readonly AtelierView[]
  /** 当前激活视图 id。 */
  readonly activeViewId: string
  /** 选择视图（点击或键盘由 SegmentedTabs 触发）。 */
  onViewChange(viewId: string): void
  readonly reload: ReloadState
  onRefresh(): void
  readonly scope: PanelHeaderScope
  onSelectWorkspace(choice: WorkspaceChoice): void
}

/**
 * 把视图元数据投影成 SegmentedTabs 的条目（id 对应 panel-tab-<id>，panelId 对应
 * panel-view-<id>）。空列表返回 undefined（不渲染空 tablist）。
 * @param views - 视图元数据。
 * @returns 非空元组或 undefined。
 */
function tabItems(views: readonly AtelierView[]): readonly [SegmentedTab, ...SegmentedTab[]] | undefined {
  const [first, ...rest] = views
  if (first === undefined) return undefined
  const item = (view: AtelierView): SegmentedTab => ({
    value: view.id,
    label: view.label,
    id: `panel-tab-${view.id}`,
    panelId: panelViewId(view.id),
  })
  return [item(first), ...rest.map(item)]
}

export function PanelHeader(props: PanelHeaderProps): ReactNode {
  const { t, T } = useTranslator()
  const reloading = props.reload.status === 'reloading'
  const notice = props.scope.notice
  // 提示的译文只算一次：`title` 与文本节点必须说同一句话。
  const noticeText = notice === undefined ? undefined : scopeNoticeText(t, notice)
  const tabs = tabItems(props.views)

  return (
    <header className={nsClass('panel-header')}>
      <div className="panel-header-top">
        <T k="panel.title" as="div" className="panel-header-title" />
        <WorkspaceSelect
          choice={props.scope.choice}
          choices={props.scope.choices}
          status={props.scope.status}
          warn={notice?.severity === 'warn'}
          onSelect={props.onSelectWorkspace}
        />
      </div>

      <div className="panel-header-tabs-row">
        {tabs !== undefined && (
          <SegmentedTabs
            className="panel-tabs"
            label={t('panel.tabs.label')}
            items={tabs}
            value={props.activeViewId}
            onChange={props.onViewChange}
          />
        )}

        <div className="panel-header-tools">
          {/* 票 #108：提示的文案在**渲染点**翻（数据层只带 textKey + params）。
              走 scopeNoticeText 的闭集键类型——直接写 `t(notice.textKey)` 的实参是
              变量，键提取器会判动态键。`title` 与文本节点用同一份译文。 */}
          {notice !== undefined && (
            <span
              className={`panel-header-status${notice.severity === 'warn' ? ' panel-header-error' : ' dim'}`}
              role="status"
              title={noticeText}
            >
              {noticeText}
            </span>
          )}
          {reloading && <T k="panel.refresh.busy" className="panel-header-status dim" role="status" />}
          {props.reload.status === 'failed' && (
            <span
              className="panel-header-status panel-header-error"
              role="alert"
              title={props.reload.message}
            >
              {t('panel.refresh.failed', { message: props.reload.message })}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            aria-label={t('panel.refresh.label')}
            title={t('panel.refresh.hint')}
            disabled={reloading}
            onClick={props.onRefresh}
            icon={<IconRefreshOutlineRegular />}
          />
        </div>
      </div>
    </header>
  )
}
