/**
 * 别名详情正文（票 64）：池、解析链诊断、使用者 / fan-in 与重映射影响预览。
 *
 * 视图只渲染宿主已解析的快照与按需读面返回的报告（AliasChainState）；链
 * 诊断不在这里重跑引擎。类名与左侧列表同口径，样式仍由主 bundle 注入。
 */
/** @jsxRuntime automatic @jsxImportSource react */
import { createElement as h, Fragment } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import type { PanelFocus, RegistryDestination } from '../../../dsh/client/chunk-contracts.ts'
import type { ControlSnapshot } from '../../../control/index.ts'
import type { AliasRow, RegistrySpace } from './registry-model.ts'
import { healthLabel, layerRelationLabel, registryLayerLabel } from './registry-model.ts'
import { spaceLabel } from './model-links.ts'
import {
  activeRemapOption,
  aliasCandidatesOf,
  candidateRouteLabel,
  candidateSkipText,
  chainForAlias,
  chainVerdictOf,
  effortSourceLabel,
  healthTagClass,
  poolHealthOf,
  poolReasonLabel,
  poolStateLabel,
  poolStateTagClass,
  remapOptionsOf,
  remapPreviewOf,
} from './alias-detail.ts'

import type { AliasChainCandidate, AliasChainState } from './alias-detail.ts'
import type { RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'

export interface AliasDetailProps {
  /** 译者座位（票 #100）：展示词助手收它、返回译文。 */
  readonly t: RegistryTranslator
  readonly snapshot: ControlSnapshot
  readonly row: AliasRow
  readonly space: RegistrySpace
  readonly chain: AliasChainState
  readonly remapTarget: string | null
  readonly onRetryChain?: (() => void) | undefined
  readonly onRemapTarget?: ((name: string) => void) | undefined
  readonly onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
}

/** 详情的事实行；模型条目详情也复用这一个（票 66 再扩字段）。 */
export interface FactProps {
  readonly label: string
  readonly children?: ReactNode
}

export function Fact(props: FactProps): ReactNode {
  return h(
    'div',
    { className: 'model-fact' },
    h('dt', null, props.label),
    h('dd', null, props.children),
  )
}

/** 别名详情的全部正文；调用方只负责标题栏（身份 / 复制 / 关闭）。 */
export function AliasDetailBody(props: AliasDetailProps): ReactNode {
  const row = props.row
  const chain = chainForAlias(props.chain, row.name)
  const candidates = chain.status === 'ready' ? aliasCandidatesOf(chain.report, row.name) : []
  return h(
    'div',
    { className: 'alias-detail' },
    h(
      'dl',
      { className: 'model-facts' },
      h(Fact, { label: props.t('registry.fact.space') }, spaceLabel(props.t, props.space) + ' · ' + registryLayerLabel(props.t, row.source)),
      h(Fact, { label: props.t('registry.fact.file') }, h('code', null, row.path ?? props.t('registry.row.path.builtIn'))),
      h(Fact, { label: props.t('registry.fact.target') }, h(AliasTargetFact, { t: props.t, row, onRequestFocus: props.onRequestFocus })),
      h(Fact, { label: props.t('registry.fact.layerRelation') }, row.layer.kind === 'none' ? props.t('registry.relation.none') : layerRelationLabel(props.t, row.layer)),
    ),
    h(AliasPoolSection, { t: props.t, row, candidates }),
    h(ChainSection, { t: props.t, row, chain, candidates, onRetryChain: props.onRetryChain }),
    h(UsersSection, { t: props.t, row, onRequestFocus: props.onRequestFocus }),
    h(FanInSection, { t: props.t, row, onRequestFocus: props.onRequestFocus }),
    h(RemapSection, {
      t: props.t,
      snapshot: props.snapshot,
      row,
      remapTarget: props.remapTarget,
      onRequestFocus: props.onRequestFocus,
      onRemapTarget: props.onRemapTarget,
    }),
  )
}

interface AliasTargetFactProps {
  readonly t: RegistryTranslator
  readonly row: AliasRow
  readonly onRequestFocus: AliasDetailProps['onRequestFocus']
}

function AliasTargetFact(props: AliasTargetFactProps): ReactNode {
  const target = props.row.selectedTarget
  if (target === undefined) return h('span', { className: 'dim' }, props.t('registry.alias.noTarget'))
  return h(
    Fragment,
    null,
    h('code', null, target.name),
    h('span', { className: 'dim' }, ' · ' + (target.route ?? props.t('registry.alias.routeUnknown'))),
    h(
      'button',
      {
        type: 'button',
        className: 'btn btn-sm alias-jump',
        'data-jump': 'model',
        'aria-label': props.t('registry.alias.locateModelAria', { name: target.name }),
        onClick: () => props.onRequestFocus?.({ kind: 'model', name: target.name }, 'models'),
      },
      props.t('registry.alias.openModel'),
    ),
  )
}

interface AliasPoolSectionProps {
  readonly t: RegistryTranslator
  readonly row: AliasRow
  readonly candidates: readonly AliasChainCandidate[]
}

function AliasPoolSection(props: AliasPoolSectionProps): ReactNode {
  return h(
    'section',
    { className: 'detail-sec' },
    h('h5', { className: 'detail-sec-title' }, props.t('registry.alias.pool.title', { count: String(props.row.targets.length) })),
    h(
      'ol',
      { className: 'alias-pool' },
      props.row.pool.map((entry) => {
        const health = poolHealthOf(entry, props.candidates)
        return h(
          'li',
          {
            key: String(entry.index) + entry.name,
            className: 'alias-pool-row',
            'data-alias-pool': entry.name,
          },
          h('span', { className: 'alias-pool-index', 'aria-hidden': true }, String(entry.index + 1)),
          h('code', { className: 'alias-pool-name' }, entry.name),
          h('span', { className: 'tag ' + poolStateTagClass(entry.state) }, poolStateLabel(props.t, entry.state)),
          h(
            'span',
            { className: 'tag ' + healthTagClass(health), title: props.t('registry.alias.healthTitle') },
            healthLabel(props.t, health),
          ),
          h('span', { className: 'alias-pool-reason' }, poolReasonLabel(props.t, entry)),
          entry.route === undefined ? null : h('code', { className: 'alias-pool-route' }, entry.route),
        )
      }),
    ),
  )
}

interface ChainSectionProps {
  readonly t: RegistryTranslator
  readonly row: AliasRow
  readonly chain: AliasChainState
  readonly candidates: readonly AliasChainCandidate[]
  readonly onRetryChain: AliasDetailProps['onRetryChain']
}

function ChainSection(props: ChainSectionProps): ReactNode {
  return h(
    'section',
    { className: 'detail-sec' },
    h('h5', { className: 'detail-sec-title' }, props.t('registry.alias.chain.title')),
    chainBody(props),
  )
}

function chainBody(props: ChainSectionProps): ReactNode {
  const chain = props.chain
  if (props.row.users.length === 0) {
    return h('p', { className: 'dim alias-chain-note' }, props.t('registry.alias.chain.noUsers'))
  }
  if (chain.status === 'idle') {
    return h('p', { className: 'dim alias-chain-note' }, props.t('registry.alias.chain.idle'))
  }
  if (chain.status === 'loading') {
    return h('p', { className: 'alias-chain-status', role: 'status' }, props.t('registry.alias.chain.loading', { agent: chain.agent }))
  }
  if (chain.status === 'error') {
    return h(
      'div',
      { className: 'alias-chain-error', role: 'alert' },
      h('p', null, props.t('registry.alias.chain.failed', { message: chain.message })),
      props.onRetryChain === undefined
        ? null
        : h('button', { type: 'button', className: 'btn btn-sm', onClick: props.onRetryChain }, props.t('shell.retry')),
    )
  }
  const verdict = chainVerdictOf(props.t, chain.report, props.row.name, chain.exhausted)
  return h(
    'details',
    { className: 'alias-chain-diag' },
    h('summary', null, props.t('registry.alias.chain.titleWithAgent', { agent: chain.agent })),
    h(
      'div',
      { className: 'alias-chain-body' },
      h('div', { className: 'alias-chain-verdict' }, h('span', { className: 'tag tag-' + verdict.tone }, verdict.text)),
      chain.exhausted
        ? h('p', { className: 'alias-chain-warn', role: 'alert' }, props.t('registry.alias.chain.exhaustedWarn'))
        : null,
      h(
        'p',
        { className: 'dim alias-chain-note' },
        props.t('registry.alias.chain.summary', {
          count: String(props.candidates.length),
          source: effortSourceLabel(props.t, chain.report.effortSource),
        }),
      ),
      props.candidates.length === 0
        ? h('p', { className: 'dim' }, props.t('registry.alias.chain.noCandidates'))
        : h(
            'ol',
            { className: 'alias-chain-candidates' },
            props.candidates.map((candidate, index) => h(AliasCandidateRow, { key: index, t: props.t, candidate })),
          ),
      h('p', { className: 'dim alias-chain-note' }, props.t('registry.alias.chain.sourceNote')),
    ),
  )
}

interface AliasCandidateRowProps {
  readonly t: RegistryTranslator
  readonly candidate: AliasChainCandidate
}

function AliasCandidateRow(props: AliasCandidateRowProps): ReactNode {
  const candidate = props.candidate
  return h(
    'li',
    { className: 'alias-chain-candidate' },
    h('code', null, candidateRouteLabel(props.t, candidate)),
    h('span', { className: 'tag ' + healthTagClass(candidate.health) }, healthLabel(props.t, candidate.health)),
    h('span', { className: 'alias-chain-skip' }, candidateSkipText(props.t, candidate)),
    candidate.modelName === undefined
      ? null
      : h('span', { className: 'dim' }, props.t('registry.alias.chain.entry', { name: candidate.modelName })),
  )
}

interface JumpSectionProps {
  readonly t: RegistryTranslator
  readonly row: AliasRow
  readonly onRequestFocus: AliasDetailProps['onRequestFocus']
}

function UsersSection(props: JumpSectionProps): ReactNode {
  return h(
    'section',
    { className: 'detail-sec' },
    h('h5', { className: 'detail-sec-title' }, props.t('registry.alias.users.title', { count: String(props.row.users.length) })),
    props.row.users.length === 0
      ? h('p', { className: 'dim' }, props.t('registry.alias.chain.noUsers'))
      : h(
          'div',
          { className: 'alias-chips' },
          props.row.users.map((name) => h(
            'button',
            {
              key: name,
              type: 'button',
              className: 'btn btn-sm alias-chip',
              'data-jump': 'agent',
              'aria-label': props.t('registry.model.locateAgentAria', { name }),
              onClick: () => props.onRequestFocus?.({ kind: 'agent', name }),
            },
            name,
          )),
        ),
  )
}

function FanInSection(props: JumpSectionProps): ReactNode {
  return h(
    'section',
    { className: 'detail-sec' },
    h('h5', { className: 'detail-sec-title' }, props.t('registry.model.fanInTitle')),
    props.row.fanIn.length === 0
      ? h('p', { className: 'dim' }, props.t('registry.model.fanInEmpty'))
      : h(
          'div',
          { className: 'alias-chips' },
          props.row.fanIn.map((alias) => h(
            'button',
            {
              key: alias.alias,
              type: 'button',
              className: 'btn btn-sm alias-chip',
              'data-jump': 'alias',
              'aria-label': props.t('registry.model.locateAliasAria', { name: alias.alias }),
              onClick: () => props.onRequestFocus?.({ kind: 'alias', name: alias.alias }, 'models'),
            },
            alias.alias,
          )),
        ),
  )
}

interface RemapSectionProps {
  readonly t: RegistryTranslator
  readonly snapshot: ControlSnapshot
  readonly row: AliasRow
  readonly remapTarget: string | null
  readonly onRequestFocus: AliasDetailProps['onRequestFocus']
  readonly onRemapTarget: AliasDetailProps['onRemapTarget']
}

function RemapSection(props: RemapSectionProps): ReactNode {
  const options = remapOptionsOf(props.snapshot, props.row)
  const active = activeRemapOption(options, props.remapTarget)
  const preview = active === undefined
    ? undefined
    : remapPreviewOf(props.snapshot, props.row, active.name)
  // 嵌套的 t() 会被键提取器吞掉（简报 §11）：先取到局部变量，外层占位符照样填。
  const noCurrent = props.t('registry.alias.remap.noCurrent')
  return h(
    'section',
    { className: 'detail-sec' },
    h('h5', { className: 'detail-sec-title' }, props.t('registry.alias.remap.title')),
    options.length === 0
      ? h('p', { className: 'dim' }, props.t('registry.alias.remap.empty'))
      : h(
          'select',
          {
            className: 'select',
            value: active?.name ?? '',
            'aria-label': props.t('registry.alias.remap.label'),
            onChange: (event: ChangeEvent<HTMLSelectElement>) => props.onRemapTarget?.(event.target.value),
          },
          options.map((option) => h(
            'option',
            { key: option.name, value: option.name },
            option.current ? props.t('registry.alias.remap.current', { name: option.name }) : option.name,
          )),
        ),
    preview === undefined
      ? null
      : h(
          'div',
          { className: 'alias-impact' },
          h('div', null, props.t('registry.alias.remap.newTarget', { name: preview.target.name, route: preview.target.route })),
          h(
            'div',
            { className: 'dim' },
            preview.current
              ? props.t('registry.alias.remap.unchanged')
              : props.t('registry.alias.remap.changed', {
                  from: props.row.selectedTarget?.name ?? noCurrent,
                  to: preview.target.name,
                }),
          ),
          h('div', null, props.t('registry.alias.remap.affected', { count: String(preview.affected.length) })),
          preview.affected.length === 0
            ? h('p', { className: 'dim' }, props.t('registry.alias.remap.noAffected'))
            : h(
                'div',
                { className: 'alias-chips' },
                preview.affected.map((name) => h(
                  'button',
                  {
                    key: name,
                    type: 'button',
                    className: 'btn btn-sm alias-chip',
                    'data-jump': 'agent',
                    'aria-label': props.t('registry.model.locateAgentAria', { name }),
                    onClick: () => props.onRequestFocus?.({ kind: 'agent', name }),
                  },
                  name,
                )),
              ),
          h('p', { className: 'alias-impact-note' }, props.t('registry.alias.remap.note')),
        ),
  )
}
