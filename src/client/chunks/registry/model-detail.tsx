/**
 * 模型条目详情正文（票 66 / 67）：可用开关、组成员与整组动作、被别名指向 /
 * fan-in、触达 agent、sysPrompt 预览、删除门禁与新增表单。
 *
 * 只渲染宿主已解析的快照与页面传入的写状态；所有判定走 model-detail.ts 的
 * 纯函数，所有落盘走页面的单一写通道（票 62）。本文件不建样式，类名由主
 * bundle 的 styles.css 认领。
 */
import type { ChangeEvent, ReactNode } from 'react'
import type { PanelFocus, RegistryDestination, RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type { ControlSnapshot } from '../../../control/index.ts'
import type { ModelRow, RegistrySpace } from './registry-model.ts'
import { layerRelationLabel, registryLayerLabel } from './registry-model.ts'
import { rowPathLabel, sourceTagClass } from './model-links.ts'
import { Fact } from './alias-detail.tsx'
import {
  availabilityFactsOf,
  deleteGateOf,
  fanInOthersOf,
  groupTogglePlanOf,
  modelGroupFactsOf,
  modelPromptOf,
  writeHeadlineOf,
  writeLinesOf,
  writeToneOf,
} from './model-detail.ts'

import type {
  AddModelCheck,
  AddModelDraft,
  AddModelProblem,
  GroupMemberFacts,
  ModelAvailabilityFacts,
  ModelDeleteGate,
  ModelGroupAction,
  ModelGroupFacts,
  ModelWriteUi,
} from './model-detail.ts'

export interface ModelDetailBodyProps {
  /** 译者座位（票 #100）：展示词助手收它、返回译文。 */
  readonly t: RegistryTranslator
  readonly snapshot: ControlSnapshot
  readonly row: ModelRow
  readonly space: RegistrySpace
  /** 空间展示词（调用方从 model-links 的 spaceLabel 传下来，避免循环 import）。 */
  readonly spaceName: string
  readonly write?: ModelWriteUi | undefined
  readonly writeBusy?: boolean | undefined
  readonly deleteConfirm: boolean
  readonly onToggleAvailable?: ((available: boolean) => void) | undefined
  /** 整组关闭 / 开启。 */
  readonly onToggleGroup?: ((action: ModelGroupAction) => void) | undefined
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
  const facts = availabilityFactsOf(row)
  const group = modelGroupFactsOf(props.snapshot, props.space, row)
  const gate = deleteGateOf(props.t, row)
  return (
    <div className="model-detail-model">
      <dl className="model-facts">
        <Fact label={props.t('registry.fact.space')}>{props.spaceName + ' · ' + registryLayerLabel(props.t, row.source)}</Fact>
        <Fact label={props.t('registry.fact.file')}>
          <code>{rowPathLabel(props.t, row)}</code>
        </Fact>
        <Fact label={props.t('registry.fact.route')}>
          <code>{row.route}</code>
          {row.route === row.effectiveRoute ? null : (
            <span className="dim">{' · ' + props.t('registry.model.effectiveRoute', { route: row.effectiveRoute })}</span>
          )}
        </Fact>
        <Fact label={props.t('registry.fact.layerRelation')}>{relationText(props.t, row)}</Fact>
        <Fact label={props.t('registry.fact.declared')}>
          {facts.declared === undefined ? (
            <span className="tag tag-dim">{props.t('registry.model.noLayerDeclaration')}</span>
          ) : (
            <span className={'tag ' + (facts.declared ? 'tag-ok' : 'tag-warn')}>
              {facts.declared ? props.t('registry.state.available') : props.t('registry.state.disabled')}
            </span>
          )}
          <span className="dim">
            {' · ' +
              (facts.declared === undefined
                ? props.t('registry.model.builtInNoLayer')
                : registryLayerLabel(props.t, facts.declaredLayer) +
                  (facts.declaredPath === undefined ? '' : ' · ' + facts.declaredPath))}
          </span>
        </Fact>
        <Fact label={props.t('registry.fact.effective')}>
          <span className={'tag ' + (facts.effective ? 'tag-ok' : 'tag-warn')}>
            {facts.effective ? props.t('registry.state.available') : props.t('registry.state.disabled')}
          </span>
          <span className="dim">
            {' · ' + props.t('registry.model.afterMerge') + ' · ' + registryLayerLabel(props.t, facts.effectiveLayer)}
          </span>
        </Fact>
        <Fact label={props.t('registry.fact.group')}>
          <code>{facts.group}</code>
          {facts.group === row.name ? <span className="dim">{props.t('registry.model.defaultGroup')}</span> : null}
          {facts.folded ? <span className="tag tag-warn">{props.t('registry.tag.groupDisabled')}</span> : null}
        </Fact>
      </dl>
      {facts.group === row.name && !facts.folded ? null : (
        <p className="dim model-avail-note">{props.t('registry.model.mixedGroupsNote')}</p>
      )}
      <WriteFeedback t={props.t} write={props.write} />
      <AvailabilitySection
        t={props.t}
        row={row}
        facts={facts}
        triggers={group.triggers}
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
      <PromptSection t={props.t} row={row} onRequestFocus={props.onRequestFocus} />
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
  readonly facts: ModelAvailabilityFacts
  /** 组内声明 false 的条目：折叠的唯一解释，与组成员区同源。 */
  readonly triggers: readonly string[]
  readonly writeBusy?: boolean | undefined
  readonly onToggleAvailable?: ((available: boolean) => void) | undefined
}

function AvailabilitySection(props: AvailabilitySectionProps): ReactNode {
  const disabled = !props.facts.editable || props.writeBusy === true || props.onToggleAvailable === undefined
  return (
    <section className="detail-sec model-avail">
      <h5 className="detail-sec-title">{props.t('registry.model.availabilityTitle')}</h5>
      <div className="model-avail-row">
        <label className="model-avail-toggle">
          <input
            type="checkbox"
            role="switch"
            checked={props.facts.declared === true}
            disabled={disabled}
            data-model-available={props.row.name}
            aria-label={props.t('registry.model.toggleAria', { name: props.row.name })}
            onChange={(event: ChangeEvent<HTMLInputElement>) => props.onToggleAvailable?.(event.target.checked)}
          />
          {props.t('registry.model.declaredAvailable')}
        </label>
        <span className={'tag ' + (props.facts.effective ? 'tag-ok' : 'tag-warn')}>
          {props.t('registry.model.effectiveState', {
            state: props.facts.effective ? props.t('registry.state.available') : props.t('registry.state.disabled'),
          })}
        </span>
      </div>
      <p className="dim model-avail-note">
        {props.t('registry.model.declaredLayer', { layer: registryLayerLabel(props.t, props.facts.declaredLayer) }) +
          (props.facts.declaredPath === undefined ? '' : ' · ' + props.facts.declaredPath) +
          props.t('registry.model.toggleWritesHere')}
      </p>
      {availabilityNotes(props)}
    </section>
  )
}

function availabilityNotes(props: AvailabilitySectionProps): ReactNode {
  const facts = props.facts
  // 触发者为空时用一句兜底名；嵌套 t() 提取器看不到，先取到局部变量。
  const foldedFallback = props.t('registry.model.foldedMemberFallback')
  const switches = [
    facts.folded ? (
      <p key="folded" className="model-avail-warn" role="alert">
        {props.t('registry.model.foldedWarning', {
          group: facts.group,
          members: props.triggers.length === 0 ? foldedFallback : props.triggers.join(' / '),
        })}
      </p>
    ) : null,
    facts.readOnly ? (
      <p key="read-only" className="dim model-avail-note">
        {props.t('registry.model.readOnlyNote')}
      </p>
    ) : null,
    !facts.readOnly && !facts.editable ? (
      <p key="covered" className="model-avail-warn">
        {props.t('registry.model.coveredWarning', { layer: registryLayerLabel(props.t, facts.effectiveLayer) })}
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

/* ── 组成员与整组开关 ─────────────────────────────────────────────── */

interface GroupSectionProps {
  readonly t: RegistryTranslator
  readonly group: ModelGroupFacts
  readonly rowName: string
  readonly writeBusy?: boolean | undefined
  readonly onToggleGroup?: ((action: ModelGroupAction) => void) | undefined
}

/**
 * 组成员与整组动作。折叠归宿主；这里只展示成员、层与触发者，并把整组
 * 关闭 / 开启落成一批 setAvailable（可写范围按当前空间收敛）。
 */
function GroupSection(props: GroupSectionProps): ReactNode {
  const group = props.group
  if (group.members.length <= 1) return null
  const action: ModelGroupAction = group.available ? 'close' : 'open'
  const plan = groupTogglePlanOf(props.t, group, action)
  const disabled = plan.blocked !== undefined || props.writeBusy === true || props.onToggleGroup === undefined
  const count = plan.edits.length
  // 两档闭集各成一句：中文「整组关闭（写 2 条）」，英文「Disable group (2 edits)」，
  // 动词与括号的语序不同，所以动词先取整词，再套带计数的模板。
  const verb = action === 'close' ? props.t('registry.group.toggleClose') : props.t('registry.group.toggleOpen')
  const label = count === 0 ? verb : props.t('registry.group.toggleCount', { verb, count: String(count) })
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
        <span className={'tag ' + (group.available ? 'tag-ok' : 'tag-warn')}>
          {group.available ? props.t('registry.group.stateAvailable') : props.t('registry.group.stateDisabled')}
        </span>
        <button
          type="button"
          className="btn btn-sm"
          data-model-group-toggle={group.name}
          data-model-group-action={action}
          disabled={disabled}
          onClick={() => props.onToggleGroup?.(action)}
        >
          {label}
        </button>
      </div>
      {props.writeBusy === true ? <p className="dim model-avail-note">{props.t('registry.group.busy')}</p> : null}
      {plan.blocked === undefined ? null : (
        <p className="model-avail-warn" role="alert" data-group-blocked={group.name}>
          {plan.blocked}
        </p>
      )}
      {plan.note === undefined ? null : (
        <p className="dim model-avail-note" data-group-note={group.name}>
          {plan.note}
        </p>
      )}
      <p className="dim model-avail-note">{props.t('registry.group.actionNote')}</p>
      {props.onToggleGroup === undefined ? (
        <p className="dim model-avail-note">{props.t('registry.group.noWriteChannel')}</p>
      ) : null}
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
  const foldTag = member.trigger ? (
    <span className="tag tag-warn" data-group-trigger={member.name}>
      {props.t('registry.group.trigger')}
    </span>
  ) : declared === true && !member.effective ? (
    <span className="tag tag-warn">{props.t('registry.group.folded')}</span>
  ) : null
  return (
    <div className="model-group-row" data-group-member={member.name}>
      <span className="model-group-name">
        <code>{member.name}</code>
        {props.current ? <span className="dim">{' · ' + props.t('registry.group.thisOne')}</span> : null}
      </span>
      <code className="model-group-route">{member.route}</code>
      <span className={'tag ' + sourceTagClass(member.declaredLayer)}>{registryLayerLabel(props.t, member.declaredLayer)}</span>
      {declared === undefined ? (
        <span className="tag tag-dim">{props.t('registry.model.noLayerDeclaration')}</span>
      ) : (
        <span className={'tag ' + (declared ? 'tag-ok' : 'tag-warn')}>
          {props.t('registry.group.memberDeclared', {
            state: declared ? props.t('registry.state.available') : props.t('registry.state.disabled'),
          })}
        </span>
      )}
      <span className={'tag ' + (member.effective ? 'tag-ok' : 'tag-warn')}>
        {props.t('registry.group.memberEffective', {
          state: member.effective ? props.t('registry.state.available') : props.t('registry.state.disabled'),
        })}
      </span>
      {foldTag}
      <span className="tag tag-dim">
        {member.readOnly
          ? props.t('registry.group.readOnly')
          : member.editable
            ? props.t('registry.group.writableHere')
            : props.t('registry.group.notWritableHere')}
      </span>
      {member.declaredPath === undefined ? null : (
        <span className="dim model-group-path">{member.declaredPath}</span>
      )}
    </div>
  )
}

/* ── 别名引用 / fan-in / 触达 ────────────────────────────────────── */

/**
 * 跳转区共用 props。`t` 由 AliasesSection / FanInSection / PromptSection 消费
 * （层标签与 sysPrompt 预览注脚）；ReachSection 只渲染 agent 名，用不到但共用
 * 同一个形状，免得为它单开一个变体。
 */
interface JumpProps {
  readonly t: RegistryTranslator
  readonly row: ModelRow
  readonly onRequestFocus?: ModelDetailBodyProps['onRequestFocus']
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
            <button
              key={alias.alias}
              type="button"
              className="btn btn-sm alias-chip"
              title={registryLayerLabel(props.t, alias.source)}
              data-jump="alias"
              aria-label={props.t('registry.model.locateAliasAria', { name: alias.alias })}
              onClick={() => props.onRequestFocus?.({ kind: 'alias', name: alias.alias }, 'models')}
            >
              {alias.alias}
            </button>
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
            <button
              key={alias.alias}
              type="button"
              className="btn btn-sm alias-chip"
              title={registryLayerLabel(props.t, alias.source)}
              data-jump="alias"
              aria-label={props.t('registry.model.locateAliasAria', { name: alias.alias })}
              onClick={() => props.onRequestFocus?.({ kind: 'alias', name: alias.alias }, 'models')}
            >
              {alias.alias}
            </button>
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
              <button
                type="button"
                className="btn btn-sm alias-chip"
                data-jump="agent"
                aria-label={props.t('registry.model.locateAgentAria', { name: entry.agent })}
                onClick={() => props.onRequestFocus?.({ kind: 'agent', name: entry.agent })}
              >
                {entry.agent}
              </button>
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

function PromptSection(props: JumpProps): ReactNode {
  const prompt = modelPromptOf(props.row)
  return (
    <section className="detail-sec">
      <h5 className="detail-sec-title">{props.t('registry.model.promptTitle')}</h5>
      {prompt === undefined ? (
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
      <button
        type="button"
        className="btn btn-sm alias-jump"
        data-jump="prompt"
        aria-label={props.t('registry.model.locatePromptAria', { name: props.row.name })}
        onClick={() => props.onRequestFocus?.({ kind: 'model', name: props.row.name }, 'prompts')}
      >
        {props.t('registry.model.gotoPrompts')}
      </button>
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
        <button
          type="button"
          className="btn btn-sm model-delete-btn"
          data-model-delete={props.row.name}
          disabled={props.writeBusy === true}
          onClick={props.onRequestDelete}
        >
          {props.t('registry.delete.title')}
        </button>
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
            <button
              type="button"
              className="btn btn-sm model-delete-btn"
              data-model-delete-confirm={props.row.name}
              disabled={props.writeBusy === true || props.onConfirmDelete === undefined}
              onClick={props.onConfirmDelete}
            >
              {props.t('registry.delete.confirm')}
            </button>
            <button type="button" className="btn btn-sm" onClick={props.onCancelDelete}>
              {props.t('registry.common.cancel')}
            </button>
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
          <button
            key={alias.alias}
            type="button"
            className="btn btn-sm alias-chip"
            data-model-ref={alias.alias}
            title={registryLayerLabel(t, alias.source)}
            disabled
          >
            {alias.alias}
          </button>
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
      <label className="model-add-check">
        <input
          type="checkbox"
          checked={props.draft.available}
          aria-label={props.t('registry.add.aria.available')}
          onChange={(event: ChangeEvent<HTMLInputElement>) => props.onDraftChange?.({ available: event.target.checked })}
        />
        {props.t('registry.add.field.available')}
      </label>
      <ProblemList problems={props.check.problems} />
      <div className="model-add-actions">
        <button type="button" className="btn btn-sm" onClick={props.onCancel}>
          {props.t('registry.common.cancel')}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          data-model-add-submit={props.draft.name}
          disabled={!canWrite}
          onClick={props.onSubmit}
        >
          {props.check.target === undefined
            ? props.t('registry.add.submitDisabled')
            : props.t('registry.add.writeTo', { layer: props.check.target.label })}
        </button>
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
      <input
        className="input"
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
    return (
      <div className="model-write model-write-err" role="alert" data-model-write="error">
        {props.t('registry.write.failed', { message: write.message })}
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
