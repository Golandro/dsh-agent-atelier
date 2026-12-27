/**
 * 模型条目详情正文（票 66 / 67）：可用开关、组成员与整组动作、被别名指向 /
 * fan-in、触达 agent、sysPrompt 预览、删除门禁与新增表单。
 *
 * 只渲染服务端投影（RegistryView / PromptLineageView）与页面传入的写状态；所有判定走 model-detail.ts 的
 * 纯函数，所有落盘走页面的单一写通道（票 62）。本文件不建样式，类名由主
 * bundle 的 styles.css 认领。
 */
import type { ChangeEvent, ReactNode } from 'react'
import { Button, Checkbox, Input, PathLabel, Pill, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PanelFocus, RegistryDestination, RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type {
  GroupAvailabilityAction,
  GroupFacts,
  GroupMemberFacts,
  ModelRow,
  PromptLineageView,
  RegistrySpace,
  RegistryView,
} from '../../../control/index.ts'
import { formatRoute, layerRelationLabel, registryLayerLabel, sameRoute } from './registry-model.ts'
import { rowPathLabel, sourceTagClass } from './model-links.ts'
import { toneOf } from './tag-tone.ts'
import { Fact } from './alias-detail.tsx'
import {
  deleteGateOf,
  fanInOthersOf,
  groupWriteHeadlineOf,
  groupWriteLinesOf,
  groupWriteToneOf,
  modelPromptOf,
  rejectionLinesOf,
  reportFailureLinesOf,
  writeHeadlineOf,
  writeLinesOf,
  writeToneOf,
} from './model-detail.ts'

import type {
  AddModelCheck,
  AddModelDraft,
  AddModelProblem,
  ModelDeleteGate,
  ModelWriteUi,
} from './model-detail.ts'

export interface ModelDetailBodyProps {
  /** 译者座位（票 #100）：展示词助手收它、返回译文。 */
  readonly t: RegistryTranslator
  /** 服务端继承投影：详情提示词事实来源；缺席时不从快照重建。 */
  readonly lineage: PromptLineageView | null
  readonly view: RegistryView
  readonly row: ModelRow
  readonly space: RegistrySpace
  /** 空间展示词（调用方从 model-links 的 spaceLabel 传下来，避免循环 import）。 */
  readonly spaceName: string
  readonly write?: ModelWriteUi | undefined
  readonly writeBusy?: boolean | undefined
  readonly deleteConfirm: boolean
  readonly onToggleAvailable?: ((available: boolean) => void) | undefined
  /** 整组可用性写面（#269）：缺席时整组开关禁用并显示未接入说明。 */
  readonly onToggleGroup?: ((group: string, action: GroupAvailabilityAction) => void) | undefined
  readonly onRequestDelete?: (() => void) | undefined
  readonly onConfirmDelete?: (() => void) | undefined
  readonly onCancelDelete?: (() => void) | undefined
  readonly onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
}

/**
 * 层关系一格的文案（票 #103）：无冲突时显式说「无同名冲突」，不是留空。
 *
 * 空串是数据的默认值（`kind: 'none'`），UI 必须自己补一句人话——所以这里
 * 判断的是 kind，不是「label 是不是空串」。
 */
function relationText(t: RegistryTranslator, row: ModelRow): string {
  return row.layer.kind === 'none' ? t('registry.relation.none') : layerRelationLabel(t, row.layer)
}

/** 模型详情的全部正文；调用方只负责标题栏。 */
export function ModelDetailBody(props: ModelDetailBodyProps): ReactNode {
  const row = props.row
  const group = props.view.groups?.[row.group]
  const gate = deleteGateOf(props.t, row)
  return (
    <div className="model-detail-model">
      <dl className="model-facts">
        <Fact label={props.t('registry.fact.space')}>{props.spaceName + ' · ' + registryLayerLabel(props.t, row.source)}</Fact>
        <Fact label={props.t('registry.fact.file')}>
          <PathLabel path={rowPathLabel(props.t, row)} />
        </Fact>
        <Fact label={props.t('registry.fact.route')}>
          <code>{formatRoute(row.route)}</code>
          {sameRoute(row.route, row.effectiveRoute) ? null : (
            <span className="dim">{' · ' + props.t('registry.model.effectiveRoute', { route: formatRoute(row.effectiveRoute) })}</span>
          )}
        </Fact>
        <Fact label={props.t('registry.fact.layerRelation')}>{relationText(props.t, row)}</Fact>
        <Fact label={props.t('registry.fact.declared')}>
          {row.declaredAvailable === undefined ? (
            <Tag tone={toneOf('tag-dim')}>{props.t('registry.model.noLayerDeclaration')}</Tag>
          ) : (
            <Tag tone={toneOf(row.declaredAvailable ? 'tag-ok' : 'tag-warn')}>
              {row.declaredAvailable ? props.t('registry.state.available') : props.t('registry.state.disabled')}
            </Tag>
          )}
          <span className="dim">
            {' · ' +
              (row.declaredAvailable === undefined
                ? props.t('registry.model.builtInNoLayer')
                : registryLayerLabel(props.t, row.source) +
                  (row.path === undefined ? '' : ' · ' + row.path))}
          </span>
        </Fact>
        <Fact label={props.t('registry.fact.effective')}>
          <Tag tone={toneOf(row.available ? 'tag-ok' : 'tag-warn')}>
            {row.available ? props.t('registry.state.available') : props.t('registry.state.disabled')}
          </Tag>
          <span className="dim">
            {' · ' + props.t('registry.model.afterMerge') + ' · ' + registryLayerLabel(props.t, row.effective.source)}
          </span>
        </Fact>
        <Fact label={props.t('registry.fact.group')}>
          <code>{row.group}</code>
          {row.group === row.name ? <span className="dim">{props.t('registry.model.defaultGroup')}</span> : null}
          {row.folded ? <Tag tone={toneOf('tag-warn')}>{props.t('registry.tag.groupDisabled')}</Tag> : null}
        </Fact>
      </dl>
      {row.group === row.name && !row.folded ? null : (
        <p className="dim model-avail-note">{props.t('registry.model.mixedGroupsNote')}</p>
      )}
      <WriteFeedback t={props.t} write={props.write} />
      <AvailabilitySection
        t={props.t}
        row={row}
        triggers={group?.triggers.map((trigger) => trigger.name) ?? []}
        writeBusy={props.writeBusy}
        onToggleAvailable={props.onToggleAvailable}
      />
      <GroupSection
        t={props.t}
        group={group}
        rowName={row.name}
        writeBusy={props.writeBusy}
        onToggleGroup={props.onToggleGroup}
      />
      <AliasesSection t={props.t} row={row} onRequestFocus={props.onRequestFocus} />
      <FanInSection t={props.t} row={row} onRequestFocus={props.onRequestFocus} />
      <ReachSection t={props.t} row={row} onRequestFocus={props.onRequestFocus} />
      <PromptSection t={props.t} lineage={props.lineage} row={row} onRequestFocus={props.onRequestFocus} />
      <DeleteSection
        t={props.t}
        row={row}
        gate={gate}
        deleteConfirm={props.deleteConfirm}
        writeBusy={props.writeBusy}
        onRequestDelete={props.onRequestDelete}
        onConfirmDelete={props.onConfirmDelete}
        onCancelDelete={props.onCancelDelete}
      />
    </div>
  )
}

/* ── 可用开关 ─────────────────────────────────────────────────────── */

interface AvailabilitySectionProps {
  readonly t: RegistryTranslator
  readonly row: ModelRow
  /** 组内声明 false 的条目：折叠的唯一解释，与组成员区同源。 */
  readonly triggers: readonly string[]
  readonly writeBusy?: boolean | undefined
  readonly onToggleAvailable?: ((available: boolean) => void) | undefined
}

function AvailabilitySection(props: AvailabilitySectionProps): ReactNode {
  const row = props.row
  const disabled = !row.editable || props.writeBusy === true || props.onToggleAvailable === undefined
  return (
    <section className="detail-sec model-avail">
      <h5 className="detail-sec-title">{props.t('registry.model.availabilityTitle')}</h5>
      <div className="model-avail-row">
        <label className="model-avail-toggle" data-model-available={props.row.name}>
          <Switch
            checked={row.declaredAvailable === true}
            disabled={disabled}
            label={props.t('registry.model.toggleAria', { name: props.row.name })}
            onChange={(next) => props.onToggleAvailable?.(next)}
          />
          {props.t('registry.model.declaredAvailable')}
        </label>
        <Tag tone={toneOf(row.available ? 'tag-ok' : 'tag-warn')}>
          {props.t('registry.model.effectiveState', {
            state: row.available ? props.t('registry.state.available') : props.t('registry.state.disabled'),
          })}
        </Tag>
      </div>
      <p className="dim model-avail-note">
        {props.t('registry.model.declaredLayer', { layer: registryLayerLabel(props.t, row.source) }) +
          (row.path === undefined ? '' : ' · ' + row.path) +
          props.t('registry.model.toggleWritesHere')}
      </p>
      {availabilityNotes(props)}
    </section>
  )
}

function availabilityNotes(props: AvailabilitySectionProps): ReactNode {
  const row = props.row
  // 触发者为空时用一句兜底名；嵌套 t() 提取器看不到，先取到局部变量。
  const foldedFallback = props.t('registry.model.foldedMemberFallback')
  const switches = [
    row.folded ? (
      <p key="folded" className="model-avail-warn" role="alert">
        {props.t('registry.model.foldedWarning', {
          group: row.group,
          members: props.triggers.length === 0 ? foldedFallback : props.triggers.join(' / '),
        })}
      </p>
    ) : null,
    row.readOnly ? (
      <p key="read-only" className="dim model-avail-note">
        {props.t('registry.model.readOnlyNote')}
      </p>
    ) : null,
    !row.readOnly && !row.editable ? (
      <p key="covered" className="model-avail-warn">
        {props.t('registry.model.coveredWarning', { layer: registryLayerLabel(props.t, row.effective.source) })}
      </p>
    ) : null,
    props.onToggleAvailable === undefined ? (
      <p key="no-handler" className="dim model-avail-note">
        {props.t('registry.model.noWriteChannel')}
      </p>
    ) : null,
  ]
  return <>{switches.filter((entry) => entry !== null)}</>
}

/* ── 组成员与整组可用性开关（#269；组态归 #230） ───────────────────── */

interface GroupSectionProps {
  readonly t: RegistryTranslator
  readonly group: GroupFacts | undefined
  readonly rowName: string
  readonly writeBusy?: boolean | undefined
  readonly onToggleGroup?: ((group: string, action: GroupAvailabilityAction) => void) | undefined
}

/**
 * 组成员事实由服务端关系投影给出。整组开关只提交 `group + action`（动作只由
 * 服务端 DTO `group.available` 推导；不枚举成员、不拼 `edits[]`），由服务端展开
 * 并由同一写反馈区呈现结果。
 */
function GroupSection(props: GroupSectionProps): ReactNode {
  const group = props.group
  if (group === undefined || group.members.length <= 1) return null
  const action: GroupAvailabilityAction = group.available ? 'close' : 'open'
  const label = action === 'close' ? props.t('registry.group.toggleClose') : props.t('registry.group.toggleOpen')
  const aria = action === 'close'
    ? props.t('registry.group.toggleCloseAria', { group: group.name })
    : props.t('registry.group.toggleOpenAria', { group: group.name })
  const disabled = props.writeBusy === true || props.onToggleGroup === undefined
  return (
    <section className="detail-sec model-group" data-model-group={group.name}>
      <h5 className="detail-sec-title">{props.t('registry.group.title', { count: String(group.members.length) })}</h5>
      <p className="dim model-avail-note">{props.t('registry.group.note')}</p>
      <div className="model-group-list">
        {group.members.map((member) => (
          <GroupMemberRow key={member.name} t={props.t} member={member} current={member.name === props.rowName} />
        ))}
      </div>
      <div className="model-group-action-row">
        <Tag tone={toneOf(group.available ? 'tag-ok' : 'tag-warn')}>
          {group.available ? props.t('registry.group.stateAvailable') : props.t('registry.group.stateDisabled')}
        </Tag>
        <Button
          size="sm"
          variant="outline"
          data-model-group-toggle={group.name}
          data-model-group-action={action}
          aria-label={aria}
          disabled={disabled}
          onClick={() => props.onToggleGroup?.(group.name, action)}
        >
          {label}
        </Button>
      </div>
      {props.onToggleGroup === undefined
        ? <p className="dim model-avail-note">{props.t('registry.group.noWriteChannel')}</p>
        : null}
    </section>
  )
}

interface GroupMemberRowProps {
  readonly t: RegistryTranslator
  readonly member: GroupMemberFacts
  readonly current: boolean
}

function GroupMemberRow(props: GroupMemberRowProps): ReactNode {
  const member = props.member
  const declared = member.declaredAvailable
  const declaredLayer = member.declaredSource ?? member.effectiveSource
  const foldTag = member.trigger ? (
    <span data-group-trigger={member.name}>
      <Tag tone={toneOf('tag-warn')}>{props.t('registry.group.trigger')}</Tag>
    </span>
  ) : member.folded ? (
    <Tag tone={toneOf('tag-warn')}>{props.t('registry.group.folded')}</Tag>
  ) : null
  return (
    <div className="model-group-row" data-group-member={member.name}>
      <span className="model-group-name">
        <code>{member.name}</code>
        {props.current ? <span className="dim">{' · ' + props.t('registry.group.thisOne')}</span> : null}
      </span>
      <code className="model-group-route">{formatRoute(member.route)}</code>
      <Tag tone={toneOf(sourceTagClass(declaredLayer))}>{registryLayerLabel(props.t, declaredLayer)}</Tag>
      {declared === undefined ? (
        <Tag tone={toneOf('tag-dim')}>{props.t('registry.model.noLayerDeclaration')}</Tag>
      ) : (
        <Tag tone={toneOf(declared ? 'tag-ok' : 'tag-warn')}>
          {props.t('registry.group.memberDeclared', {
            state: declared ? props.t('registry.state.available') : props.t('registry.state.disabled'),
          })}
        </Tag>
      )}
      <Tag tone={toneOf(member.available ? 'tag-ok' : 'tag-warn')}>
        {props.t('registry.group.memberEffective', {
          state: member.available ? props.t('registry.state.available') : props.t('registry.state.disabled'),
        })}
      </Tag>
      {foldTag}
      <Tag tone={toneOf('tag-dim')}>
        {member.readOnly
          ? props.t('registry.group.readOnly')
          : member.editable
            ? props.t('registry.group.writableHere')
            : props.t('registry.group.notWritableHere')}
      </Tag>
      {member.declaredPath === undefined ? null : (
        <PathLabel path={member.declaredPath} className="model-group-path" />
      )}
    </div>
  )
}

/* ── 别名引用 / fan-in / 触达 ────────────────────────────────────── */

/** 跳转区共用 props：四节都渲染译名与跳转；只有 PromptSection 还需要继承投影。 */
interface JumpProps {
  readonly t: RegistryTranslator
  readonly row: ModelRow
  readonly onRequestFocus?: ModelDetailBodyProps['onRequestFocus']
}

interface PromptSectionProps extends JumpProps {
  readonly lineage: PromptLineageView | null
}

function AliasesSection(props: JumpProps): ReactNode {
  const aliases = props.row.aliases
  return (
    <section className="detail-sec">
      <h5 className="detail-sec-title">
        {props.t('registry.model.aliasesTitle', { count: String(aliases.length) })}
      </h5>
      {aliases.length === 0 ? (
        <p className="dim">{props.t('registry.model.aliasesEmpty')}</p>
      ) : (
        <div className="alias-chips">
          {aliases.map((alias) => (
            <Pill
              key={alias.alias}
              title={registryLayerLabel(props.t, alias.source)}
              data-jump="alias"
              aria-label={props.t('registry.model.locateAliasAria', { name: alias.alias })}
              onClick={() => props.onRequestFocus?.({ kind: 'alias', name: alias.alias }, 'models')}
            >
              {alias.alias}
            </Pill>
          ))}
        </div>
      )}
    </section>
  )
}

function FanInSection(props: JumpProps): ReactNode {
  const others = fanInOthersOf(props.row)
  return (
    <section className="detail-sec">
      <h5 className="detail-sec-title">{props.t('registry.model.fanInTitle')}</h5>
      {others.length === 0 ? (
        <p className="dim">{props.t('registry.model.fanInEmpty')}</p>
      ) : (
        <div className="alias-chips">
          {others.map((alias) => (
            <Pill
              key={alias.alias}
              title={registryLayerLabel(props.t, alias.source)}
              data-jump="alias"
              aria-label={props.t('registry.model.locateAliasAria', { name: alias.alias })}
              onClick={() => props.onRequestFocus?.({ kind: 'alias', name: alias.alias }, 'models')}
            >
              {alias.alias}
            </Pill>
          ))}
        </div>
      )}
    </section>
  )
}

function ReachSection(props: JumpProps): ReactNode {
  const reach = props.row.reach
  return (
    <section className="detail-sec">
      <h5 className="detail-sec-title">{props.t('registry.model.reachTitle', { count: String(reach.length) })}</h5>
      {reach.length === 0 ? (
        <p className="dim">{props.t('registry.model.reachEmpty')}</p>
      ) : (
        <div className="model-reach">
          {reach.map((entry) => (
            <div key={entry.agent} className="model-reach-row">
              <Pill
                data-jump="agent"
                aria-label={props.t('registry.model.locateAgentAria', { name: entry.agent })}
                onClick={() => props.onRequestFocus?.({ kind: 'agent', name: entry.agent })}
              >
                {entry.agent}
              </Pill>
              <span className="model-reach-via">
                {props.t('registry.model.reachVia', { via: entry.via.join(' / ') })}
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="dim model-avail-note">{props.t('registry.model.reachNote')}</p>
    </section>
  )
}

/* ── sysPrompt 预览 ─────────────────────────────────────────────── */

function PromptSection(props: PromptSectionProps): ReactNode {
  const prompt = modelPromptOf(props.lineage, props.row)
  return (
    <section className="detail-sec">
      <h5 className="detail-sec-title">{props.t('registry.model.promptTitle')}</h5>
      {props.lineage === null ? (
        <p className="dim">{props.t('registry.model.promptUnwired')}</p>
      ) : prompt === undefined ? (
        <p className="dim">{props.t('registry.model.promptEmpty')}</p>
      ) : (
        <pre className="model-prompt" data-model-prompt={props.row.name}>
          {prompt}
        </pre>
      )}
      {props.row.source === props.row.effective.source ? null : (
        <p className="dim model-avail-note">
          {props.t('registry.model.promptEffective', {
            effective: registryLayerLabel(props.t, props.row.effective.source),
            declared: registryLayerLabel(props.t, props.row.source),
          })}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className="alias-jump"
        data-jump="prompt"
        aria-label={props.t('registry.model.locatePromptAria', { name: props.row.name })}
        onClick={() => props.onRequestFocus?.({ kind: 'model', name: props.row.name }, 'prompts')}
      >
        {props.t('registry.model.gotoPrompts')}
      </Button>
      <p className="dim model-avail-note">{props.t('registry.model.promptNote')}</p>
    </section>
  )
}

/* ── 删除门禁 ─────────────────────────────────────────────────────── */

interface DeleteSectionProps {
  readonly t: RegistryTranslator
  readonly row: ModelRow
  readonly gate: ModelDeleteGate
  readonly deleteConfirm: boolean
  readonly writeBusy?: boolean | undefined
  readonly onRequestDelete?: (() => void) | undefined
  readonly onConfirmDelete?: (() => void) | undefined
  readonly onCancelDelete?: (() => void) | undefined
}

function DeleteSection(props: DeleteSectionProps): ReactNode {
  return (
    <section className="detail-sec model-delete">
      <h5 className="detail-sec-title">{props.t('registry.delete.title')}</h5>
      {deleteBody(props)}
    </section>
  )
}

function deleteBody(props: DeleteSectionProps): ReactNode {
  const gate = props.gate
  // 嵌套的 t() 会被键提取器吞掉（简报 §11 的已知形状）：先把「（无文件）」取到
  // 局部变量，提取器在语句级看得见，外层占位符照样填。
  const noFile = props.t('registry.common.noFile')
  const noRefs = props.t('registry.delete.refListNone')
  if (gate.block !== undefined) {
    return (
      <>
        <p className={gate.block === 'referenced' ? 'model-avail-warn' : 'dim'}>
          {gate.reason ?? props.t('registry.delete.blocked')}
        </p>
        {gate.block === 'referenced' ? referenceList(props.t, gate) : null}
      </>
    )
  }
  return (
    <>
      {gate.refs.length === 0 ? (
        <p className="dim">{props.t('registry.delete.noRefs')}</p>
      ) : (
        referenceList(props.t, gate)
      )}
      {gate.takeover === undefined ? null : (
        <p className="dim model-avail-note">
          {props.t('registry.delete.takeover', {
            layer: registryLayerLabel(props.t, gate.takeover.source),
            path: gate.takeover.path ?? noFile,
          })}
        </p>
      )}
      {gate.file === undefined ? null : (
        <p className="dim model-avail-note">{props.t('registry.delete.file', { path: gate.file })}</p>
      )}
      {props.onRequestDelete === undefined ? (
        <p className="dim model-avail-note">{props.t('registry.delete.noWriteChannel')}</p>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="model-delete-btn"
          data-model-delete={props.row.name}
          disabled={props.writeBusy === true}
          onClick={props.onRequestDelete}
        >
          {props.t('registry.delete.title')}
        </Button>
      )}
      {props.deleteConfirm ? (
        <div className="model-delete-confirm" role="group" aria-label={props.t('registry.delete.confirmGroup')}>
          <p>{props.t('registry.delete.confirmPrompt', { name: props.row.name })}</p>
          {gate.takeover === undefined ? null : (
            <p className="dim">
              {props.t('registry.delete.takeover', {
                layer: registryLayerLabel(props.t, gate.takeover.source),
                path: gate.takeover.path ?? noFile,
              })}
            </p>
          )}
          <p className="dim">
            {props.t('registry.delete.refList', {
              refs: gate.refs.length === 0 ? noRefs : gate.refs.map((alias) => alias.alias).join('、'),
            })}
          </p>
          <p className="dim">{props.t('registry.delete.file', { path: gate.file ?? noFile })}</p>
          <div className="model-delete-actions">
            <Button
              size="sm"
              variant="outline"
              className="model-delete-btn"
              data-model-delete-confirm={props.row.name}
              disabled={props.writeBusy === true || props.onConfirmDelete === undefined}
              onClick={props.onConfirmDelete}
            >
              {props.t('registry.delete.confirm')}
            </Button>
            <Button size="sm" variant="outline" onClick={props.onCancelDelete}>
              {props.t('registry.common.cancel')}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  )
}

function referenceList(t: RegistryTranslator, gate: ModelDeleteGate): ReactNode {
  return (
    <>
      <p className="dim">{t('registry.delete.refListTitle', { count: String(gate.refs.length) })}</p>
      <div className="alias-chips">
        {gate.refs.map((alias) => (
          <span
            key={alias.alias}
            data-model-ref={alias.alias}
            title={registryLayerLabel(t, alias.source)}
          >
            <Pill>{alias.alias}</Pill>
          </span>
        ))}
      </div>
    </>
  )
}

/* ── 新增模型条目 ────────────────────────────────────────────────── */

export interface AddModelFormProps {
  /** 译者座位（票 #103）：表单里全是文案，座位由详情壳传下来。 */
  readonly t: RegistryTranslator
  readonly spaceName: string
  readonly draft: AddModelDraft
  readonly check: AddModelCheck
  readonly write?: ModelWriteUi | undefined
  readonly writeBusy?: boolean | undefined
  readonly onDraftChange?: ((patch: Partial<AddModelDraft>) => void) | undefined
  readonly onSubmit?: (() => void) | undefined
  readonly onCancel?: (() => void) | undefined
}

export function AddModelForm(props: AddModelFormProps): ReactNode {
  const canWrite = props.check.canSubmit && props.writeBusy !== true && props.onSubmit !== undefined
  return (
    <section className="detail-sec model-add" data-model-add={props.draft.name}>
      <h5 className="detail-sec-title">{props.t('registry.add.title')}</h5>
      {props.check.target === undefined ? null : (
        <p className="dim model-add-target">
          {props.t('registry.add.writeTo', { layer: props.check.target.label }) +
            (props.check.target.path === undefined ? '' : ' · ' + props.check.target.path)}
        </p>
      )}
      <p className="dim model-avail-note">{props.t('registry.add.note', { space: props.spaceName })}</p>
      <AddField
        label={props.t('registry.add.field.name')}
        value={props.draft.name}
        ariaLabel={props.t('registry.add.field.nameAria')}
        onChange={(value) => props.onDraftChange?.({ name: value })}
      />
      {/* provider / model / sysPrompt 是 registry.yaml 的**协议字段名**，不是文案：
          译成中文会让用户对不上要写的 YAML 键。三种语言下逐字相同，所以不进字典，
          守卫基线保留这 3 条（票 #103 的「哪些不是文案」）。 */}
      <AddField
        label="provider"
        value={props.draft.provider}
        ariaLabel="provider"
        onChange={(value) => props.onDraftChange?.({ provider: value })}
      />
      <AddField
        label="model"
        value={props.draft.model}
        ariaLabel="model"
        onChange={(value) => props.onDraftChange?.({ model: value })}
      />
      <label className="model-add-field">
        <span className="model-add-label">{props.t('registry.add.field.sysPrompt')}</span>
        <textarea
          className="input model-add-prompt"
          rows={3}
          value={props.draft.sysPrompt}
          aria-label="sysPrompt"
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) => props.onDraftChange?.({ sysPrompt: event.target.value })}
        />
      </label>
      <Checkbox
        checked={props.draft.available}
        label={props.t('registry.add.aria.available')}
        onChange={(next) => props.onDraftChange?.({ available: next })}
      />
      <ProblemList problems={props.check.problems} />
      <div className="model-add-actions">
        <Button size="sm" variant="outline" onClick={props.onCancel}>
          {props.t('registry.common.cancel')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          data-model-add-submit={props.draft.name}
          disabled={!canWrite}
          onClick={props.onSubmit}
        >
          {props.check.target === undefined
            ? props.t('registry.add.submitDisabled')
            : props.t('registry.add.writeTo', { layer: props.check.target.label })}
        </Button>
      </div>
      <WriteFeedback t={props.t} write={props.write} />
    </section>
  )
}

interface AddFieldProps {
  readonly label: string
  readonly value: string
  readonly ariaLabel: string
  readonly onChange: (value: string) => void
}

function AddField(props: AddFieldProps): ReactNode {
  return (
    <label className="model-add-field">
      <span className="model-add-label">{props.label}</span>
      <Input
        value={props.value}
        aria-label={props.ariaLabel}
        onChange={(event: ChangeEvent<HTMLInputElement>) => props.onChange(event.target.value)}
      />
    </label>
  )
}

function ProblemList(props: { readonly problems: readonly AddModelProblem[] }): ReactNode {
  if (props.problems.length === 0) return null
  return (
    <ul className="model-add-problems">
      {props.problems.map((problem) => (
        <li key={problem.field + problem.message} data-problem={problem.field}>
          {problem.message}
        </li>
      ))}
    </ul>
  )
}

/* ── 写结果反馈 ─────────────────────────────────────────────────── */

export function WriteFeedback(props: {
  readonly t: RegistryTranslator
  readonly write?: ModelWriteUi | undefined
}): ReactNode {
  const write = props.write
  if (write === undefined || write.status === 'idle') return null
  if (write.status === 'writing') {
    return (
      <div className="model-write" role="status" data-model-write="writing">
        {props.t('registry.write.writing', { label: write.label })}
      </div>
    )
  }
  if (write.status === 'error') {
    const extraLines = [
      ...(write.rejections === undefined ? [] : rejectionLinesOf(props.t, write.rejections)),
      ...(write.report === undefined ? [] : reportFailureLinesOf(props.t, write.report)),
    ]
    return (
      <div className="model-write model-write-err" role="alert" data-model-write="error">
        {props.t('registry.write.failed', { message: write.message })}
        {extraLines.length === 0
          ? null
          : (
            <ul className="model-write-lines">
              {extraLines.map((line, index) => (
                <li key={index} className={'model-write-line model-write-line-' + line.tone}>
                  {line.text}
                </li>
              ))}
            </ul>
          )}
      </div>
    )
  }
  if (write.status === 'done-group') {
    const tone = groupWriteToneOf(write.report)
    return (
      <div
        className={'model-write model-write-' + tone}
        role={tone === 'ok' ? 'status' : 'alert'}
        data-model-write={tone}
        data-model-group-write="1"
      >
        <div className="model-write-head">{groupWriteHeadlineOf(props.t, write.report)}</div>
        <ul className="model-write-lines">
          {groupWriteLinesOf(props.t, write.report).map((line, index) => (
            <li key={index} className={'model-write-line model-write-line-' + line.tone}>
              {line.text}
            </li>
          ))}
        </ul>
      </div>
    )
  }
  const tone = writeToneOf(write.outcome)
  return (
    <div
      className={'model-write model-write-' + tone}
      role={tone === 'ok' ? 'status' : 'alert'}
      data-model-write={tone}
    >
      <div className="model-write-head">{writeHeadlineOf(props.t, write.outcome)}</div>
      <ul className="model-write-lines">
        {writeLinesOf(props.t, write.outcome).map((line, index) => (
          <li key={index} className={'model-write-line model-write-line-' + line.tone}>
            {line.text}
          </li>
        ))}
      </ul>
    </div>
  )
}
