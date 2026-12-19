/**
 * The host side of ticket 12: one plugin row owns the exact routes on
 * `ctx.webServer`, applies the host connection's origin/host fence, bounds and
 * parses the request body, and hands the rest to the pure wire dispatcher.
 *
 * `ctx.webServer` deliberately has no authentication, body limit or abort
 * signal of its own (`packages/host/webserver/README.md`), so this module adds
 * the fences the write path needs: `connection.admit()` when the host exposes
 * it, a request-size cap, and response-close → AbortController.
 */
import { Buffer } from 'node:buffer'

import { AGENT_CONTROL_SERVICE } from '../../contract/index.ts'
import { errorMessage, isAbortError } from '../../control/index.ts'
import { createPromptPreview } from './prompt-preview.ts'
import { CONTROL_ROUTE_PATHS, MAX_BODY_BYTES, dispatchControlRequest } from './wire.ts'

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { ControlCore } from '../../control/index.ts'
import type { PromptPreview } from './prompt-preview.ts'

/** The structural slice of `ctx.webServer` this row registers on. */
interface HostWebRoute {
  readonly kind: 'exact'
  readonly path: string
  readonly handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

interface HostWebServer {
  register(route: HostWebRoute): () => void
}

/**
 * The outcome of admitting one request: the Peer it speaks for, or the status
 * refusing it. 0.3.0 replaced `requestRejection()` (which returned
 * `401 | 403 | undefined`) with this union, adding `503` for "verification
 * failed without success".
 */
type PeerAdmission =
  | { readonly peer: unknown }
  | { readonly rejection: 401 | 403 | 503 }

/** The structural slice of `ctx.connection` used for the origin/host fence. */
interface HostConnection {
  /**
   * Apply the carrier source policy and accept the first successful credential
   * verifier. `403` = untrusted Host/Origin, `401` = no credential, `503` =
   * verification failed without success (the deployment is misconfigured).
   */
  admit(request: {
    readonly headers: IncomingMessage['headers']
    readonly method?: string | undefined
    readonly url?: string | undefined
  }): PeerAdmission
}

/** Everything one request handler needs; built once per mounted row. */
interface RouteDependencies {
  readonly control: ControlCore
  readonly connection: HostConnection | undefined
  readonly nextScanId: () => number
  /** Ticket 83's read face; built here because it needs this row's context. */
  readonly preview: PromptPreview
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
  const connection = optionalConnection(ctx)
  let scanId = 0
  const dependencies: RouteDependencies = {
    control,
    connection,
    nextScanId: () => {
      scanId += 1
      return scanId
    },
    preview: createPromptPreview(ctx),
  }
  for (const path of CONTROL_ROUTE_PATHS) {
    ctx.effect(() =>
      webServer.register({
        kind: 'exact',
        path,
        handler: (req, res) => handleControlRequest(req, res, dependencies),
      }),
    )
  }
}

/** Transport adapter: fences → bounded body → dispatcher → JSON response. */
export async function handleControlRequest(
  req: IncomingMessage,
  res: ServerResponse,
  dependencies: RouteDependencies,
): Promise<void> {
  // The fence is only as good as this branch. `admit()` answers with a union,
  // so a truthiness test (`if (admission) refuse`) would refuse every request
  // while ignoring it would admit every request. The rule is FAIL-CLOSED: a
  // mounted connection service must return a Peer, and any other shape — a
  // rejection, or something malformed — refuses. Only the total absence of the
  // service leaves the route unfenced, because then there is nothing to ask.
  // A mounted service whose `admit` is missing never reaches this branch as
  // "absent": `optionalConnection` hands back a fence that refuses everything
  // (#132 §3.2 item 3), so the unfenced path stays reserved for "no service".
  if (dependencies.connection !== undefined) {
    let admission: PeerAdmission
    try {
      admission = dependencies.connection.admit({
        headers: req.headers,
        ...req.method === undefined ? {} : { method: req.method },
        ...req.url === undefined ? {} : { url: req.url },
      })
    }catch (error) {
      // A throw while admit() runs belongs to whichever plugin hook raised it
      // (authentication providers / trust checks). Do not misreport it as a
      // trust refusal; never dispatch either, so the route stays fail-closed.
      if (!res.headersSent) {
        sendJson(res, 500, { error: { code: 'internal', message: errorMessage(error) } })
      }
      return
    }
      // A fence that cannot answer — a renamed `admit` (`TypeError`), or any
      // other throw inside the deployment's access control — must not fall
      // through to the dispatcher. Refusing is the only fail-closed reading of
      // "the fence is broken" (#132 §3.2 item 3).
    if (!('peer' in admission)) {
      const status = 'rejection' in admission ? admission.rejection : 403
      sendJson(res, status, { error: rejectionBody(status) })
      return
    }
  }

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
      method,
      pathname: url.pathname,
      search: url.searchParams,
      headers: req.headers,
      bodyText: body.text,
      signal: controller.signal,
      scanId: dependencies.nextScanId(),
      preview: dependencies.preview,
    })
    sendJson(res, result.status, result.body)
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

/**
 * The host connection fence, or `undefined` when this deployment has none.
 *
 * Two absences are NOT the same thing (#132 §3.2 item 3):
 *
 * - **No `connection` service at all** → `undefined`: the route stays unfenced,
 *   because there is nothing to ask. This is the documented "no access control
 *   in front of the panel" deployment, unchanged.
 * - **A mounted service without a callable `admit`** → a fence that refuses
 *   every request with 403. A rename (0.3.0 replaced `requestRejection()` with
 *   `admit()`) leaves exactly this shape behind, and reading it as "no fence"
 *   would open every control route — including the write routes — with no
 *   diagnostic. Mounting is NOT failed on purpose: the panel is the operator's
 *   only recovery entry point, and taking it away on a shape drift would leave
 *   no way back. The breakage is instead made loud on every single request.
 */
function optionalConnection(ctx: Context): HostConnection | undefined {
  const candidate: unknown = ctx.get('connection')
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const connection = candidate as Partial<HostConnection>
  if (typeof connection.admit === 'function') return connection as HostConnection
  ctx.logger.warn(
    'agent-atelier ui-host: the connection service is mounted without a callable admit(); '
    + 'every control route now refuses with 403 until the host shape is fixed',
  )
  return { admit: () => ({ rejection: 403 }) }
}

/**
 * Wire body for one refusal status.
 *
 * `503` means credential verification failed without success — a deployment
 * misconfiguration, not a caller error. It keeps the generic `forbidden` body
 * on purpose: the caller is still not admitted, and the response must not
 * describe the deployment's internal state.
 */
function rejectionBody(status: 401 | 403 | 503): { readonly code: string; readonly message: string } {
  return status === 401
    ? { code: 'unauthorized', message: 'request is not authenticated' }
    : { code: 'forbidden', message: 'request origin is not trusted' }
}

/** Exposed for the host-row test; the loader only needs {@link applyUiHost}. */
export type { HostWebServer }
