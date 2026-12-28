/**
 * 智能体编辑器的选中 / 草稿 / compose / 保存管线 hook（票 #217 从 AgentsWorkspace 拆出）。
 *
 * 草稿按「工作空间 + agent」分桶；compose 随选中与范围重跑；保存统一走
 * plan 预览 → commit 的单一写管线，并记录历史报告。只经传入的 ControlClient
 * 发请求，不读宿主服务。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ControlClientError, errorMessage, isAbortError } from '../../control/client-contract/client-errors.ts'
import { agentChunksReaderOf, agentDetailReaderOf, agentIdentityOf, agentWriterOf } from '../ui-core/agent-identity.ts'
import { useTranslator } from '../ui-react/translator-runtime.tsx'

import type { AgentDetailPayload, AgentResource, ControlClient, DocumentEdit, WriteResult } from '../../control/index.ts'
import type { DocState, SaveState } from './editor-parts.tsx'
import type { HistoryEntry, HistoryResultRow } from './operation-history.tsx'
import type { AgentCollectionStatus } from './use-agent-collection.ts'

/** 一个工作空间内部的状态：选中项与草稿（切回时原样还原）。 */
interface ScopeLocalState {
  readonly selected: string | null
  readonly drafts: Record<string, Record<string, string>>
}

const EMPTY_DRAFTS: Readonly<Record<string, string>> = Object.freeze({})
const EMPTY_LOCAL_STATE: ScopeLocalState = Object.freeze({ selected: null, drafts: {} })

export interface AgentEditorInput {
  readonly client: ControlClient
  /** Current agent rows, used to resolve the strict provider/origin/name identity. */
  readonly agents: readonly AgentResource[]
  readonly agentsStatus: AgentCollectionStatus
  readonly agentsError: string
  /** Whether the agents view is currently visible; hidden views do not refetch. */
  readonly active: boolean
  /** Advances after writes / refreshes; recomposes only while active. */
  readonly refreshKey: number
  /** Called after a successful agent write to advance the page refreshKey. */
  onWriteApplied(): void
  readonly cwd: string | undefined
  /** 当前范围桶键（工作空间 + 全局哨兵），草稿与选中按它分桶。 */
  readonly scopeKey: string
  /** 当前范围的展示名；写入历史报告时随每条记录保存。 */
  readonly workspaceTitle: string
}

export interface AgentEditorController {
  readonly selected: string | null
  readonly draftsForAgent: Readonly<Record<string, string>>
  readonly dirtyCount: number
  readonly doc: AgentDetailPayload | null
  readonly docState: DocState
  readonly docError: string
  readonly save: SaveState
  readonly saveBusy: boolean
  readonly reports: readonly HistoryEntry[]
  handleSelect(name: string | null): void
  handleDraftText(blockId: string, text: string): void
  handleSaveBlock(blockId: string): void
  handleRevertBlock(blockId: string): void
  handleSaveAll(): void
  handleRevertAll(): void
  handleCancelPlan(): void
  confirmCommit(): void
  /** 重试 / 刷新后重跑 compose 的唯一入口。 */
  requestCompose(): void
  /** 切换范围时作废未确认的 plan / 保存状态。 */
  resetSave(): void
}

