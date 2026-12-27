/**
 * The host side of ticket 12: one plugin row owns the exact routes on
 * `ctx.webServer`, declares their host admission policy, bounds and parses
 * the request body, and hands the rest to the pure wire dispatcher.
 *
 * Route admission belongs to the host WebServer: this row declares `required`
 * when a `connection` service is mounted and `anonymous` when none is, and
 * receives the admitted Peer as the handler's trailing argument. The remaining
 * transport fences are the request-size cap and response-close →
 * AbortController.
 */
import { Buffer } from 'node:buffer'

import { AGENT_CONTROL_SERVICE } from '../../contract/index.ts'
import { createControlHandler, errorMessage, isAbortError } from '../../control/index.ts'
import { installHostEndpoint } from './endpoint.ts'
import { createPromptPreview } from './prompt-preview.ts'
import { CONTROL_PREFIX_ROUTE_PATHS, CONTROL_ROUTE_PATHS, MAX_BODY_BYTES, dispatchControlRequest } from './wire.ts'

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { ControlCore, ControlHandler } from '../../control/index.ts'
import type { PromptPreview } from './prompt-preview.ts'

/** The host route-admission policies this row declares. */
type HostAuthPolicy = 'anonymous' | 'required'

/**
 * The host's admitted Peer, passed through to the handler unchanged. Nothing
 * reads it yet; #161 adds the owner check on its `principal`.
 */
type HostPeer = unknown

/** The structural slice of `ctx.webServer` this row registers on. */
interface HostWebRoute {
  readonly kind: 'exact' | 'prefix'
  readonly path: string
  readonly auth: HostAuthPolicy
  readonly handler: (req: IncomingMessage, res: ServerResponse, peer?: HostPeer) => void | Promise<void>
}

interface HostWebServer {
  register(route: HostWebRoute): () => void
}

/** Everything one request handler needs; built once per mounted row. */
interface RouteDependencies {
  readonly control: ControlCore
  readonly nextScanId: () => number
  /** The shared handler both wire faces call; built once per mounted row (#199). */
  readonly handler?: ControlHandler | undefined
  /** Ticket 83's read face; built here because it needs this row's context. */
  readonly preview?: PromptPreview | undefined
}

/**
 * Mount the control routes on this context. The loader row injects `webServer`
 * and `agentControl`; a minimal context without either stays a silent no-op
 * (with one diagnostic) instead of failing activation.
 */
export function applyUiHost(ctx: Context): void {
  const control = ctx.get(AGENT_CONTROL_SERVICE) as ControlCore | undefined
  const webServer = ctx.get('webServer') as HostWebServer | undefined
  if (control === undefined || webServer === undefined) {
    const missing = control === undefined ? AGENT_CONTROL_SERVICE : 'webServer'
    ctx.logger.warn(`agent-atelier ui-host: ${missing} is not available; control routes are not mounted`)
    return
  }
  const auth: HostAuthPolicy = ctx.get('connection') === undefined ? 'anonymous' : 'required'
  let scanId = 0
  const nextScanId = (): number => {
    scanId += 1
    return scanId
  }
  const preview = createPromptPreview(ctx)
  const handler = createControlHandler({ core: control, preview, nextScanId })
  installHostEndpoint(ctx, handler)
  const dependencies: RouteDependencies = {
    control,
    nextScanId,
    handler,
    preview,
  }
  const prefixRoutes = new Set<string>(CONTROL_PREFIX_ROUTE_PATHS)
  for (const path of CONTROL_ROUTE_PATHS) {
    ctx.effect(() =>
      webServer.register({
        kind: prefixRoutes.has(path) ? 'prefix' : 'exact',
        path,
        auth,
        handler: (req, res, peer) => handleControlRequest(req, res, dependencies, peer),
      }),
    )
  }
}

/** Transport adapter: bounded body → dispatcher → JSON response; admission is the host's. */
export async function handleControlRequest(
  req: IncomingMessage,
  res: ServerResponse,
  dependencies: RouteDependencies,
  _peer?: HostPeer,
): Promise<void> {
  const controller = new AbortController()
  const abort = (): void => {
    if (!res.writableEnded) controller.abort()
  }
  res.on('close', abort)
  try {
    const method = (req.method ?? 'GET').toUpperCase()
    const body = method === 'GET' || method === 'HEAD'
      ? { ok: true as const, text: null }
      : await readBody(req, MAX_BODY_BYTES, controller.signal)
    if (!body.ok) {
      sendJson(res, body.status, { error: { code: body.code, message: body.message } })
      return
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    const result = await dispatchControlRequest({
      control: dependencies.control,
      handler: dependencies.handler,
      method,
      pathname: url.pathname,
      search: url.searchParams,
      headers: req.headers,
      bodyText: body.text,
      signal: controller.signal,
      scanId: dependencies.nextScanId(),
      ...(dependencies.preview === undefined ? {} : { preview: dependencies.preview }),
    })
    sendResult(res, result)
  } catch (error) {
    if (isAbortError(error)) {
      if (!res.writableEnded) sendJson(res, 499, { error: { code: 'aborted', message: 'request cancelled' } })
    } else if (!res.headersSent) {
      sendJson(res, 500, { error: { code: 'internal', message: errorMessage(error) } })
    } else {
      res.destroy()
    }
  } finally {
    res.off('close', abort)
  }
}

type BodyRead = { readonly ok: true; readonly text: string | null } | {
  readonly ok: false
  readonly status: number
  readonly code: string
  readonly message: string
}

/** Drain a bounded UTF-8 body; an oversized body is refused before buffering. */
async function readBody(req: IncomingMessage, limit: number, signal: AbortSignal): Promise<BodyRead> {
  const declared = req.headers['content-length']
  if (declared !== undefined) {
    const size = Number(declared)
    if (Number.isFinite(size) && size > limit) return tooLarge(limit)
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    if (signal.aborted) return { ok: false, status: 499, code: 'aborted', message: 'request cancelled' }
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buffer.length
    if (size > limit) {
      req.destroy()
      return tooLarge(limit)
    }
    chunks.push(buffer)
  }
  return { ok: true, text: Buffer.concat(chunks).toString('utf8') }
}

function tooLarge(limit: number): BodyRead {
  return { ok: false, status: 413, code: 'payload-too-large', message: `request body exceeds ${limit} bytes` }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** Write one dispatcher answer; a 304 or absent body ends without a body, text answers stay raw. */
function sendResult(res: ServerResponse, result: {
  readonly status: number
  readonly body?: unknown
  readonly text?: string | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
}): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.statusCode = result.status
  if (result.headers !== undefined) {
    for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value)
  }
  if (result.status === 304 || (result.body === undefined && result.text === undefined)) {
    res.end()
    return
  }
  if (result.text !== undefined) {
    if (result.headers === undefined || !Object.keys(result.headers).some((name) => name.toLowerCase() === 'content-type')) {
      res.setHeader('content-type', 'text/plain; charset=utf-8')
    }
    res.end(result.text)
    return
  }
  res.setHeader('content-type', 'application/json; charset=utf-8')
  if (result.headers === undefined || !Object.keys(result.headers).some((name) => name.toLowerCase() === 'cache-control')) {
    res.setHeader('cache-control', 'no-store')
  }
  res.end(JSON.stringify(result.body))
}

/** Exposed for the host-row test; the loader only needs {@link applyUiHost}. */
export type { HostWebServer }
