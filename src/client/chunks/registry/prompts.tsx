/**
 * 系统提示词页（票 68 / #216）：per-model sysPrompt 调优。
 *
 * 模型条目的身份、available 开关与别名映射统一归「模型关联」页；本页只负责
 * 提示词内容，所以每个模型名只出现一张卡片，且只展示**生效声明**（工作区覆盖
 * 用户后的赢家）。被覆盖的低层声明在模型关联页的层空间查看。
 *
 * 两层结构：
 * - PromptsPageView 是受控视图（服务端继承投影 + 草稿 + 写状态 + 高亮名），静态可测；
 * - PromptRegistryView 是 chunk 入口，持有草稿 / 写状态 / 高亮，经
 *   `onPromptLineage` 读取服务端 `PromptLineageView`、经 `onAgentList` 读取
 *   `/agents` 集合作为预览名单，并消费跨页聚焦目标，只经页面的单一写通道
 *   （票 62）落盘；不再消费聚合快照。
 *
 * 高亮不随焦点清空而退场：消费焦点会立刻把 `focus` 置空，若在 effect 的
 * cleanup 里清定时器，高亮就永远不会消失（原型 SystemPrompts.tsx 的反例）。
 * 定时器只在卸载时清理。
 *
 * 写反馈是页面级一次（票 79）：卡片只报告自己的写状态，`role=alert` 不该随卡片
 * 数量翻倍；回读失败时草稿保留，等下一次回读把新值带进快照再清。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { Button, PathLabel, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PromptPreviewView, RegistryTranslator, RegistryViewProps } from '../../../dsh/client/chunk-contracts.ts'
import type { RegistryWriteOutcome } from '../../../dsh/client/chunk-contracts.ts'
import { errorMessage, isAbortError } from '../../../control/client-contract/client-errors.ts'
import type { PromptLineageView, RegistryEdit } from '../../../control/index.ts'
import { ListPane } from './list-pane.tsx'
import { WriteFeedback } from './model-detail.tsx'
import { registryLayerLabel } from './registry-model.ts'
import { sourceTagClass } from './model-links.ts'
import { toneOf } from './tag-tone.ts'
import {
  INITIAL_PREVIEW_PANEL_STATE,
  previewStateForAgents,
  previewStateLoading,
  previewStateSettled,
  previewStateWithAgent,
  toggledPreviewGroup,
} from './prompt-preview-model.ts'
import {
  EMPTY_PROMPT_DRAFTS,
  PROMPT_HIGHLIGHT_MS,
  canEditPrompt,
  dirtyPromptCount,
  draftsAfterEdit,
  draftsAfterRevert,
  draftsAfterWrite,
  isPromptDirty,
  promptActionLabel,
  promptCardsOf,
  promptFocusTarget,
  promptPathLabel,
  promptTextOf,
  promptsEmptyOf,
  setSysPromptEditOf,
} from './prompt-model.ts'
import { usePreviewAgentList } from './use-preview-agent-list.ts'
import { usePromptLineage } from './use-prompt-lineage.ts'

import type { PromptCard, PromptDrafts } from './prompt-model.ts'
import type { ModelWriteUi } from './model-detail.ts'
import type { PreviewAgentList, PromptPreviewPanelState } from './prompt-preview-model.ts'
import { PromptPreviewPanel } from './prompt-preview.tsx'
import type { PromptSourceId } from '../../../dsh/client/chunk-contracts.ts'

export interface PromptsPageState {
  readonly drafts: PromptDrafts
  /** 跨页跳转落点（滚动 + 高亮）；null = 没有高亮。 */
  readonly highlighted: string | null
}

export const INITIAL_PROMPTS_PAGE_STATE: PromptsPageState = {
  drafts: EMPTY_PROMPT_DRAFTS,
  highlighted: null,
}

