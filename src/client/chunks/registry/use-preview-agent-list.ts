/**
 * Preview agent-directory read hook (#268, chunk private).
 *
 * Reads the `/agents` collection through the page-bound `onAgentList`
 * handler: abortable, stale-answer discarding, handler / refreshKey / retry
 * changes re-request, and loading / ready / error / unwired states stay
 * explicit. Nothing here falls back to a snapshot.
 */
import { useEffect, useRef, useState } from 'react'
import { errorMessage, isAbortError } from '../../../control/client-contract/client-errors.ts'
import type { AgentListHandler } from '../../../dsh/client/chunk-contracts.ts'
import { previewAgentNames, type PreviewAgentList } from './prompt-preview-model.ts'

interface AgentListLoadState {
  readonly handler: AgentListHandler | undefined
  readonly refreshKey: number
  readonly retryTick: number
  readonly list: PreviewAgentList
}

export function usePreviewAgentList(
  handler: AgentListHandler | undefined,
  refreshKey: number,
  retryTick: number,
): PreviewAgentList {
  const [state, setState] = useState<AgentListLoadState>(() => ({
    handler,
    refreshKey,
    retryTick,
    list: handler === undefined ? { status: 'unwired' } : { status: 'loading' },
  }))
  const requestSeqRef = useRef(0)

  useEffect(() => {
    const requestId = ++requestSeqRef.current
    if (handler === undefined) {
      setState({ handler: undefined, refreshKey, retryTick, list: { status: 'unwired' } })
      return
    }
    const controller = new AbortController()
    setState({ handler, refreshKey, retryTick, list: { status: 'loading' } })
    handler(controller.signal)
      .then((payload) => {
        if (controller.signal.aborted || requestId !== requestSeqRef.current) return
        setState({
          handler,
          refreshKey,
          retryTick,
          list: { status: 'ready', names: previewAgentNames(payload.agents) },
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestId !== requestSeqRef.current || isAbortError(error)) return
        setState({ handler, refreshKey, retryTick, list: { status: 'error', message: errorMessage(error) } })
      })
    return () => { controller.abort() }
  }, [handler, refreshKey, retryTick])

  if (handler === undefined) return { status: 'unwired' }
  if (state.handler !== handler || state.refreshKey !== refreshKey || state.retryTick !== retryTick) {
    return { status: 'loading' }
  }
  return state.list
}
