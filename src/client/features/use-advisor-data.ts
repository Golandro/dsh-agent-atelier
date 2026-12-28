/**
 * On-demand advisor read state (#274 / #279).
 *
 * Mounted in the workspace while the advisor panel is open; the four
 * diagnostic reads run in parallel through the advisor read handler. Closing
 * the panel clears the data and reopening starts a fresh read. Hidden agents
 * view: no refresh while hidden; reactivation refetches only when stale.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage, isAbortError } from '../../control/client-contract/client-errors.ts'

import type { AdvisorData, AdvisorReadHandler } from '../ui-core/diagnostic-read-request.ts'

export type AdvisorLoad =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'unwired' }
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'ready'; readonly data: AdvisorData }

export interface AdvisorDataInput {
  readonly open: boolean
  readonly active: boolean
  readonly handler: AdvisorReadHandler | undefined
  readonly refreshKey: number
}

interface LoadedKey {
  readonly handler: AdvisorReadHandler
  readonly refreshKey: number
  readonly retryTick: number
}

export interface AdvisorDataController {
  readonly load: AdvisorLoad
  retry(): void
}

export function useAdvisorData(input: AdvisorDataInput): AdvisorDataController {
  const { open, active, handler, refreshKey } = input
  const [retryTick, setRetryTick] = useState(0)
  const [load, setLoad] = useState<AdvisorLoad>({ status: 'idle' })
  const requestIdRef = useRef(0)
  const loadedRef = useRef<LoadedKey | null>(null)

  useEffect(() => {
    if (!open) {
      loadedRef.current = null
      requestIdRef.current += 1
      setLoad({ status: 'idle' })
      return
    }
    if (!active) return
    if (handler === undefined) {
      loadedRef.current = null
      setLoad({ status: 'unwired' })
      return
    }
    const loaded = loadedRef.current
    if (loaded !== null && loaded.handler === handler && loaded.refreshKey === refreshKey && loaded.retryTick === retryTick) {
      return
    }
    const controller = new AbortController()
    const requestId = ++requestIdRef.current
    setLoad({ status: 'loading' })
    handler(controller.signal)
      .then((data) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return
        loadedRef.current = { handler, refreshKey, retryTick }
        setLoad({ status: 'ready', data })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current || isAbortError(error)) return
        loadedRef.current = null
        setLoad({ status: 'error', message: errorMessage(error) })
      })
    return () => { controller.abort() }
  }, [open, active, handler, refreshKey, retryTick])

  const retry = useCallback((): void => setRetryTick((value) => value + 1), [])
  return { load, retry }
}