export interface PromptsPageViewProps {
  /** 译者座位（票 #100）：展示词助手收它、返回译文。 */
  readonly t: RegistryTranslator
  /** 服务端提示词继承投影：卡片域事实的唯一来源。 */
  readonly lineage: PromptLineageView
  readonly state: PromptsPageState
  readonly write?: ModelWriteUi | undefined
  readonly writeBusy?: boolean | undefined
  /** 草稿变化；文本回到已保存值时实现方应删键。 */
  readonly onDraft?: ((card: PromptCard, text: string) => void) | undefined
  readonly onSave?: ((card: PromptCard) => void) | undefined
  readonly onRevert?: ((card: PromptCard) => void) | undefined
  /** 系统提示词预览（票 85）：状态由 chunk 入口持有，本视图只渲染。 */
  readonly preview?: PromptPreviewPanelState | undefined
  /** Agent 名单读面状态（`/agents` 集合，#268）。 */
  readonly previewAgentList?: PreviewAgentList | undefined
  /** 名单读取失败时的重试入口。 */
  readonly onPreviewAgentsRetry?: (() => void) | undefined
  /** 没有预览读面时面板只读（按钮禁用并说明）。 */
  readonly previewWired?: boolean | undefined
  readonly onPreviewAgent?: ((agentName: string) => void) | undefined
  readonly onPreviewRequest?: (() => void) | undefined
  readonly onPreviewToggle?: ((source: PromptSourceId) => void) | undefined
}

/** 受控视图：全部状态由外部传入，SSR / 组件测试按状态直接渲染。 */
export function PromptsPageView(props: PromptsPageViewProps): ReactNode {
  const cards = useMemo(() => promptCardsOf(props.lineage), [props.lineage])
  const dirty = dirtyPromptCount(cards, props.state.drafts)
  const bodyRef = useRef<HTMLElement | null>(null)

  // 高亮落点滚动到视口中央；找不到卡片（目标刚离开投影）就什么都不做。
  useLayoutEffect(() => {
    const name = props.state.highlighted
    if (name === null) return
    findCardElement(bodyRef.current, name)?.scrollIntoView({ block: 'center' })
  }, [props.state.highlighted, cards])

  return (
    <section
      className="prompts-page"
      data-registry-view="prompts"
      aria-label={props.t('registry.prompts.page.label')}
    >
      <ListPane
        listRef={bodyRef}
        className="prompts-list"
        title={props.t('registry.prompts.page.label')}
        count={dirty === 0
          ? props.t('registry.prompts.count', { count: String(cards.length) })
          : props.t('registry.prompts.countDirty', { count: String(cards.length), dirty: String(dirty) })}
        headAction={null}
        children={promptsBody(props, cards)}
      />
    </section>
  )
}

function promptsBody(props: PromptsPageViewProps, cards: readonly PromptCard[]): ReactNode {
  return (
    <div className="prompts-body">
      {/* 预览在页首（票 85）：它是只读的宿主装配产物，与下面的 sysPrompt 调优（写面）
          互不依赖，所以空模型条目时也照常可见——预览读的是 agent，不是模型条目。 */}
      {props.preview === undefined
        ? null
        : (
          <PromptPreviewPanel
            t={props.t}
            state={props.preview}
            agentList={props.previewAgentList ?? { status: 'unwired' }}
            wired={props.previewWired === true}
            onAgent={props.onPreviewAgent}
            onRequest={props.onPreviewRequest}
            onRetryAgents={props.onPreviewAgentsRetry}
            onToggleGroup={props.onPreviewToggle}
          />
        )}
      {/* 写反馈页面级一次：一批写入只有一份结果，逐卡复制只会造出 N 条 role=alert。 */}
      {props.write === undefined ? null : <WriteFeedback t={props.t} write={props.write} />}
      {promptsEmptyOf(props.lineage)
        ? (
          <div className="list-empty">
            <div className="model-empty-title">{props.t('registry.prompts.empty.title')}</div>
            <div className="dim">{props.t('registry.prompts.empty.body')}</div>
          </div>
        )
        : (
          <div className="prompts-grid">
            {cards.map((card) => (
              <PromptCardView
                key={card.name}
                t={props.t}
                card={card}
                draft={promptTextOf(card, props.state.drafts)}
                dirty={isPromptDirty(card, props.state.drafts)}
                highlighted={props.state.highlighted === card.name}
                writeBusy={props.writeBusy === true}
                onDraft={props.onDraft}
                onSave={props.onSave}
                onRevert={props.onRevert}
              />
            ))}
          </div>
        )}
    </div>
  )
}

