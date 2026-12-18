/**
 * 插件面板头部（票 05；票 37 接入工作空间选择器；票 60 扩为四个页签；票 #95 键化）。
 *
 * 两行：
 *   题头行 = 标题（字典键 `panel.title`）+ 右侧工作空间选择器；
 *   页签行 = 主要页签（智能体 / 模型关联 / 系统提示词 / 操作历史）靠左，状态区
 *   （工作空间提示 / 刷新中的忙碌态 / 失败信息）与刷新目录靠右。
 *
 * 页签键键盘契约：←/→ 循环、Home/End 首尾，自动激活并把焦点带到新页签
 * （纯规则在 panel-types.ts 的 panelTabKey；带修饰键的组合直接放行）。
 *
 * 选择器与状态提示都由页面算好（纯 props）：头部不读服务、不推导范围，
 * 静态渲染测试因此能覆盖三态（就绪 / 已回退 / 列表不可用）。
 *
 * 译者座位 `t` 是纯 prop（票 #95）：头部不知道字典从哪来，测试注入中文字典，
 * 宿主渲染器注入按活动语言绑定的座位——同一份组件代码两边都成立。
 */
import { scopeNoticeText } from '../../control/diagnostic-text.ts'
import { nsClass } from '../ui-core/class-names.ts'
import { panelTabKey, panelViewId } from '../ui-core/panel-types.ts'
import { createTransText } from './trans-text.tsx'
import { WorkspaceSelect } from './workspace-select.tsx'

import type { AtelierDict, AtelierKey, AtelierT, NoParamKeys } from '../locales/index.ts'
import type { KeyboardEvent, ReactNode } from 'react'
import type { PanelTab, ReloadState } from '../ui-core/panel-types.ts'
import type { ScopeListStatus, ScopeNotice, WorkspaceChoice } from '../ui-core/workspace-scope.ts'

/** 页签文案的键：无占位符的那一族（有占位符的键不能当页签名，类型层直接挡掉）。 */
type TabKey = NoParamKeys<AtelierKey, AtelierDict>

const TABS: readonly { readonly id: PanelTab; readonly key: TabKey }[] = [
  { id: 'agents', key: 'panel.tab.agents' },
  { id: 'models', key: 'panel.tab.models' },
  { id: 'prompts', key: 'panel.tab.prompts' },
  { id: 'history', key: 'panel.tab.history' },
]

/** 头部要呈现的范围面（页面算好，头部只画）。 */
export interface PanelHeaderScope {
  readonly choice: WorkspaceChoice
  readonly choices: readonly WorkspaceChoice[]
  readonly status: ScopeListStatus
  /** 已回退 / 列表不可用 / 项目根提示；`undefined` 表示无需提示。 */
  readonly notice?: ScopeNotice | undefined
}

export interface PanelHeaderProps {
  readonly tab: PanelTab
  onTab(tab: PanelTab): void
  readonly reload: ReloadState
  onRefresh(): void
  readonly scope: PanelHeaderScope
  onSelectWorkspace(choice: WorkspaceChoice): void
  /** 译者座位（票 #95）：面板标题、页签名与状态区文案都从这里取。 */
  readonly t: AtelierT<AtelierKey, AtelierDict>
}

export function PanelHeader(props: PanelHeaderProps): ReactNode {
  const { t } = props
  const reloading = props.reload.status === 'reloading'
  const notice = props.scope.notice
  // 提示的译文只算一次：`title` 与文本节点必须说同一句话。
  const noticeText = notice === undefined ? undefined : scopeNoticeText(t, notice)

  const handleTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // 不抢浏览器 / 操作系统的修饰键组合。
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const index = TABS.findIndex((tab) => tab.id === props.tab)
    const move = panelTabKey(index, TABS.length, event.key)
    if (!move.handled) return
    event.preventDefault()
    const next = TABS[move.next]
    if (next === undefined) return
    props.onTab(next.id)
    // 自动激活：焦点跟着新页签走（未选中的 -1 项本来就不可聚焦）。
    event.currentTarget.ownerDocument.getElementById(`panel-tab-${next.id}`)?.focus()
  }

  const T = createTransText(t)

  return (
    <header className={nsClass('panel-header')}>
      <div className="panel-header-top">
        <T k="panel.title" as="div" className="panel-header-title" />
        <WorkspaceSelect
          t={props.t}
          choice={props.scope.choice}
          choices={props.scope.choices}
          status={props.scope.status}
          warn={notice?.severity === 'warn'}
          onSelect={props.onSelectWorkspace}
        />
      </div>

      <div className="panel-header-tabs-row">
        <div
          className="panel-tabs"
          role="tablist"
          aria-label={t('panel.tabs.label')}
          onKeyDown={handleTabsKeyDown}
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`panel-tab-${tab.id}`}
              className={`panel-tab${props.tab === tab.id ? ' active' : ''}`}
              aria-selected={props.tab === tab.id}
              aria-controls={panelViewId(tab.id)}
              tabIndex={props.tab === tab.id ? 0 : -1}
              onClick={() => props.onTab(tab.id)}
            >
              {t(tab.key)}
            </button>
          ))}
        </div>

        <div className="panel-header-tools">
          {/* 票 #108：提示的文案在**渲染点**翻（数据层只带 textKey + params）。
              走 scopeNoticeText 的闭集 switch——直接写 `t(notice.textKey)` 的实参是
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
          <button
            type="button"
            className="btn btn-sm btn-icon panel-refresh"
            aria-label={t('panel.refresh.label')}
            title={t('panel.refresh.hint')}
            disabled={reloading}
            onClick={props.onRefresh}
          >
            ↻
          </button>
        </div>
      </div>
    </header>
  )
}
