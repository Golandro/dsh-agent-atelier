/**
 * 「操作历史」视图（票 05；由原「最近写入」状态栏升格为页签）。
 *
 * - 只呈现真实 commit 产生的 WriteReport（逐文件 ok / 失败 + code + message）；
 * - 顺带展示待写入 plan 的 entries 预览 chips（确认交互在编辑器 chrome 里）；
 * - 原型的虚拟 FS 与操作日志不移植（Q2 最小口径）。
 *
 * 刷新目录入口已移到面板头部；本视图只呈现数据，不再自带工具栏/折叠态。
 *
 * 票 #157：标签换成宿主 `Tag`（范围 / 成功 / 失败三档 tone），视图布局不变。
 */
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { nsClass } from '../ui-core/class-names.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { panelViewId } from '../ui-core/panel-types.ts'
import type { AtelierDict, AtelierKey, AtelierT } from '../locales/index.ts'
import { diagnosticText } from '../../control/client-contract/diagnostic-text.ts'
import type { WritePlan } from '../../control/index.ts'
import type { DiagnosticWire } from '../../contract/index.ts'
import type { ReactNode } from 'react'
import type { BoundTransText } from '../ui-react/trans-text.tsx'

/** 本组件的译者座位（票 #102）。 */
type HistoryT = AtelierT<AtelierKey, AtelierDict>

export interface OperationHistoryProps {
  /** 待写入预览（plan 成功后出现）；null 表示当前没有待确认的写入。 */
  readonly plan: WritePlan | null
  /** 历史报告，最新在前；每条带写入时的工作空间名（票 37，视图侧包装，不改 WriteReport）。 */
  readonly reports: readonly HistoryEntry[]
  /** 页签未选中时保持挂载（不丢滚动位置），由 hidden 属性隐藏。 */
  readonly hidden?: boolean
}

/** 一条写入结果行（新后端资源写的成功行 / 报告行 / 拒绝行统一成这一形状）。 */
export interface HistoryResultRow extends DiagnosticWire {
  readonly ok: boolean
  readonly file?: string | undefined
  readonly unchanged?: boolean | undefined
  readonly code?: string | undefined
  readonly message?: string | undefined
}

/** 一条操作历史：结果行 + 产生它时的范围标签。 */
export interface HistoryEntry {
  readonly results: readonly HistoryResultRow[]
  /** 写入时的范围名：工作区标题或「用户全局」。 */
  readonly workspace: string
}

export function OperationHistory(props: OperationHistoryProps): ReactNode {
  const { t, T } = useTranslator()
  const fileCount = props.reports.reduce((n, entry) => n + entry.results.length, 0)
  const empty = props.reports.length === 0 && props.plan === null

  return (
    <section
      className={nsClass('history-view')}
      id={panelViewId('history')}
      role="tabpanel"
      aria-labelledby="panel-tab-history"
      hidden={props.hidden === true}
    >
      <div className="history-head">
        <h2 className="history-title">{t('history.title')}</h2>
        <span className="dim">
          {t('history.count', {
            reports: String(props.reports.length),
            files: String(fileCount),
          })}
        </span>
      </div>
      <div className="history-body">
        {props.plan !== null && props.plan.entries.length > 0 && renderPendingPlan(T, props.plan)}
        {empty
          ? <div className="dim history-empty">{t('history.empty')}</div>
          : props.reports.map((entry, index) => renderReport(t, entry, index))}
      </div>
    </section>
  )
}

/** 待写入预览：逐 entry 一个 chip（文件 · 覆盖块），确认按钮在编辑器 chrome。 */
function renderPendingPlan(T: BoundTransText, plan: WritePlan): ReactNode {
  return (
    <section className="history-sec">
      <T k="history.pendingTitle" as="h5" params={{ count: String(plan.entries.length) }} />
      <div className="plan-chips">
        {plan.entries.map((entry, i) => (
          <span key={i} className="plan-chip">
            <code>{entry.file}</code>
            {` · ${entry.blockIds.join(' / ')}`}
          </span>
        ))}
      </div>
    </section>
  )
}

/** 一次提交的结果行：逐文件 ok / 失败（code + message）。 */
function renderReport(t: HistoryT, entry: HistoryEntry, index: number): ReactNode {
  return (
    <section key={index} className="history-sec">
      <h5>
        {t('history.entryIndex', { index: String(index + 1) })}
        {' '}
        <Tag tone="neutral">{entry.workspace}</Tag>
      </h5>
      {entry.results.map((result, i) => {
        const file = result.file ?? t('history.unknownFile')
        return (
          <div key={i} className="write-row">
            <Tag tone={result.ok ? 'success' : 'danger'}>
              {result.ok ? t('history.written') : t('history.failed')}
            </Tag>
            <code className="fs-path">{file}</code>
            {!result.ok && (
              <span className="dim">
                {`${result.code ?? ''} · ${diagnosticText(t, result, result.message ?? '')}`}
              </span>
            )}
          </div>
        )
      })}
    </section>
  )
}