export function useAgentEditor(input: AgentEditorInput): AgentEditorController {
  const { client, agents, agentsStatus, agentsError, active, refreshKey, onWriteApplied, cwd, scopeKey, workspaceTitle } = input
  const { t } = useTranslator()

  /* ── 选中与文档（按工作空间分桶） ── */
  const [localStates, setLocalStates] = useState<Record<string, ScopeLocalState>>({})
  const local = localStates[scopeKey] ?? EMPTY_LOCAL_STATE
  const selected = local.selected
  const drafts = local.drafts
  const selectedIdentity = selected === null ? undefined : agentIdentityOf(agents, selected)
  const [doc, setDoc] = useState<AgentDetailPayload | null>(null)
  const [docState, setDocState] = useState<DocState>('idle')
  const [docError, setDocError] = useState('')
  const [composeAttempt, setComposeAttempt] = useState(0)
  const composeKeyRef = useRef<string | null>(null)

  /* ── 保存流程 ── */
  const [save, setSave] = useState<SaveState>({ status: 'idle' })
  const [reports, setReports] = useState<HistoryEntry[]>([])

  const updateLocal = (updater: (state: ScopeLocalState) => ScopeLocalState): void => {
    setLocalStates((prev) => {
      const current = prev[scopeKey] ?? EMPTY_LOCAL_STATE
      const next = updater(current)
      return next === current ? prev : { ...prev, [scopeKey]: next }
    })
  }

  // 写路径是事件驱动的异步操作：卸载时中止在途请求。
  const writeAbortRef = useRef<AbortController | null>(null)
  useEffect(() => () => {
    writeAbortRef.current?.abort()
  }, [])

  // 文档读取：选中 + 集合身份就绪后并行读父详情与 chunks；隐藏期间不重取，
  // 重新激活时仅 cwd / refreshKey / 选中变化（陈旧）才重读。
  useEffect(() => {
    if (selected === null) {
      composeKeyRef.current = null
      setDoc(null)
      setDocState('idle')
      return
    }
    if (!active) return
    if (agentsStatus === 'unwired' || (agentsStatus === 'error' && agents.length === 0)) {
      setDocState('error')
      setDocError(agentsStatus === 'unwired' ? t('list.unwired') : agentsError)
      return
    }
    if (agentsStatus !== 'ready' && agents.length === 0) {
      setDocState('loading')
      return
    }
    if (selectedIdentity === undefined) {
      setDocState('error')
      setDocError(t('panel.editor.unknownAgent', { name: selected }))
      return
    }
    const requestKey = [
      selectedIdentity.providerId,
      selectedIdentity.origin,
      selectedIdentity.agentName,
      cwd ?? '',
      String(refreshKey),
      String(composeAttempt),
    ].join('\u0000')
    if (composeKeyRef.current === requestKey) return
    const controller = new AbortController()
    setDocState('loading')
    const reader = agentDetailReaderOf(client)
    if (reader === undefined) {
      setDocState('error')
      setDocError(t('panel.editor.documentReadUnavailable'))
      return () => controller.abort()
    }
    const chunksReader = agentChunksReaderOf(client)
    const detailRead = reader.readAgentDetail(selectedIdentity, { signal: controller.signal, cwd })
    const chunksRead = chunksReader === undefined
      ? Promise.resolve([])
      : chunksReader.readAgentChunks(selectedIdentity, { signal: controller.signal, cwd })
    Promise.all([detailRead, chunksRead])
      .then(([next]) => {
        if (controller.signal.aborted) return
        composeKeyRef.current = requestKey
        setDoc(next)
        setDocState('ready')
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        composeKeyRef.current = null
        setDocState('error')
        setDocError(errorMessage(error))
      })
    return () => controller.abort()
  }, [client, active, selected, selectedIdentity?.providerId, selectedIdentity?.origin, selectedIdentity?.agentName, agentsStatus, agentsError, agents.length, composeAttempt, cwd, refreshKey, t])

  const draftsForAgent = selected !== null ? (drafts[selected] ?? EMPTY_DRAFTS) : EMPTY_DRAFTS
  const dirtyCount = Object.keys(draftsForAgent).length
  const saveBusy = save.status === 'planning' || save.status === 'committing'

  /* ── 选中 / 草稿 ── */

  const handleSelect = (name: string | null): void => {
    if (name === '' || name === selected) return
    // 换 agent：草稿按 workspace + agent 分桶保留，未确认的 plan 作废。
    updateLocal((state) => ({ ...state, selected: name }))
    setSave({ status: 'idle' })
  }

  const handleDraftText = (blockId: string, text: string): void => {
    if (selected === null) return
    const sourceBlock = doc?.blocks.find((block) => block.id === blockId)
    updateLocal((state) => {
      const agentDrafts = state.drafts[selected] ?? {}
      const next = { ...agentDrafts }
      // 与块原文一致即清草稿（不算未保存改动）。
      if (sourceBlock !== undefined && text === sourceBlock.text) delete next[blockId]
      else next[blockId] = text
      return { ...state, drafts: { ...state.drafts, [selected]: next } }
    })
    // 草稿变化使未确认的 plan 失效（提交中的不折腾，成功路径会自行收尾）。
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  /* ── 保存流程：drafts → edits → planAgentWrite 预览 → applyAgentWrite ── */

  const runPlan = (edits: readonly DocumentEdit[]): void => {
    if (selected === null) return
    const writer = agentWriterOf(client)
    if (writer === undefined || selectedIdentity === undefined) {
      const message = writer === undefined
        ? t('panel.editor.writeUnavailable')
        : t('panel.editor.unknownAgent', { name: selected })
      setSave({ status: 'failed', message })
      return
    }
    writeAbortRef.current?.abort()
    const controller = new AbortController()
    writeAbortRef.current = controller
    setSave({ status: 'planning' })
    writer.planAgentWrite(selectedIdentity, edits, { signal: controller.signal, cwd })
      .then((plan) => {
        if (!controller.signal.aborted) setSave({ status: 'planned', plan, edits })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        setSave({ status: 'failed', message: errorMessage(error) })
      })
  }

  const handleSaveAll = (): void => {
    if (selected === null || doc === null) return
    const agentDrafts = drafts[selected] ?? {}
    const edits: DocumentEdit[] = []
    for (const block of doc.blocks) {
      const text = agentDrafts[block.id]
      if (text !== undefined && text !== block.text) {
        edits.push({ kind: 'setBlockText', agentName: selected, blockId: block.id, text })
      }
    }
    if (edits.length > 0) runPlan(edits)
  }

  // 块级保存：同一条 plan/commit 管线，只提交该块。
  const handleSaveBlock = (blockId: string): void => {
    if (selected === null || doc === null) return
    const block = doc.blocks.find((b) => b.id === blockId)
    const text = drafts[selected]?.[blockId]
    if (block === undefined || text === undefined || text === block.text) return
    runPlan([{ kind: 'setBlockText', agentName: selected, blockId: block.id, text }])
  }

  // 块级回退：只清该块草稿，编辑器经 sync 对账回已保存文本。
  const handleRevertBlock = (blockId: string): void => {
    if (selected === null) return
    updateLocal((state) => {
      const current = state.drafts[selected]
      if (current === undefined || !(blockId in current)) return state
      const next = { ...current }
      delete next[blockId]
      return { ...state, drafts: { ...state.drafts, [selected]: next } }
    })
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  const handleRevertAll = (): void => {
    if (selected === null) return
    updateLocal((state) => {
      if (state.drafts[selected] === undefined) return state
      const draftsNext = { ...state.drafts }
      delete draftsNext[selected]
      return { ...state, drafts: draftsNext }
    })
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  const confirmCommit = (): void => {
    if (save.status !== 'planned' || save.plan.rejections.length > 0) return
    const { plan, edits } = save
    const writer = agentWriterOf(client)
    if (writer === undefined || selected === null || selectedIdentity === undefined) {
      const message = writer === undefined
        ? t('panel.editor.writeUnavailable')
        : t('panel.editor.unknownAgent', { name: selected ?? '' })
      setSave({ status: 'failed', message })
      return
    }
    writeAbortRef.current?.abort()
    const controller = new AbortController()
    writeAbortRef.current = controller
    setSave({ status: 'committing', plan, edits })
    writer.applyAgentWrite(selectedIdentity, edits, {
      signal: controller.signal,
      cwd,
      ...(plan.base === undefined ? {} : { base: plan.base }),
    })
      .then((outcome) => {
        if (controller.signal.aborted) return
        const file = outcome.resource?.path ?? plan.entries[0]?.file ?? ''
        recordResults([{ ok: true, file, ...(outcome.unchanged ? { unchanged: true } : {}) }])
        // 成功后只推进 refreshKey（当前视图据此重新 compose 父详情 + chunks）并清已提交块草稿。
        clearCommittedDrafts(edits)
        setSave({ status: 'idle' })
        onWriteApplied()
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        // 写阶段失败携带完整 report；计划拒绝 / stale-plan 只有错误数据，不入操作历史。
        const report = error instanceof ControlClientError ? error.report : undefined
        if (report !== undefined) recordResults(reportResults(report.results))
        setSave({ status: 'failed', message: errorMessage(error) })
      })
  }

  const recordResults = (results: readonly HistoryResultRow[]): void => {
    if (results.length === 0) return
    setReports((prev) => [{ results, workspace: workspaceTitle }, ...prev])
  }

  const clearCommittedDrafts = (edits: readonly DocumentEdit[]): void => {
    if (selected === null) return
    updateLocal((state) => {
      const current = state.drafts[selected]
      if (current === undefined) return state
      const next = { ...current }
      for (const edit of edits) {
        if (edit.kind === 'setBlockText') delete next[edit.blockId]
      }
      return { ...state, drafts: { ...state.drafts, [selected]: next } }
    })
  }

  const handleCancelPlan = (): void => {
    setSave((prev) => (prev.status === 'planned' ? { status: 'idle' } : prev))
  }

  const requestCompose = useCallback((): void => {
    setComposeAttempt((attempt) => attempt + 1)
  }, [])

  const resetSave = (): void => setSave({ status: 'idle' })

  return {
    selected,
    draftsForAgent,
    dirtyCount,
    doc,
    docState,
    docError,
    save,
    saveBusy,
    reports,
    handleSelect,
    handleDraftText,
    handleSaveBlock,
    handleRevertBlock,
    handleSaveAll,
    handleRevertAll,
    handleCancelPlan,
    confirmCommit,
    requestCompose,
    resetSave,
  }
}

/** Map legacy-shaped report rows onto the UI history row shape. */
function reportResults(results: readonly WriteResult[]): readonly HistoryResultRow[] {
  return results.map((result) => result.ok
    ? { ok: true, file: result.file, ...(result.unchanged === true ? { unchanged: true } : {}) }
    : {
        ok: false,
        ...(result.file === undefined ? {} : { file: result.file }),
        code: result.code,
        message: result.message,
        ...(result.messageKey === undefined ? {} : { messageKey: result.messageKey }),
        ...(result.params === undefined ? {} : { params: result.params }),
      })
}
