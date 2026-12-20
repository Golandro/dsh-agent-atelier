/**
 * 模型关联列表的一行（票 63）：两行结构，全部字段来自 registry-model 的行。
 *
 * 第一行：名称 / 目标（模型条目行是 provider-model）/ provider-model / 引用计数；
 * 第二行：层标签 / 状态与遮蔽标注 / path。行本身是 listbox 的 option；选中态
 * 只由父级传入，箭头键与 Enter 的语义在页面层。
 */
import type { ReactNode } from 'react'
import { PathLabel, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { layerRelationLabel, registryLayerLabel } from './registry-model.ts'
import type { RegistryRow } from '../../../control/index.ts'
import { toneOf } from './tag-tone.ts'
import type { RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'
import {
  aliasTargetLabel,
  relationTagClass,
  rowAriaLabel,
  rowIssueTags,
  rowPathLabel,
  rowRefCount,
  rowRefLabel,
  rowRoute,
  sourceTagClass,
} from './model-links.ts'

export interface ModelRowViewProps {
  /** 译者座位（票 #100）。 */
  readonly t: RegistryTranslator
  readonly row: RegistryRow
  readonly selected: boolean
  /** 列表的 roving tab stop：选中行不可见时落在可见首行，保证 Tab 仍能进入列表。 */
  readonly tabStop: boolean
  readonly onSelect: () => void
}

export function ModelRowView(props: ModelRowViewProps): ReactNode {
  const row = props.row
  const route = rowRoute(row)
  const target = row.kind === 'alias'
    ? aliasTargetLabel(props.t, row)
    : route ?? props.t('registry.row.route.undeclared')
  const relationClass = relationTagClass(row.layer.kind)
  const tags = rowIssueTags(props.t, row)
  const refCount = rowRefCount(row)
  const pathLabel = rowPathLabel(props.t, row)

  return (
    <button
      type="button"
      role="option"
      aria-selected={props.selected}
      aria-label={rowAriaLabel(props.t, row)}
      data-model-row={row.key}
      tabIndex={props.tabStop ? 0 : -1}
      className={`model-row${props.selected ? ' selected' : ''}`}
      onClick={props.onSelect}
    >
      <span className="model-row-main">
        <span className="model-row-name" title={row.name}>{row.name}</span>
        <span className="model-row-target" title={target}>{target}</span>
        {row.kind === 'alias' && route !== undefined
          ? <span className="model-row-route" title={route}>{route}</span>
          : null}
        <span className="model-row-flex" />
        <Tag tone={refCount === 0 ? 'quiet' : 'info'} className="model-ref-count">
          {rowRefLabel(props.t, row)}
        </Tag>
      </span>
      <span className="model-row-sub">
        <Tag tone={toneOf(sourceTagClass(row.source))}>{registryLayerLabel(props.t, row.source)}</Tag>
        {tags.map((tag) => <Tag key={tag.text} tone={toneOf(tag.className)}>{tag.text}</Tag>)}
        {relationClass === null
          ? null
          : <Tag tone={toneOf(relationClass)}>{layerRelationLabel(props.t, row.layer)}</Tag>}
        <PathLabel path={pathLabel} className="model-row-path" />
      </span>
    </button>
  )
}