interface PromptCardViewProps {
  readonly t: RegistryTranslator
  readonly card: PromptCard
  readonly draft: string
  readonly dirty: boolean
  readonly highlighted: boolean
  readonly writeBusy: boolean
  readonly onDraft?: ((card: PromptCard, text: string) => void) | undefined
  readonly onSave?: ((card: PromptCard) => void) | undefined
  readonly onRevert?: ((card: PromptCard) => void) | undefined
}

function PromptCardView(props: PromptCardViewProps): ReactNode {
  const card = props.card
  const editable = canEditPrompt(card)
  // 只读条目、没有写通道、写通道在途：都不能保存。回退只清本地草稿，仍然可用。
  const canSave = editable && props.onSave !== undefined && !props.writeBusy && props.dirty
  return (
    <article
      className={'prompt-card' + (props.highlighted ? ' focus' : '') + (card.available ? '' : ' off')}
      data-prompt-card={card.name}
      aria-label={props.t('registry.prompts.card.label', { name: card.name })}
    >
      <div className="prompt-card-head">
        <span className="prompt-card-name" title={card.name}>{card.name}</span>
        <Tag tone={toneOf(sourceTagClass(card.source))}>{registryLayerLabel(props.t, card.source)}</Tag>
        {card.available ? null : <Tag tone={toneOf('tag-warn')}>{props.t('registry.prompts.card.disabled')}</Tag>}
        {card.readOnly ? <Tag tone={toneOf('tag-bundled')}>{props.t('registry.group.readOnly')}</Tag> : null}
        <span className="prompt-card-fill" />
        {props.dirty ? <Tag tone={toneOf('tag-warn')}>{props.t('registry.prompts.card.dirty')}</Tag> : null}
      </div>
      <div className="prompt-card-route"><code>{card.route}</code></div>
      {/* 只读条目用 readOnly 而不是 disabled：disabled 的 textarea 不能选中文本，
          而「看一眼 / 复制现成提示词」正是只读卡片唯一的用途。 */}
      <textarea
        className="input prompt-area"
        rows={3}
        value={props.draft}
        readOnly={!editable || props.onDraft === undefined}
        placeholder={props.t('registry.prompts.card.placeholder')}
        aria-label={props.t('registry.prompts.card.areaLabel', { name: card.name })}
        data-prompt-area={card.name}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) => props.onDraft?.(card, event.target.value)}
      />
      <div className="prompt-card-foot">
        <span className="prompt-card-meta">
          <PathLabel path={promptPathLabel(props.t, card)} className="prompt-card-path" />
          <span className="dim">{card.aliases.length === 0
            ? props.t('registry.prompts.card.noAliases')
            : props.t('registry.prompts.card.aliasCount', { count: String(card.aliases.length) })}</span>
        </span>
        <Button
          size="sm"
          variant="outline"
          data-prompt-revert={card.name}
          aria-label={promptActionLabel(props.t, 'revert', card.name)}
          disabled={!props.dirty || props.onRevert === undefined}
          onClick={() => props.onRevert?.(card)}
        >
          {props.t('registry.prompts.revert')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          data-prompt-save={card.name}
          aria-label={promptActionLabel(props.t, 'save', card.name)}
          disabled={!canSave}
          onClick={() => props.onSave?.(card)}
        >
          {props.t('registry.prompts.save')}
        </Button>
      </div>
      {editable ? null : <p className="dim prompt-card-note">{props.t('registry.prompts.readOnlyNote')}</p>}
      {props.onSave === undefined
        ? <p className="dim prompt-card-note">{props.t('registry.prompts.noWriteChannel')}</p>
        : null}
    </article>
  )
}

