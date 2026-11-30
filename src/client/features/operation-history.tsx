/**
 * 「操作历史」视图（票 05；由原「最近写入」状态栏升格为页签）。
 *
 * - 只呈现真实 commit 产生的 WriteReport（逐文件 ok / 失败 + code + message）；
 * - 顺带展示待写入 plan 的 entries 预览 chips（确认交互在编辑器 chrome 里）；
 * - 原型的虚拟 FS 与操作日志不移植（Q2 最小口径）。
 *
 * 刷新目录入口已移到面板头部；本视图只呈现数据，不再自带工具栏/折叠态。
 */
/** @jsxRuntime automatic @jsxImportSource react */
import { createElement as h } from 'react'
import { nsClass } from '../ui-core/class-names.ts'
import { panelViewId } from '../ui-core/panel-types.ts'
import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import { diagnosticText } from '../../control/diagnostic-text.ts'
import type { WritePlan, WriteReport } from '../../control/index.ts'
import type { ReactNode } from 'react'

/** 本组件的译者座位（票 #102）。 */
type HistoryT = AtelierT<AtelierKey, AtelierDict>

export interface OperationHistoryProps {
  /** 译者座位（票 #102）：标题、计数、空态与逐条报告都从这里取。 */
  readonly t: HistoryT
  /** 待写入预览（plan 成功后出现）；null 表示当前没有待确认的写入。 */
  readonly plan: WritePlan | null
  /** 历史报告，最新在前；每条带写入时的工作空间名（票 37，视图侧包装，不改 WriteReport）。 */
  readonly reports: readonly HistoryEntry[]
  /** 页签未选中时保持挂载（不丢滚动位置），由 hidden 属性隐藏。 */
  readonly hidden?: boolean
}

/** 一条操作历史：报告 + 产生它时的范围标签。 */
export interface HistoryEntry {
  readonly report: WriteReport
  /** 写入时的范围名：工作区标题或「用户全局」。 */
  readonly workspace: string
}

export function OperationHistory(props: OperationHistoryProps): ReactNode {
  const fileCount = props.reports.reduce((n, entry) => n + entry.report.results.length, 0)
  const empty = props.reports.length === 0 && props.plan === null

  return h('section',
    {
      className: nsClass('history-view'),
      id: panelViewId('history'),
      role: 'tabpanel',
      'aria-labelledby': 'panel-tab-history',
      hidden: props.hidden === true,
    },
    h('div', { className: 'history-head' },
      h('h2', { className: 'history-title' }, props.t('history.title')),
      h('span', { className: 'dim' }, props.t('history.count', {
        reports: String(props.reports.length),
        files: String(fileCount),
      }))),
    h('div', { className: 'history-body' },
      props.plan !== null && props.plan.entries.length > 0 && renderPendingPlan(props.t, props.plan),
      empty
        ? h('div', { className: 'dim history-empty' }, props.t('history.empty'))
        : props.reports.map((entry, index) => renderReport(props.t, entry, index))))
}

/** 待写入预览：逐 entry 一个 chip（文件 · 覆盖块），确认按钮在编辑器 chrome。 */
function renderPendingPlan(t: HistoryT, plan: WritePlan): ReactNode {
  return h('section', { className: 'history-sec' },
    h('h5', null, t('history.pendingTitle', { count: String(plan.entries.length) })),
    h('div', { className: 'plan-chips' },
      plan.entries.map((entry, i) => h('span', { key: i, className: 'plan-chip' },
        h('code', null, entry.file), ` · ${entry.blockIds.join(' / ')}`))))
}

/** 一次 commit 的 WriteReport：逐文件 ok / 失败（code + message）。 */
function renderReport(t: HistoryT, entry: HistoryEntry, index: number): ReactNode {
  return h('section', { key: index, className: 'history-sec' },
    h('h5', null,
      t('history.entryIndex', { index: String(index + 1) }), ' ',
      h('span', { className: 'tag tag-scope' }, entry.workspace)),
    entry.report.results.map((result, i) => {
      const file = result.ok ? result.file : (result.file ?? t('history.unknownFile'))
      return h('div', { key: i, className: 'write-row' },
        h('span', { className: `tag ${result.ok ? 'tag-ok' : 'tag-err'}` }, result.ok ? t('history.written') : t('history.failed')),
        h('code', { className: 'fs-path' }, file),
        !result.ok && h('span', { className: 'dim' }, `${result.code} · ${diagnosticText(t, result, result.message)}`))
    }))
}
