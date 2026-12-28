/**
 * 模型关联 chunk 入口页面的状态 / effect / 写读管线 hook（票 #217 从 model-links.tsx 拆出）。
 *
 * 持有页面 UI 状态、写动作、别名链按需读面、复制反馈与跨页聚焦解析；行与查询
 * 仍来自服务端 RegistryView 投影（useRegistryProjection），本 hook 只保留页面
 * 状态的组合与写后刷新，不重算服务端关系规则。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ControlClientError, errorMessage, isAbortError } from '../../../control/client-contract/client-errors.ts'
import {
  EMPTY_ADD_MODEL_DRAFT,
  addModelCheckOf,
  buildAddModelEdit,
  deleteModelEditOf,
  setAvailableEditOf,
} from './model-detail.ts'
import {
  registryQueryOf,
  resolveFocusTarget,
} from './model-links.ts'
import { useRegistryProjection } from './registry-view-read.ts'
import { usePromptLineage } from './use-prompt-lineage.ts'
import { INITIAL_MODELS_PAGE_STATE } from './models-page-state.ts'

import type { GroupAvailabilityAction, ModelRow, RegistryEdit, RegistrySpace, RegistryViewQuery } from '../../../control/index.ts'
import type { RegistryViewProps } from '../../../dsh/client/chunk-contracts.ts'
import type { AliasChainState, AliasCopyStatus } from './alias-detail.ts'
import type { AddModelDraft, ModelWriteUi } from './model-detail.ts'
import type { RegistrySelection } from './model-links.ts'
import type { ModelsPagePatch, ModelsPageState, ModelsPageViewProps } from './models-page-state.ts'

export type ModelRegistryViewController =
  | { readonly kind: 'unwired' }
  | { readonly kind: 'error'; readonly message: string; readonly onRetry: () => void }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly page: ModelsPageViewProps }

/** chunk 入口的状态机：页面状态、投影查询与写/链/复制/聚焦管线。 */
export function useModelRegistryView(props: RegistryViewProps): ModelRegistryViewController {
  const [state, setState] = useState<ModelsPageState>(INITIAL_MODELS_PAGE_STATE)
  const [write, setWrite] = useState<ModelWriteUi>({ status: 'idle' })
  const applyState = (patch: ModelsPagePatch): void => {
    // 切空间 / 切类别会换写入层与表单语义：关闭新增与删除确认，草稿清空。
    if (patch.space !== undefined || patch.kind !== undefined) {
      setWrite({ status: 'idle' })
      setState((previous) => ({
        ...previous,
        ...patch,
        addOpen: false,
        addDraft: EMPTY_ADD_MODEL_DRAFT,
        deleteConfirm: false,
      }))
      return
    }
    setState((previous) => ({ ...previous, ...patch }))
  }
  const select = (selection: RegistrySelection): void => {
    setWrite({ status: 'idle' })
    setState((previous) => ({
      ...previous,
      selected: selection,
      detailOpen: true,
      remapTarget: null,
      addOpen: false,
      deleteConfirm: false,
    }))
  }

  // 项目 → 合并回退读服务端关系投影的可用性事实（availability.spaces.project），
  // 不再从 snapshot.scope 预判；首次请求项目空间拿到不可用后回落到合并空间。
  const [projectAvailable, setProjectAvailable] = useState<boolean | null>(null)
  const requestSpace: RegistrySpace = state.space === 'project' && projectAvailable === false
    ? 'merged'
    : state.space
  const trimmedText = state.text.trim()
  const query = useMemo<RegistryViewQuery>(() => registryQueryOf({
    space: requestSpace,
    kind: state.kind,
    text: trimmedText,
    sort: state.sort,
    direction: state.direction,
    onlyIssues: state.onlyIssues,
  }), [requestSpace, state.kind, trimmedText, state.sort, state.direction, state.onlyIssues])
  const handler = props.onRegistryView
  const [retryTick, setRetryTick] = useState(0)
  const {
    queryError,
    matchingView,
    displayView,
    knownRows,
    selectionState,
    loadFocusRows,
    revalidate,
  } = useRegistryProjection({
    handler,
    query,
    refreshKey: props.refreshKey,
    retryTick,
    selected: state.selected,
  })
  useEffect(() => {
    if (displayView === null) return
    setProjectAvailable(displayView.availability.spaces.project)
  }, [displayView])
  const lineage = usePromptLineage(props.onPromptLineage, props.refreshKey, retryTick)
  const selectedRow = selectionState.selectedRow
  const aliasName = selectedRow?.kind === 'alias' ? selectedRow.name : null
  // The list auto-selects its first row for the detail view; `/chain-report`
  // is still read only after an explicit alias selection (no eager prefetch).
  const explicitAlias = state.selected?.kind === 'alias' ? state.selected.name : null
  const chainAgent = selectedRow?.kind === 'alias' && explicitAlias === selectedRow.name
    ? selectedRow.users[0]
    : undefined

  // 按需读面：别名详情按「第一个使用方」读一次解析报告；切选中 / 回读会中止
  // 上一请求。切换瞬间仍拿到旧报告时，视图按 chainForAlias 当未读取处理。
  const [chain, setChain] = useState<AliasChainState>({ status: 'idle' })
  const [chainAttempt, setChainAttempt] = useState(0)
  const chainHandler = props.onChainReport
  useEffect(() => {
    if (chainHandler === undefined || aliasName === null || chainAgent === undefined) {
      setChain({ status: 'idle' })
      return
    }
    const controller = new AbortController()
    setChain({ status: 'loading', alias: aliasName, agent: chainAgent })
    chainHandler(chainAgent, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setChain({
          status: 'ready',
          alias: aliasName,
          agent: chainAgent,
          report: result.report,
          exhausted: result.exhausted,
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        setChain({ status: 'error', alias: aliasName, agent: chainAgent, message: errorMessage(error) })
      })
    return () => controller.abort()
  }, [chainHandler, aliasName, chainAgent, chainAttempt, props.refreshKey])

  // 复制名称：浏览器剪贴板缺失时给失败反馈，不静默。
  const [copy, setCopy] = useState<{ readonly name: string; readonly status: AliasCopyStatus } | null>(null)
  const copyName = (): void => {
    if (aliasName === null) return
    const clipboard = globalThis.navigator?.clipboard
    if (clipboard === undefined) {
      setCopy({ name: aliasName, status: 'failed' })
      return
    }
    void clipboard.writeText(aliasName)
      .then(() => setCopy({ name: aliasName, status: 'copied' }))
      .catch(() => setCopy({ name: aliasName, status: 'failed' }))
  }
  const copied: AliasCopyStatus =
    copy !== null && aliasName !== null && copy.name === aliasName ? copy.status : 'idle'

  // 写动作统一走页面的单一写通道（票 62）：这里是唯一的 in-flight 状态来源，
  // 写失败是结果行而不是异常；只有 abort 会 reject。
  const runWrite = (edits: readonly RegistryEdit[], label: string, afterOk?: () => void): void => {
    const writeHandler = props.onRegistryWrite
    if (writeHandler === undefined) return
    setWrite({ status: 'writing', label })
    writeHandler(edits)
      .then((outcome) => {
        setWrite({ status: 'done', outcome })
        if (outcome.changedCount > 0) {
          // 写后回读成功会推进 refreshKey（触发重取）；回读失败时主动重取投影。
          if (outcome.reloadError !== undefined) setRetryTick((value) => value + 1)
          afterOk?.()
        }
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) {
          setWrite({ status: 'idle' })
          return
        }
        setWrite({ status: 'error', message: errorMessage(error) })
      })
  }

  // 整组可用性写面（#269）：只提交 group + action，成功（含 unchanged）后异步
  // 条件回读一次投影；写与回读随卸载中止，不阻塞反馈。
  const groupAbortRef = useRef<AbortController | null>(null)
  useEffect(() => () => {
    groupAbortRef.current?.abort()
  }, [])
  const toggleGroup = (group: string, action: GroupAvailabilityAction): void => {
    const groupHandler = props.onGroupAvailability
    if (groupHandler === undefined) return
    groupAbortRef.current?.abort()
    const controller = new AbortController()
    groupAbortRef.current = controller
    const verb = action === 'close' ? props.t('registry.group.toggleClose') : props.t('registry.group.toggleOpen')
    setWrite({ status: 'writing', label: verb + ' · ' + group })
    void groupHandler({ group, action }, controller.signal)
      .then((report) => {
        if (controller.signal.aborted) return
        setWrite({ status: 'done-group', report })
        void revalidate(controller.signal)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) {
          setWrite({ status: 'idle' })
          return
        }
        const controlled = error instanceof ControlClientError ? error : undefined
        setWrite({
          status: 'error',
          message: errorMessage(error),
          ...(controlled?.rejections === undefined ? {} : { rejections: controlled.rejections }),
          ...(controlled?.report === undefined ? {} : { report: controlled.report }),
        })
      })
  }

  const toggleAvailable = (row: ModelRow, available: boolean): void => {
    runWrite([setAvailableEditOf(row, available)], props.t('registry.write.label.update', { name: row.name }))
  }

  const deleteModel = (row: ModelRow): void => {
    runWrite([deleteModelEditOf(row)], props.t('registry.write.label.delete', { name: row.name }), () => {
      setState((previous) => ({ ...previous, deleteConfirm: false, selected: null }))
    })
  }

  const addModel = (draft: AddModelDraft): void => {
    const check = addModelCheckOf(props.t, lineage.view, matchingView?.query.space ?? requestSpace, draft)
    if (!check.canSubmit || check.target === undefined) return
    const name = draft.name.trim()
    // 写后回读会让新行进入投影；选中先指向它，重取完成后详情自动接上。
    setState((previous) => ({ ...previous, selected: { kind: 'model', name } }))
    runWrite([buildAddModelEdit(check.target, draft)], props.t('registry.write.label.add', { name }), () => {
      setState((previous) => ({
        ...previous,
        addOpen: false,
        addDraft: EMPTY_ADD_MODEL_DRAFT,
        deleteConfirm: false,
        selected: { kind: 'model', name },
      }))
    })
  }

  // 跨页聚焦：经服务端投影查目标；当前空间没有、merged 有就切 merged。
  // 找不到不消费，等下一份快照 / 投影再试。
  useEffect(() => {
    const focus = props.focus
    if (focus === null || focus === undefined || handler === undefined) return
    if (focus.kind !== 'alias' && focus.kind !== 'model') return
    const controller = new AbortController()
    resolveFocusTarget(focus, state.space, (space, kind) => loadFocusRows(space, kind, focus.name, controller.signal))
      .then((target) => {
        if (controller.signal.aborted || target === null) return
        setWrite({ status: 'idle' })
        setState((previous) => ({
          ...previous,
          space: target.space,
          kind: target.kind,
          text: '',
          onlyIssues: false,
          selected: { kind: target.kind, name: target.name },
          detailOpen: true,
          remapTarget: null,
          addOpen: false,
          addDraft: EMPTY_ADD_MODEL_DRAFT,
          deleteConfirm: false,
        }))
        props.onFocusConsumed?.()
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
      })
    return () => { controller.abort() }
  }, [props.focus, props.onFocusConsumed, displayView, handler, state.space, loadFocusRows])

  if (handler === undefined) return { kind: 'unwired' }
  if (queryError !== null) {
    return {
      kind: 'error',
      message: queryError,
      onRetry: () => setRetryTick((value) => value + 1),
    }
  }
  if (displayView === null) return { kind: 'loading' }
  return {
    kind: 'ready',
    page: {
      t: props.t,
      view: displayView,
      lineage: lineage.view,
      knownRows,
      state,
      onState: applyState,
      onSelect: select,
      chain,
      copied,
      onCopyName: copyName,
      onRetryChain: () => setChainAttempt((attempt) => attempt + 1),
      write,
      writeBusy: props.registryWriteBusy === true || write.status === 'writing',
      onToggleAvailable: props.onRegistryWrite === undefined ? undefined : toggleAvailable,
      onToggleGroup: props.onGroupAvailability === undefined ? undefined : toggleGroup,
      onDeleteModel: props.onRegistryWrite === undefined ? undefined : deleteModel,
      onAddModel: props.onRegistryWrite === undefined ? undefined : addModel,
      onRequestFocus: props.onRequestFocus,
    },
  }
}