/** 按模型名找卡片根节点：属性值只含条目名，直接按 dataset 比对（不引 CSS.escape）。 */
function findCardElement(root: HTMLElement | null, name: string): HTMLElement | undefined {
  if (root === null) return undefined
  return Array.from(root.querySelectorAll<HTMLElement>('[data-prompt-card]'))
    .find((element) => element.dataset.promptCard === name)
}

/** chunk 入口：草稿、写状态、高亮与预览请求都在这里。 */
export function PromptRegistryView(props: RegistryViewProps): ReactNode {
  const [state, setState] = useState<PromptsPageState>(INITIAL_PROMPTS_PAGE_STATE)
  const [write, setWrite] = useState<ModelWriteUi>({ status: 'idle' })
  const [preview, setPreview] = useState<PromptPreviewPanelState>(INITIAL_PREVIEW_PANEL_STATE)
  const [retryTick, setRetryTick] = useState(0)
  const [agentRetryTick, setAgentRetryTick] = useState(0)
  // 预览请求的取消器：换 agent / 卸载都中止在途请求，不让旧回答落到新面板上。
  // 卸载清理与高亮定时器共用同一个空依赖 effect（见下面「卸载清理」一处）。
  const previewAbort = useRef<AbortController | null>(null)

  const lineage = usePromptLineage(props.onPromptLineage, props.refreshKey, retryTick)
  const agentList = usePreviewAgentList(props.onAgentList, props.refreshKey, agentRetryTick)
  const previewWired = props.onPreviewRequest !== undefined

  // handler 变化（cwd / client）：丢弃旧名单并中止在途预览 / 名单请求，重置选择。
  const previousAgentListHandler = useRef(props.onAgentList)
  useEffect(() => {
    if (previousAgentListHandler.current === props.onAgentList) return
    previousAgentListHandler.current = props.onAgentList
    previewAbort.current?.abort()
    setPreview(INITIAL_PREVIEW_PANEL_STATE)
  }, [props.onAgentList])

  // 名单就绪后：当前选择为空或不在新名单里就选名称排序第一项（只落选中，不自动
  // 请求——预览有副作用，必须由用户点「读取预览」触发）；选中项被移除时中止在途
  // 预览并重置选择。
  useEffect(() => {
    if (agentList.status !== 'ready') return
    const next = previewStateForAgents(preview, agentList.names)
    if (next === preview) return
    if (next.agent !== preview.agent) previewAbort.current?.abort()
    setPreview(next)
  }, [agentList, preview])

  const runPreview = useCallback((): void => {
    const handler = props.onPreviewRequest
    const agent = preview.agent
    if (handler === undefined || agent === null) return
    previewAbort.current?.abort()
    const controller = new AbortController()
    previewAbort.current = controller
    setPreview((previous) => previewStateLoading(previous, true))
    handler(agent, controller.signal)
      .then((view: PromptPreviewView) => {
        if (controller.signal.aborted) return
        setPreview((previous) => previewStateSettled(previous, agent, { ok: true, view }))
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setPreview((previous) => previewStateSettled(previous, agent, { ok: false, error }))
      })
  }, [props.onPreviewRequest, preview.agent])

  // 高亮定时器：只在卸载时清理，绝不在「焦点被消费」引起的重跑里清（反例见文件头）。
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 卸载清理只有这一处：高亮定时器 + 在途预览请求（两者都只属于本视图生命周期）。
  useEffect(() => () => {
    if (highlightTimer.current !== null) clearTimeout(highlightTimer.current)
    previewAbort.current?.abort()
  }, [])

  const changeDraft = (card: PromptCard, text: string): void => {
    setState((previous) => ({ ...previous, drafts: draftsAfterEdit(card, previous.drafts, text) }))
  }

  const revertDraft = (card: PromptCard): void => {
    setState((previous) => ({ ...previous, drafts: draftsAfterRevert(card, previous.drafts) }))
  }

  const runWrite = (
    edits: readonly RegistryEdit[],
    label: string,
    afterOk?: (outcome: RegistryWriteOutcome) => void,
  ): void => {
    const handler = props.onRegistryWrite
    if (handler === undefined) return
    setWrite({ status: 'writing', label })
    handler(edits)
      .then((outcome) => {
        setWrite({ status: 'done', outcome })
        if (outcome.changedCount > 0 && outcome.reloadError !== undefined) {
          setRetryTick((value) => value + 1)
        }
        afterOk?.(outcome)
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) {
          setWrite({ status: 'idle' })
          return
        }
        setWrite({ status: 'error', message: errorMessage(error) })
      })
  }

  const save = (card: PromptCard): void => {
    const text = promptTextOf(card, state.drafts)
    const edit = setSysPromptEditOf(card, text)
    if (edit === null) return
    runWrite([edit], props.t('registry.prompts.saveLabel', { name: card.name }), (outcome) => {
      // 只有回读成功、新值真的进了快照，草稿才清；回读失败时保留，卡片继续显示用户改动。
      setState((previous) => ({ ...previous, drafts: draftsAfterWrite(card, previous.drafts, outcome) }))
    })
  }

  // 跨页聚焦：目标在继承投影里才消费（滚动 + 高亮 + 定时退场）；不在就等下一份投影。
  useEffect(() => {
    const view = lineage.view
    if (view === null) return
    const name = promptFocusTarget(props.focus, view)
    if (name === null) return
    setState((previous) => ({ ...previous, highlighted: name }))
    if (highlightTimer.current !== null) clearTimeout(highlightTimer.current)
    highlightTimer.current = setTimeout(() => {
      highlightTimer.current = null
      setState((previous) => ({ ...previous, highlighted: null }))
    }, PROMPT_HIGHLIGHT_MS)
    props.onFocusConsumed?.()
  }, [props.focus, lineage.view, props.onFocusConsumed])

  if (lineage.status === 'unavailable') {
    return (
      <PromptsStatus
        t={props.t}
        message={props.t('registry.prompts.unwired')}
      />
    )
  }
  if (lineage.status === 'error') {
    return (
      <PromptsStatus
        t={props.t}
        alert
        message={props.t('registry.prompts.failed', { message: lineage.error ?? '' })}
        onRetry={() => setRetryTick((value) => value + 1)}
      />
    )
  }
  if (lineage.view === null) {
    return <PromptsStatus t={props.t} message={props.t('registry.prompts.loading')} />
  }

  return (
    <PromptsPageView
      t={props.t}
      lineage={lineage.view}
      state={state}
      write={write}
      writeBusy={props.registryWriteBusy === true || write.status === 'writing'}
      onDraft={props.onRegistryWrite === undefined ? undefined : changeDraft}
      onSave={props.onRegistryWrite === undefined ? undefined : save}
      onRevert={revertDraft}
      preview={preview}
      previewAgentList={agentList}
      onPreviewAgentsRetry={() => setAgentRetryTick((value) => value + 1)}
      previewWired={previewWired}
      onPreviewAgent={(agent: string) => {
        previewAbort.current?.abort()
        setPreview((previous) => previewStateWithAgent(previous, agent))
      }}
      onPreviewRequest={runPreview}
      onPreviewToggle={(source: PromptSourceId) => {
        setPreview((previous) => ({ ...previous, collapsed: toggledPreviewGroup(previous.collapsed, source) }))
      }}
    />
  )
}

/** 读面状态提示（未接线 / 读取中 / 失败重试）；保持页面根与 data-registry-view 契约。 */
function PromptsStatus(props: {
  readonly t: RegistryTranslator
  readonly message: string
  readonly alert?: boolean | undefined
  readonly onRetry?: (() => void) | undefined
}): ReactNode {
  return (
    <section
      className="prompts-page"
      data-registry-view="prompts"
      aria-label={props.t('registry.prompts.page.label')}
    >
      <div
        className={props.alert === true ? 'list-chunk-status list-chunk-status-error' : 'list-chunk-status'}
        role={props.alert === true ? 'alert' : 'status'}
      >
        <p>{props.message}</p>
        {props.onRetry === undefined
          ? null
          : <Button variant="outline" size="sm" onClick={props.onRetry}>{props.t('shell.retry')}</Button>}
      </div>
    </section>
  )
}
