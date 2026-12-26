/**
 * Agent 列表的纯视图布局（票 #217 从 list/index.tsx 拆出）。
 *
 * 只收纯数据与回调：搜索 / 筛选 / 排序控件、空态与行渲染；状态、求值与
 * 表引擎在 use-agent-list.ts 的 hook 里。
 */
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  Input,
  SegmentedControl,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ListPane } from './list-pane.tsx'
import { AgentCard, AgentDetail } from './row-view.tsx'

import type { ChangeEvent, ReactNode } from 'react'
import type { ChunkTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type { AgentListViewModel, LayerFilter, SortKey } from './use-agent-list.ts'

/** 排序键的展示词：issues 用「诊断」（冻结词 issues 指诊断计数）。 */
function sortFieldLabel(t: ChunkTranslator, key: SortKey): string {
  switch (key) {
    case 'name':
      return t('list.sort.field.name')
    case 'layer':
      return t('list.sort.field.layer')
    case 'issues':
      return t('list.sort.field.issues')
    case 'models':
      return t('list.sort.field.models')
  }
}

/** 四个排序轴，顺序即下拉选项顺序。 */
const SORT_KEYS: readonly SortKey[] = ['name', 'layer', 'issues', 'models']

export function AgentListViewLayout(props: AgentListViewModel): ReactNode {
  const { t, snapshot, selected, mode, ui } = props
  return (
    <ListPane
      listRef={props.listRef}
      className={mode === 'content' ? 'agent-list content-mode' : 'agent-list compact-mode'}
      title={t('list.title')}
      count={`${props.rows.length}/${snapshot.agents.length}`}
      headAction={(
        <SegmentedControl
          id="agent-list-view"
          className="seg-control"
          label={t('list.view.group')}
          value={mode}
          options={props.viewOptions}
          onChange={props.onModeChange}
        />
      )}
      tools={(
        <>
          <Input
            className="list-search"
            type="search"
            value={ui.text}
            // 冻结求值器的 haystack 只覆盖 agentName / 显示名 / 描述，占位文案据此收敛。
            placeholder={t('list.search.placeholder')}
            aria-label={t('list.search.label')}
            onChange={(event: ChangeEvent<HTMLInputElement>) => props.onTextChange(event.target.value)}
          />
          <div className="list-filter-row">
            <select
              className="select list-filter"
              value={ui.layer}
              aria-label={t('list.filter.layer.label')}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                props.onLayerChange(event.target.value as LayerFilter)
              }}
            >
              <option value="all">{t('list.filter.layer.all')}</option>
              <option value="project">{t('list.filter.layer.workspace')}</option>
              <option value="user">{t('list.filter.layer.user')}</option>
              <option value="bundled">{t('list.filter.layer.bundled')}</option>
            </select>
            <select
              className="select list-filter"
              value={ui.sort}
              aria-label={t('list.sort.label')}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                props.onSortChange(event.target.value as SortKey)
              }}
            >
              {SORT_KEYS.map((key) => (
                <option key={key} value={key}>{t('list.sort.option', { field: sortFieldLabel(t, key) })}</option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              className="list-sort-dir"
              title={ui.direction === 'asc' ? t('list.sort.ascHint') : t('list.sort.descHint')}
              aria-label={ui.direction === 'asc' ? t('list.sort.asc') : t('list.sort.desc')}
              icon={ui.direction === 'asc'
                ? <IconChevronUpOutlineRegular />
                : <IconChevronDownOutlineRegular />}
              onClick={props.onToggleDirection}
            />
            <Button
              size="sm"
              variant={ui.onlyIssues ? 'primary' : 'outline'}
              aria-pressed={ui.onlyIssues}
              onClick={props.onToggleOnlyIssues}
            >
              {t('list.filter.issues.only')}
            </Button>
          </div>
        </>
      )}
      children={(
        <>
          {/* 空态两档：库里没有 agent（重试走页面壳的 Reload），或有库但筛选无命中。 */}
          {snapshot.agents.length === 0
            ? <div className="list-empty dim">{t('list.empty.noAgents')}</div>
            : props.rows.length === 0
              ? (
                <div className="list-empty dim">
                  {t('list.empty.noMatches')}
                  <Button size="sm" variant="outline" className="list-empty-action" onClick={props.onClearFilters}>{t('list.empty.clear')}</Button>
                </div>
              )
              : null}
          <div className="agent-rows" role="listbox" aria-label={t('list.rows.label')}>
            {props.rows.map((row) => {
              const common = {
                t,
                agent: row.agent,
                selected: selected === row.agent.agentName,
                errors: row.errors,
                hints: row.hints,
                onSelect: () => props.onSelectAgent(row.agent.agentName),
              }
              return mode === 'content' ? <AgentDetail key={row.key} {...common} /> : <AgentCard key={row.key} {...common} />
            })}
          </div>
        </>
      )}
    />
  )
}
