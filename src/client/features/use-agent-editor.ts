/**
 * 智能体编辑器的选中 / 草稿 / compose / 保存管线 hook（票 #217 从 AgentsWorkspace 拆出）。
 *
 * 草稿按「工作空间 + agent」分桶；compose 随选中与范围重跑；保存统一走
 * plan 预览 → commit 的单一写管线，并记录历史报告。只经传入的 ControlClient
 * 发请求，不读宿主服务。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ControlClientError, errorMessage, isAbortError } from '../../control/client-errors.ts'

import type { ControlClient, ComposedAgentDocument, DocumentEdit, WriteReport } from '../../control/index.ts'
import type { DocState, SaveState } from './editor-parts.tsx'
import type { HistoryEntry } from './operation-history.tsx'

/** 一个工作空间内部的状态：选中项与草稿（切回时原样还原）。 */
interface ScopeLocalState {
  readonly selected: string | null
  readonly drafts: Record<string, Record<string, string>>
}

const EMPTY_DRAFTS: Readonly<Record<string, string>> = Object.freeze({})
const EMPTY_LOCAL_STATE: ScopeLocalState = Object.freeze({ selected: null, drafts: {} })

export interface AgentEditorInput {
  readonly client: ControlClient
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
  readonly doc: ComposedAgentDocument | null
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
  const { client, cwd, scopeKey, workspaceTitle } = input

  /* ── 选中与文档（按工作空间分桶） ── */
  const [localStates, setLocalStates] = useState<Record<string, ScopeLocalState>>({})
  const local = localStates[scopeKey] ?? EMPTY_LOCAL_STATE
  const selected = local.selected
  const drafts = local.drafts
  const [doc, setDoc] = useState<ComposedAgentDocument | null>(null)
  const [docState, setDocState] = useState<DocState>('idle')
  const [docError, setDocError] = useState('')
  const [composeAttempt, setComposeAttempt] = useState(0)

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

  // compose：随选中 / 范围变化；重跑（换 agent / 重试 / 刷新后 recompose）即中止上一次。
  useEffect(() => {
    if (selected === null) {
      setDoc(null)
      setDocState('idle')
      return
    }
    const controller = new AbortController()
    setDocState('loading')
    client.compose(selected, { signal: controller.signal, cwd })
      .then((next) => {
        if (controller.signal.aborted) return
        setDoc(next)
        setDocState('ready')
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        setDocState('error')
        setDocError(errorMessage(error))
      })
    return () => controller.abort()
  }, [client, selected, composeAttempt, cwd])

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

  /* ── 保存流程：drafts → edits → /plan → 预览 → /commit ── */

  const runPlan = (edits: readonly DocumentEdit[]): void => {
    if (selected === null) return
    writeAbortRef.current?.abort()
    const controller = new AbortController()
    writeAbortRef.current = controller
    setSave({ status: 'planning' })
    client.plan(selected, edits, { signal: controller.signal, cwd })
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
    writeAbortRef.current?.abort()
    const controller = new AbortController()
    writeAbortRef.current = controller
    setSave({ status: 'committing', plan, edits })
    client.commit(edits, { signal: controller.signal, cwd })
      .then((report) => {
        if (controller.signal.aborted) return
        recordReport(report)
        // 成功后重新 compose（编辑器对账到已保存文本）并只清已提交块的草稿。
        clearCommittedDrafts(edits)
        setSave({ status: 'idle' })
        setComposeAttempt((a) => a + 1)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return
        // 适配层把「任一文件失败」表达为携带 report 的 ControlClientError，照常入账。
        const report = error instanceof ControlClientError ? error.report : undefined
        if (report !== undefined) recordReport(report)
        setSave({ status: 'failed', message: errorMessage(error) })
      })
  }

  const recordReport = (report: WriteReport): void => {
    setReports((prev) => [{ report, workspace: workspaceTitle }, ...prev])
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
