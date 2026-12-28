/**
 * Prompt-inheritance projection read hook (#216, chunk private).
 *
 * Keeps the abortable request, stale-answer discard and retry lifecycle in one
 * place; the page keeps draft / write / highlight state and renders the server
 * `PromptLineageView`. A changed handler (cwd / client) drops the previous
 * view; a refresh-key change or retry keeps the previous view only while the
 * new request is loading, so write read-backs do not flash the page.
 */
import { useEffect, useRef, useState } from 'react'
import { errorMessage, isAbortError } from '../../../control/client-contract/client-errors.ts'

import type { PromptLineageView } from '../../../control/index.ts'
import type { PromptLineageHandler } from '../../../dsh/client/chunk-contracts.ts'

export interface PromptLineageLoad {
  readonly status: 'unavailable' | 'loading' | 'ready' | 'error'
  readonly view: PromptLineageView | null
  readonly error?: string | undefined
}

interface LineageLoadState {
  readonly status: PromptLineageLoad['status']
  readonly handler: PromptLineageHandler | undefined
  readonly view: PromptLineageView | null
  readonly error?: string | undefined
}

/**
 * @param handler - cwd-bound prompt-lineage handler from the page shell.
 * @param refreshKey - triggers a refetch when it changes (successful read-back).
 * @param retryTick - explicit retry tick after a read error / write without read-back.
 */
export function usePromptLineage(
  handler: PromptLineageHandler | undefined,
  refreshKey: number,
  retryTick: number,
): PromptLineageLoad {
  const [state, setState] = useState<LineageLoadState>(() => handler === undefined
    ? { status: 'unavailable', handler: undefined, view: null }
    : { status: 'loading', handler, view: null })
  const requestSeqRef = useRef(0)

  useEffect(() => {
    const requestId = ++requestSeqRef.current
    if (handler === undefined) {
      setState({ status: 'unavailable', handler: undefined, view: null })
      return
    }
    const controller = new AbortController()
    setState((previous) => ({
      status: 'loading',
      handler,
      view: previous.handler === handler ? previous.view : null,
    }))
    handler(controller.signal)
      .then((view) => {
        if (controller.signal.aborted || requestId !== requestSeqRef.current) return
        setState({ status: 'ready', handler, view })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestId !== requestSeqRef.current || isAbortError(error)) return
        setState({ status: 'error', handler, view: null, error: errorMessage(error) })
      })
    return () => { controller.abort() }
  }, [handler, refreshKey, retryTick])

  if (handler === undefined) return { status: 'unavailable', view: null }
  // Handler identity changed during render (cwd switch): never expose the old
  // scope's view before the effect starts the new request.
  if (state.handler !== handler) return { status: 'loading', view: null }
  return {
    status: state.status,
    view: state.view,
    ...(state.error === undefined ? {} : { error: state.error }),
  }
}
