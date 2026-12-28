/**
 * Per-view `/agents` collection read for the agents page (#279).
 *
 * Reads only when the agents view is active; a hidden view never reacts to
 * cwd / refreshKey changes. On reactivation it fetches only when cwd, the
 * handler or refreshKey changed while hidden (otherwise a pure tab switch
 * stays request-free). Loading / error / retry stay page-local.
 */
import { useEffect, useRef, useState } from 'react'
import { errorMessage, isAbortError } from '../../control/client-contract/client-errors.ts'

import type { AgentResource } from '../../control/index.ts'
import type { AgentListHandler } from '../../dsh/client/chunk-contracts.ts'

export type AgentCollectionStatus = 'loading' | 'ready' | 'error' | 'unwired'

export interface AgentCollectionState {
  readonly status: AgentCollectionStatus
  readonly agents: readonly AgentResource[]
  readonly error: string
}

export interface AgentCollectionInput {
  readonly handler: AgentListHandler | undefined
  readonly cwd: string | undefined
  readonly active: boolean
  readonly refreshKey: number
  readonly retryTick: number
}

interface StoredCollection extends AgentCollectionState {
  readonly cwdTag: string
}

interface LoadedKey {
  readonly handler: AgentListHandler
  readonly cwdTag: string
  readonly refreshKey: number
  readonly retryTick: number
}

const cwdTagOf = (cwd: string | undefined): string => cwd ?? '__user__'

export function useAgentCollection(input: AgentCollectionInput): AgentCollectionState {
  const { handler, cwd, active, refreshKey, retryTick } = input
  const tag = cwdTagOf(cwd)
  const [stored, setStored] = useState<StoredCollection>(() => ({
    cwdTag: tag,
    status: handler === undefined ? 'unwired' : 'loading',
    agents: [],
    error: '',
  }))
  const requestIdRef = useRef(0)
  const loadedRef = useRef<LoadedKey | null>(null)

  useEffect(() => {
    if (!active) return
    if (handler === undefined) {
      loadedRef.current = null
      setStored((previous) => ({
        cwdTag: tag,
        status: 'unwired',
        agents: previous.cwdTag === tag ? previous.agents : [],
        error: '',
      }))
      return
    }
    const loaded = loadedRef.current
    if (
      loaded !== null
      && loaded.handler === handler
      && loaded.cwdTag === tag
      && loaded.refreshKey === refreshKey
      && loaded.retryTick === retryTick
    ) return
    const controller = new AbortController()
    const requestId = ++requestIdRef.current
    setStored((previous) => ({
      cwdTag: tag,
      status: 'loading',
      agents: previous.cwdTag === tag ? previous.agents : [],
      error: '',
    }))
    handler(controller.signal)
      .then((payload) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return
        loadedRef.current = { handler, cwdTag: tag, refreshKey, retryTick }
        setStored({ cwdTag: tag, status: 'ready', agents: payload.agents, error: '' })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current || isAbortError(error)) return
        loadedRef.current = null
        setStored((previous) => ({
          cwdTag: tag,
          status: 'error',
          agents: previous.cwdTag === tag ? previous.agents : [],
          error: errorMessage(error),
        }))
      })
    return () => { controller.abort() }
  }, [active, handler, tag, refreshKey, retryTick])

  const sameTag = stored.cwdTag === tag
  if (handler === undefined) return { status: 'unwired', agents: [], error: '' }
  if (!sameTag) return { status: 'loading', agents: [], error: '' }
  const loaded = loadedRef.current
  const staleReady = stored.status === 'ready' && active && (
    loaded === null
    || loaded.handler !== handler
    || loaded.cwdTag !== tag
    || loaded.refreshKey !== refreshKey
    || loaded.retryTick !== retryTick
  )
  if (staleReady) return { status: 'loading', agents: stored.agents, error: '' }
  return { status: stored.status, agents: stored.agents, error: stored.error }
}
