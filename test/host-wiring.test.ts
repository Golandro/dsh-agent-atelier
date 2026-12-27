import { join } from 'node:path'

import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

import { AGENT_CONTROL_SERVICE } from '../src/contract/index.ts'
import { createAssemblyService } from '../src/assembly/index.ts'
import { createInMemoryControlCore } from './support/memory.ts'
import { FRONTMATTER_FIELDS, FRONTMATTER_FIELD_KEYS } from '../src/yaml/index.ts'
import {
  CLIENT_MARKER_HEADER,
  CONTROL_ROUTE_PATHS,
  MAX_BODY_BYTES,
  MAX_EDITS,
  applyUiHost,
  optionalSelectionPolicy,
  dispatchControlRequest,
  handleControlRequest,
} from '../src/dsh/host/index.ts'
import { MAX_AGENT_NAME_LENGTH, MAX_FIELD_ITEMS, MAX_FIELD_VALUE_LENGTH } from '../src/dsh/host/wire.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ModelSelectionPolicy } from '../src/contract/index.ts'
import type { ControlCore } from '../src/control/index.ts'
import type { InMemoryControlCore } from './support/memory.ts'
import type { ControlDispatchInput, ControlDispatchResult } from '../src/dsh/host/index.ts'

const fixture = createControlFixture({ projectRoot: '/wire-proj', dshHome: '/wire-home' })
const {
  projectRoot: PROJECT,
  dshHome: HOME,
  agentsDir: AGENTS,
  docPath: DOC,
  registryPath: REGISTRY,
  docText: DOC_TEXT,
  registryText: REGISTRY_TEXT,
  createCore,
} = fixture

const JSON_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json',
  [CLIENT_MARKER_HEADER]: '1',
}

const CHAIN_REGISTRY = [
  'models:',
  '  good: { provider: deepseek, model: deepseek-chat }',
  '  later: { provider: deepseek, model: deepseek-reasoner }',
  '  off: { provider: vendor, model: retired, available: false }',
  '  forbidden: { provider: vendor, model: secret }',
  'aliases:',
  '  dangling: [nowhere]',
  '  good: [good]',
  '  later: [later]',
  '  off: [off]',
  '  forbidden: [forbidden]',
].join('\n')

const CHAIN_REGISTRY_FILE = `${AGENTS}/registry.yaml`

/** One fixture exercising every skip reason the session path can produce. */
function chainCore(selectionPolicy?: ModelSelectionPolicy): InMemoryControlCore {
  return createInMemoryControlCore({
    projectRoot: PROJECT,
    dshHome: HOME,
    files: {
      [`${PROJECT}/.git`]: '',
      [CHAIN_REGISTRY_FILE]: CHAIN_REGISTRY,
      [`${AGENTS}/mixed/mixed.agent.md`]: '---\nname: mixed\nmodelOrder: [ghost, dangling, off]\n---\nmixed\n',
      [`${AGENTS}/forbidden/forbidden.agent.md`]: '---\nname: forbidden\nmodelOrder: [forbidden]\n---\nforbidden\n',
      [`${AGENTS}/winner/winner.agent.md`]: '---\nname: winner\nmodelOrder: [good, later]\n---\nwinner\n',
    },
    ...selectionPolicy === undefined ? {} : { selectionPolicy },
  })
}

interface CallOptions {
  readonly method?: string | undefined
  readonly body?: unknown
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly search?: URLSearchParams | undefined
  readonly signal?: AbortSignal | undefined
  readonly scanId?: number | undefined
}

/** Dispatch one request with the standard headers unless a test overrides them. */
async function call(core: ControlCore, pathname: string, options: CallOptions = {}): Promise<ControlDispatchResult> {
  const readPath = pathname === '/agent-atelier/state'
    || pathname === '/agent-atelier/registry-view'
    || pathname === '/agent-atelier/prompt-lineage'
    || pathname === '/agent-atelier/aliases'
    || pathname === '/agent-atelier/findings'
    || pathname === '/agent-atelier/assemblies'
    || pathname === '/agent-atelier/registry-layers'
    || pathname === '/agent-atelier/agents'
    || pathname.startsWith('/agent-atelier/agents/')
    || pathname === '/agent-atelier/models'
    || pathname.startsWith('/agent-atelier/models/')
  const method = options.method ?? (readPath ? 'GET' : 'POST')
  const input: ControlDispatchInput = {
    control: core,
    method,
    pathname,
    search: options.search ?? new URLSearchParams(),
    headers: options.headers ?? JSON_HEADERS,
    bodyText: options.body === undefined ? null : JSON.stringify(options.body),
    signal: options.signal,
    scanId: options.scanId ?? 1,
  }
  return await dispatchControlRequest(input)
}

/** The wire error code of a dispatched result; the error body shape is frozen. */
function errorCode(result: ControlDispatchResult): string | undefined {
  return (result.body as { error?: { code?: string } }).error?.code
}

const DESCRIPTION_EDIT = {
  kind: 'setFrontmatterField',
  agentName: 'alpha',
  field: 'description',
  value: 'second',
} as const

/**
 * The list-valued field the field-value table exercises, derived from the shared
 * table so a later field-shape change cannot silently turn those rows into
 * unknown-field rejections that would pass for the wrong reason.
 */
const LIST_FIELD = (() => {
  const field = FRONTMATTER_FIELDS.find((candidate) => candidate.kind === 'array')
  if (field === undefined) throw new Error('the frontmatter table has no list-valued field to exercise')
  return field.key
})()

describe('wire dispatcher', () => {
  it('GET /state returns only {cwd, scope} with its content ETag', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/state', {
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      scanId: 7,
    })

    expect(result.status).toBe(200)
    const body = result.body as { cwd: string; scope: { cwd: string; projectRoot: string } }
    expect(body.cwd).toBe(PROJECT)
    expect(Object.keys(body).sort()).toEqual(['cwd', 'scope'])
    expect(body.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
    expect(result.headers?.etag).toMatch(/^"b3s:[A-Za-z0-9_-]{43}"$/u)

    const layers = await call(core, '/agent-atelier/registry-layers', {
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
    })
    expect(layers.status).toBe(200)
    expect(layers.headers).toBeUndefined()
    const layersBody = layers.body as {
      registryLayers: { source: string; path: string; models: { modelName: string }[] }[]
    }
    expect(layersBody.registryLayers.map((layer) => [layer.source, layer.path, layer.models.map((model) => model.modelName)])).toEqual([
      ['project-dsh', REGISTRY, ['gpt5']],
      ['user-dsh', join(HOME, 'agents', 'registry.yaml'), []],
    ])
  })

  it('GET /assemblies carries the per-agent assembly projection without an HTTP ETag', async () => {
    const core = createInMemoryControlCore({
      projectRoot: PROJECT,
      dshHome: HOME,
      files: {
        [`${PROJECT}/.git`]: '',
        [DOC]: '---\nname: Alpha\nmodelOrder: [smart]\n---\nAlpha body\n',
        [REGISTRY]: 'models:\n  gpt5:\n    provider: openai\n    model: gpt-5\naliases:\n  smart: [gpt5]\n',
      },
      assembly: createAssemblyService(),
    })
    const result = await call(core, '/agent-atelier/assemblies', {
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
    })

    expect(result.status).toBe(200)
    expect(result.headers).toBeUndefined()
    const body = result.body as { assemblies: Record<string, { sections: { name: string }[] }> }
    // No sysPrompt on gpt5, so the plan has the persona row but no model row.
    expect(body.assemblies.alpha?.sections.map((section) => section.name)).toEqual([
      'channel:tools',
      'deployment:persona-prefix',
      'atelier:skills',
      'channel:digest',
      'channel:first-message',
      'channel:pre-step',
    ])
  })

  it('POST /compose returns the domain document and 404s an unknown agent', async () => {
    const core = createCore()
    const ok = await call(core, '/agent-atelier/compose', { body: { agentName: 'alpha', cwd: PROJECT } })
    expect(ok.status).toBe(200)
    const body = ok.body as { cwd: string; document: { agentName: string; frontmatterText: string } }
    expect(body.cwd).toBe(PROJECT)
    expect(body.document.agentName).toBe('alpha')
    expect(body.document.frontmatterText).toContain('description: first')

    const missing = await call(core, '/agent-atelier/compose', { body: { agentName: 'ghost', cwd: PROJECT } })
    expect(missing.status).toBe(404)
    expect(errorCode(missing)).toBe('not-found')
  })

  it('POST /chain returns the report and keeps exhaustion at 200', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/chain', { body: { agentName: 'alpha', cwd: PROJECT } })

    expect(result.status).toBe(200)
    const body = result.body as { cwd: string; exhausted: boolean; report: { selectedBy: string; candidates: unknown[] } }
    expect(body.cwd).toBe(PROJECT)
    expect(body.exhausted).toBe(true)
    expect(body.report.selectedBy).toBe('none')
    // The route adds no interpretation: it is the core's report as-is.
    expect(body.report).toEqual((await core.chainReport('alpha', { cwd: PROJECT })).report)
  })

  it('POST /chain 404s an unknown agent and 400s a malformed request', async () => {
    const core = createCore()
    const missing = await call(core, '/agent-atelier/chain', { body: { agentName: 'ghost', cwd: PROJECT } })
    expect(missing.status).toBe(404)
    expect(errorCode(missing)).toBe('not-found')

    const nameless = await call(core, '/agent-atelier/chain', { body: { cwd: PROJECT } })
    expect(nameless.status).toBe(400)
    expect(errorCode(nameless)).toBe('invalid-request')

    const wrongMethod = await call(core, '/agent-atelier/chain', { method: 'GET', headers: {} })
    expect(wrongMethod.status).toBe(405)
  })

  it('POST /chain forwards every skip reason the session path can produce', async () => {
    const refused = chainCore({ routes: [] })
    const allowed = chainCore()

    const mixed = await call(refused, '/agent-atelier/chain', { body: { agentName: 'mixed', cwd: PROJECT } })
    const forbidden = await call(refused, '/agent-atelier/chain', { body: { agentName: 'forbidden', cwd: PROJECT } })
    const winner = await call(allowed, '/agent-atelier/chain', { body: { agentName: 'winner', cwd: PROJECT } })

    type ChainBody = { exhausted: boolean; report: { aliasChain: { skipped?: string }[]; candidates: { skipped?: string }[] } }
    const mixedBody = mixed.body as ChainBody
    expect(mixedBody.exhausted).toBe(true)
    expect(mixedBody.report.aliasChain[0]).toMatchObject({ alias: 'ghost', skipped: 'unknown-alias' })
    expect(mixedBody.report.candidates.map((candidate) => candidate.skipped)).toEqual(['unknown-model', 'unavailable'])
    expect((forbidden.body as ChainBody).report.candidates.map((candidate) => candidate.skipped)).toEqual(['not-allowed'])
    const winnerBody = winner.body as ChainBody
    expect(winnerBody.exhausted).toBe(false)
    expect(winnerBody.report.candidates.map((candidate) => candidate.skipped)).toEqual([undefined, 'not-reached'])
    // `unsupported-effort` stays engine-only here: neither the session path nor
    // the read face injects a supportedEfforts table, and the route invents nothing.
  })

  it('POST /plan previews writes without touching the disk', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/plan', { body: { edits: [DESCRIPTION_EDIT], cwd: PROJECT } })

    expect(result.status).toBe(200)
    const plan = (result.body as { plan: { entries: { file: string; content: string }[]; rejections: unknown[] } }).plan
    expect(plan.rejections).toEqual([])
    expect(plan.entries).toHaveLength(1)
    expect(plan.entries[0]?.file).toBe(DOC)
    expect(plan.entries[0]?.content).toContain('description: second')
    expect(core.files.get(DOC)).toBe(DOC_TEXT)
  })

  it('POST /commit writes the file and returns the per-file report', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/commit', { body: { edits: [DESCRIPTION_EDIT], cwd: PROJECT } })

    expect(result.status).toBe(200)
    const report = (result.body as { report: { results: unknown[] } }).report
    expect(report.results).toEqual([{ ok: true, file: DOC }])
    expect(core.files.get(DOC)).toContain('description: second')
  })

  it('POST /commit refuses a plan with rejected edits as 400 and writes nothing', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/commit', {
      body: { edits: [{ ...DESCRIPTION_EDIT, agentName: 'ghost' }], cwd: PROJECT },
    })

    expect(result.status).toBe(400)
    const body = result.body as { error: { code: string }; rejections: { code: string }[] }
    expect(body.error.code).toBe('edit-rejected')
    expect(body.rejections[0]?.code).toBe('unknown-agent')
    expect(core.files.get(DOC)).toBe(DOC_TEXT)
  })

  it('refuses an unknown frontmatter field and keeps the table order in the message', async () => {
    const core = createCore()
    const rejected = await call(core, '/agent-atelier/plan', {
      body: { edits: [{ ...DESCRIPTION_EDIT, field: 'nickname' }], cwd: PROJECT },
    })

    expect(rejected.status).toBe(400)
    expect((rejected.body as { error: { code: string; message: string } }).error).toEqual({
      code: 'invalid-request',
      message: `edits[0]: field must be one of ${FRONTMATTER_FIELD_KEYS.join(', ')}`,
    })
    expect(core.files.get(DOC)).toBe(DOC_TEXT)
  })

  it('accepts every legal field from the shared table without changing its order', async () => {
    const core = createCore()
    for (const { key, kind } of FRONTMATTER_FIELDS) {
      const value = kind === 'scalar' ? (key === 'spawn' ? 'spawn' : `${key}-value`) : [`${key}-item`]
      const result = await call(core, '/agent-atelier/plan', {
        body: { edits: [{ ...DESCRIPTION_EDIT, field: key, value }], cwd: PROJECT },
      })
      expect(result.status, key).toBe(200)
      expect((result.body as { plan: { rejections: unknown[] } }).plan.rejections, key).toEqual([])
    }
    expect(FRONTMATTER_FIELD_KEYS).toEqual(FRONTMATTER_FIELDS.map((field) => field.key))
  })

  it('POST /commit maps a write conflict to 409', async () => {
    const base = createCore()
    const conflicting: ControlCore = {
      ...base,
      async commit() {
        return { results: [{ ok: false, file: DOC, code: 'conflict', message: 'file changed on disk' }], digests: [] }
      },
    }
    const result = await call(conflicting, '/agent-atelier/commit', { body: { edits: [DESCRIPTION_EDIT], cwd: PROJECT } })

    expect(result.status).toBe(409)
    expect(errorCode(result)).toBe('conflict')
  })

  it('POST /commit maps a read-only refusal to 409 with the read-only code', async () => {
    const base = createCore()
    const readOnly: ControlCore = {
      ...base,
      async commit() {
        return { results: [{ ok: false, file: DOC, code: 'read-only', message: 'file is read-only' }], digests: [] }
      },
    }
    const result = await call(readOnly, '/agent-atelier/commit', { body: { edits: [DESCRIPTION_EDIT], cwd: PROJECT } })

    expect(result.status).toBe(409)
    expect(errorCode(result)).toBe('read-only')
  })


  const MIXED_COMMIT_CASES: readonly {
    readonly label: string
    readonly results: readonly { readonly ok: false; readonly file: string; readonly code: string; readonly message: string }[]
    readonly status: number
    readonly code: string
    readonly message: string
  }[] = [
    {
      label: '409 conflict wins over every other severity',
      results: [
        { ok: false, file: DOC, code: 'invalid-content', message: 'bad content' },
        { ok: false, file: DOC, code: 'not-found', message: 'file gone' },
        { ok: false, file: DOC, code: 'read-only', message: 'read only' },
        { ok: false, file: DOC, code: 'conflict', message: 'changed on disk' },
      ],
      status: 409,
      code: 'conflict',
      message: 'changed on disk',
    },
    {
      label: '409 read-only wins over not-found and internal',
      results: [
        { ok: false, file: DOC, code: 'io-error', message: 'disk broke' },
        { ok: false, file: DOC, code: 'not-found', message: 'file gone' },
        { ok: false, file: DOC, code: 'read-only', message: 'read only' },
      ],
      status: 409,
      code: 'read-only',
      message: 'read only',
    },
    {
      label: '404 not-found wins over internal and takes its own message',
      results: [
        { ok: false, file: DOC, code: 'io-error', message: 'disk broke' },
        { ok: false, file: DOC, code: 'not-found', message: 'file gone' },
      ],
      status: 404,
      code: 'not-found',
      message: 'file gone',
    },
    {
      label: '500 internal takes the first failure row in report order',
      results: [
        { ok: false, file: DOC, code: 'invalid-content', message: 'bad content' },
        { ok: false, file: DOC, code: 'io-error', message: 'disk broke' },
      ],
      status: 500,
      code: 'internal',
      message: 'bad content',
    },
  ]

  it.each(MIXED_COMMIT_CASES)('POST /commit folds mixed failures: $label', async ({ results, status, code, message }) => {
    const base = createCore()
    const mixed: ControlCore = {
      ...base,
      async commit() {
        return { results: results as never, digests: [] }
      },
    }
    const result = await call(mixed, '/agent-atelier/commit', { body: { edits: [DESCRIPTION_EDIT], cwd: PROJECT } })

    expect(result.status).toBe(status)
    const body = result.body as { error: { code: string; message: string }; report: { results: unknown[] } }
    expect(body.error).toEqual({ code, message })
    expect(body.report.results).toHaveLength(results.length)
  })

  it('POST /plan keeps the legacy projection: no base, no file on rejections, no editIndices', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/plan', {
      body: { edits: [{ ...DESCRIPTION_EDIT, agentName: 'ghost' }], cwd: PROJECT },
    })

    expect(result.status).toBe(200)
    const plan = (result.body as { plan: Record<string, unknown> & { rejections: Record<string, unknown>[] } }).plan
    expect(Object.keys(plan).sort()).toEqual(['entries', 'rejections'])
    expect('base' in plan).toBe(false)
    expect(plan.rejections[0]?.code).toBe('unknown-agent')
    expect('file' in (plan.rejections[0] ?? {})).toBe(false)
  })

  it('POST /registry never exposes 400 edit-rejected for a plan rejection row', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/registry', {
      body: { edit: { kind: 'addAlias', alias: 'fast', target: 'ghost', source: 'project-dsh' }, cwd: PROJECT },
    })

    expect(result.status).toBe(500)
    const body = result.body as { error: { code: string }; report: { results: Record<string, unknown>[] }; rejections?: unknown }
    expect(body.error.code).toBe('internal')
    expect(body.rejections).toBeUndefined()
    expect(body.report.results[0]).toMatchObject({
      ok: false,
      code: 'invalid-edit',
      messageKey: 'diagnostic.write.invalidEdit.aliasTargetUnknown',
    })
    expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)
  })

  it('POST /registry applies a tuning edit and maps unknown models to 404', async () => {
    const core = createCore()
    const ok = await call(core, '/agent-atelier/registry', {
      body: { edit: { kind: 'setAvailable', modelName: 'gpt5', available: false }, cwd: PROJECT },
    })
    expect(ok.status).toBe(200)
    expect(core.files.get(REGISTRY)).toContain('available: false')

    const missing = await call(core, '/agent-atelier/registry', {
      body: { edit: { kind: 'setAvailable', modelName: 'nope', available: false }, cwd: PROJECT },
    })
    expect(missing.status).toBe(404)
    expect(errorCode(missing)).toBe('not-found')
  })

  it('POST /invalidate answers with a fresh scan token', async () => {
    const core = createCore()
    const result = await call(core, '/agent-atelier/invalidate', { body: {}, scanId: 3 })
    expect(result.status).toBe(200)
    expect(result.body).toEqual({ ok: true, scanId: 3 })
  })

  /** The four body-envelope fences, one request each: status and wire code. */
  const ENVELOPE_CASES: readonly {
    readonly label: string
    readonly dispatch: (core: ControlCore) => Promise<ControlDispatchResult>
    readonly status: number
    readonly code: string
  }[] = [
    {
      label: 'an oversized body',
      dispatch: (core) => dispatchControlRequest({
        control: core,
        method: 'POST',
        pathname: '/agent-atelier/commit',
        search: new URLSearchParams(),
        headers: JSON_HEADERS,
        bodyText: 'x'.repeat(MAX_BODY_BYTES + 1),
        scanId: 1,
      }),
      status: 413,
      code: 'payload-too-large',
    },
    {
      label: 'a mutation without the client marker',
      dispatch: (core) => call(core, '/agent-atelier/commit', {
        body: { edits: [] },
        headers: { 'content-type': 'application/json' },
      }),
      status: 403,
      code: 'forbidden',
    },
    {
      label: 'a body declared as text/plain',
      dispatch: (core) => call(core, '/agent-atelier/commit', {
        body: { edits: [] },
        headers: { 'content-type': 'text/plain', [CLIENT_MARKER_HEADER]: '1' },
      }),
      status: 415,
      code: 'unsupported-media-type',
    },
    {
      label: 'a GET on a POST-only route',
      dispatch: (core) => call(core, '/agent-atelier/compose', { method: 'GET' }),
      status: 405,
      code: 'method-not-allowed',
    },
  ]

  it.each(ENVELOPE_CASES)('fences $label with $status $code', async ({ dispatch, status, code }) => {
    const result = await dispatch(createCore())

    expect(result.status).toBe(status)
    expect(errorCode(result)).toBe(code)
  })

  it('rejects malformed JSON and non-object bodies', async () => {
    const core = createCore()
    const malformed = await dispatchControlRequest({
      control: core,
      method: 'POST',
      pathname: '/agent-atelier/plan',
      search: new URLSearchParams(),
      headers: JSON_HEADERS,
      bodyText: '{',
      scanId: 1,
    })
    expect(malformed.status).toBe(400)
    expect(errorCode(malformed)).toBe('invalid-request')

    const array = await call(core, '/agent-atelier/plan', { body: [] })
    expect(array.status).toBe(400)
  })

  it('reports cancellation instead of running the core', async () => {
    const core = createCore()
    const controller = new AbortController()
    controller.abort()
    const result = await call(core, '/agent-atelier/state', {
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
      signal: controller.signal,
    })
    expect(result.status).toBe(499)
    expect(errorCode(result)).toBe('aborted')
  })
})

/** A core whose read throws, to exercise the dispatcher's 500 mapping. */
function throwingCore(): ControlCore {
  return {
    ...createCore(),
    async readState() {
      throw new Error('snapshot failed')
    },
  }
}

const AGENT_NAME_CASES: readonly (readonly [string, unknown])[] = [
  ['a NUL byte', 'al\u0000pha'],
  ['a slash', 'al/pha'],
  ['a backslash', 'al\\pha'],
  ['the parent directory', '..'],
  ['the current directory', '.'],
  ['an empty name', ''],
  ['an over-long name', 'a'.repeat(MAX_AGENT_NAME_LENGTH + 1)],
  ['a non-string name', 7],
]

const CWD_CASES: readonly (readonly [string, unknown])[] = [
  ['a number', 7],
  ['an array', []],
  ['an object', {}],
]

const EDIT_CASES: readonly (readonly [string, unknown])[] = [
  ['a non-array payload', {}],
  ['more entries than the cap allows', Array.from({ length: MAX_EDITS + 1 }, () => DESCRIPTION_EDIT)],
]

const FIELD_VALUE_CASES: readonly (readonly [string, string, unknown])[] = [
  ['a scalar over the value cap', 'description', 'x'.repeat(MAX_FIELD_VALUE_LENGTH + 1)],
  ['a list over the item cap', LIST_FIELD, Array.from({ length: MAX_FIELD_ITEMS + 1 }, (_, index) => `model-${index}`)],
  ['a list item over the value cap', LIST_FIELD, ['x'.repeat(MAX_FIELD_VALUE_LENGTH + 1)]],
  ['a list with a non-string item', LIST_FIELD, ['good', 7]],
]

const REGISTRY_CASES: readonly (readonly [string, unknown])[] = [
  ['a space in modelName', { kind: 'setAvailable', modelName: 'gpt 5', available: false }],
  ['a slash in modelName', { kind: 'setAvailable', modelName: 'gpt/5', available: false }],
  ['an unknown edit kind', { kind: 'renameModel', modelName: 'gpt5' }],
]

const DISPATCH_ERROR_CASES: readonly (readonly [string, number, string, () => Promise<ControlDispatchResult>])[] = [
  ['an unknown route', 404, 'not-found', () => call(createCore(), '/agent-atelier/nope', { body: {} })],
  [
    'a throwing core',
    500,
    'internal',
    () => call(throwingCore(), '/agent-atelier/state', {
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
    }),
  ],
]

describe('wire validation surface', () => {
  it.each(AGENT_NAME_CASES)('rejects an agentName with %s as 400 invalid-request', async (_label, agentName) => {
    const result = await call(createCore(), '/agent-atelier/compose', { body: { agentName, cwd: PROJECT } })

    expect(result.status).toBe(400)
    expect(errorCode(result)).toBe('invalid-request')
  })

  it.each(CWD_CASES)('POST /plan rejects a cwd that is %s as 400 invalid-request', async (_label, cwd) => {
    const result = await call(createCore(), '/agent-atelier/plan', { body: { edits: [DESCRIPTION_EDIT], cwd } })

    expect(result.status).toBe(400)
    expect(errorCode(result)).toBe('invalid-request')
  })

  it.each(EDIT_CASES)('POST /plan rejects edits that are %s as 400 invalid-request', async (_label, edits) => {
    const result = await call(createCore(), '/agent-atelier/plan', { body: { edits, cwd: PROJECT } })

    expect(result.status).toBe(400)
    expect(errorCode(result)).toBe('invalid-request')
  })

  it.each(FIELD_VALUE_CASES)(
    'POST /plan rejects a setFrontmatterField edit with %s as 400 invalid-request',
    async (_label, field, value) => {
      const result = await call(createCore(), '/agent-atelier/plan', {
        body: { edits: [{ kind: 'setFrontmatterField', agentName: 'alpha', field, value }], cwd: PROJECT },
      })

      expect(result.status).toBe(400)
      expect(errorCode(result)).toBe('invalid-request')
    },
  )

  it.each(REGISTRY_CASES)('POST /registry rejects an edit with %s as 400 invalid-request', async (_label, edit) => {
    const result = await call(createCore(), '/agent-atelier/registry', { body: { edit, cwd: PROJECT } })

    expect(result.status).toBe(400)
    expect(errorCode(result)).toBe('invalid-request')
  })

  it.each(DISPATCH_ERROR_CASES)('maps %s to %i %s', async (_label, status, code, dispatch) => {
    const result = await dispatch()

    expect(result.status).toBe(status)
    expect(errorCode(result)).toBe(code)
  })
})

interface HostRoute {
  readonly kind: string
  readonly path: string
  readonly auth?: 'anonymous' | 'required' | 'deny'
  readonly handler: (
    req: IncomingMessage,
    res: ServerResponse,
    peer?: unknown,
  ) => void | Promise<void>
}

/** The decision a mounted connection listener would return from `webserver/authorize`. */
type HostAdmission =
  | { readonly kind: 'allow'; readonly peer?: unknown }
  | { readonly kind: 'deny'; readonly status: 401 | 403 | 503 }

/** A context with the control core and a recording web server, for the row tests. */
function uiHostContext(options: { readonly connection?: unknown } = {}): {
  ctx: Context
  routes: Map<string, HostRoute>
  control: ControlCore
} {
  const ctx = new Context()
  const routes = new Map<string, HostRoute>()
  const control = createCore()
  ctx.provide(AGENT_CONTROL_SERVICE, control)
  if (options.connection !== undefined) ctx.provide('connection', options.connection)
  ctx.provide('webServer', {
    register(route: HostRoute) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  })
  return { ctx, routes, control }
}

function routeFor(routes: Map<string, HostRoute>, path = '/agent-atelier/state'): HostRoute {
  const route = routes.get(path)
  if (route === undefined) throw new Error(`route is not registered: ${path}`)
  return route
}

/** Mount ui-host with an old-shaped connection and spy on the dispatcher and the row's logger. */
function mountOldShapedConnection() {
  const { ctx, routes, control } = uiHostContext({ connection: { requestRejection: () => undefined } })
  const snapshot = vi.spyOn(control, 'readState')
  const warn = vi.spyOn(ctx.logger, 'warn')
  applyUiHost(ctx)
  return { route: routeFor(routes), snapshot, warn }
}

/**
 * Minimal host admission model from the pinned WebServer contract: `deny`
 * answers 403 without an authorization event; otherwise the first listener
 * decision wins; without one, `anonymous` allows and `required` answers 503.
 * A `required` allow without a Peer is 503 too. Only an admitted request
 * reaches the route handler, with the Peer as its third argument.
 */
async function requestThroughHost(
  route: HostRoute,
  req: IncomingMessage,
  res: ServerResponse,
  decision?: HostAdmission,
): Promise<void> {
  const policy = route.auth ?? 'required'
  if (policy === 'deny') {
    res.statusCode = 403
    res.end()
    return
  }
  const admission: HostAdmission = decision
    ?? (policy === 'anonymous' ? { kind: 'allow' } : { kind: 'deny', status: 503 })
  if (admission.kind === 'deny') {
    res.statusCode = admission.status
    res.end()
    return
  }
  if (policy === 'required' && admission.peer === undefined) {
    res.statusCode = 503
    res.end()
    return
  }
  await route.handler(req, res, admission.peer)
}

const STATE_REQUEST = { method: 'GET', url: '/agent-atelier/state', headers: {} } as unknown as IncomingMessage

describe('host row wiring', () => {
  it('registers exact and prefix routes with required host admission when connection is mounted', () => {
    const { ctx, routes } = uiHostContext({ connection: { admit: () => ({ peer: { id: 'trusted' } }) } })

    applyUiHost(ctx)

    expect([...routes.keys()].sort()).toEqual([...CONTROL_ROUTE_PATHS].sort())
    for (const [path, route] of routes) {
      expect(route.kind, path).toBe(path === '/agent-atelier/agents' || path === '/agent-atelier/models' || path === '/agent-atelier/aliases' ? 'prefix' : 'exact')
    }
    expect([...routes.values()].every((route) => route.auth === 'required')).toBe(true)
  })

  it('declares anonymous host admission when no connection service is mounted', async () => {
    const { ctx, routes } = uiHostContext()
    applyUiHost(ctx)

    expect([...routes.values()].every((route) => route.auth === 'anonymous')).toBe(true)

    const res = fakeResponse()
    await requestThroughHost(routeFor(routes), STATE_REQUEST, res.response)

    expect(res.status()).toBe(200)
  })

  it('unmounts every route when the owning plugin row is disposed', async () => {
    // The name promises unmounting, so the disposer actually runs: the routes
    // registered inside `ctx.effect` must be gone once the row's fork disposes.
    const { ctx, routes } = uiHostContext()
    const fork = await ctx.plugin({ apply: applyUiHost })

    expect(routes.size).toBe(CONTROL_ROUTE_PATHS.length)

    await fork.dispose()

    expect([...routes.keys()]).toEqual([])
  })

  it('turns the host model-selection setting into a policy, read at use time', () => {
    // 0.3.0 replaced `current()` with `allowedRoutes()`, which is ALREADY gated
    // on the setting's `enabled` flag: `undefined` means "the preference is off",
    // so this bundle no longer re-checks `enabled` itself.
    let allowed: { provider: string; model: string }[] | undefined = [{ provider: 'openai', model: 'gpt-5' }]
    const ctx = new Context()
    ctx.provide('subagentModelSelection', { allowedRoutes: () => allowed })
    expect(optionalSelectionPolicy(ctx)).toEqual({ routes: [{ provider: 'openai', model: 'gpt-5' }] })

    // The native default (disabled setting) answers `undefined`; that is "the
    // preference is off", never "refuse everything" (an empty allowlist).
    allowed = undefined
    expect(optionalSelectionPolicy(ctx)).toBeUndefined()

    // An explicitly EMPTY route list is a real answer, not an absence: the host
    // says "allow zero routes". Reading it as `undefined` would admit every
    // route — the opposite of what the setting says (#132 §3.1 item 2).
    allowed = []
    expect(optionalSelectionPolicy(ctx)).toEqual({ routes: [] })

    // THE SILENT-DEGRADATION GUARD: an enabled setting with no routes makes the
    // host throw. That error must PROPAGATE — swallowing it would turn a broken
    // allowlist into "no allowlist", i.e. allow every route.
    const broken = new Context()
    broken.provide('subagentModelSelection', {
      allowedRoutes: () => { throw new Error('enabled subagent model selection requires at least one allowed model') },
    })
    expect(() => optionalSelectionPolicy(broken)).toThrow(/requires at least one allowed model/)

    // No service at all is no policy either — the positive control for the two
    // refusals below: absence is a deployment without the setting, not a
    // degraded one.
    expect(optionalSelectionPolicy(new Context())).toBeUndefined()
  })

  it('refuses a mounted model-selection service it cannot read, instead of allowing every route', () => {
    // THE FAIL-OPEN GUARD (#132 §3.1 item 1). A renamed or half-upgraded host
    // mounts the service without `allowedRoutes`. Answering `undefined` would
    // read as "no allowlist" downstream (`isAllowed` treats an absent policy as
    // "everything allowed"), silently dropping the user's restriction.
    const drifted = new Context()
    drifted.provide('subagentModelSelection', { allowedModels: [{ provider: 'openai', model: 'gpt-5' }] })
    expect(() => optionalSelectionPolicy(drifted)).toThrow(/allowedRoutes/)

    // Same refusal when the member exists but is not callable.
    const notCallable = new Context()
    notCallable.provide('subagentModelSelection', { allowedRoutes: [{ provider: 'openai', model: 'gpt-5' }] })
    expect(() => optionalSelectionPolicy(notCallable)).toThrow(/allowedRoutes/)
  })

  it('refuses a malformed allowlist instead of filtering it down to "no allowlist"', () => {
    // #132 §3.1 item 2, first half: a non-array answer (`null`, an object, a
    // string) is an answer this bundle cannot read. `null` is the interesting
    // one — `Array.isArray(null)` is false but a truthiness test would pass it.
    for (const answer of [null, {}, 'openai/gpt-5', 42] as const) {
      const ctx = new Context()
      ctx.provide('subagentModelSelection', { allowedRoutes: () => answer as never })
      expect(() => optionalSelectionPolicy(ctx)).toThrow(/instead of an array/)
    }

    // Second half: an entry that is not an object, and an object without a
    // provider/model pair. Skipping them would shrink a configured allowlist
    // into one the user never wrote (and, when every entry is malformed, into
    // an empty list — which is NOT "no allowlist" any more, see below).
    const cases: readonly unknown[][] = [
      [[{}]],
      [[null]],
      [[{ provider: 'openai' }]],
      [[{ provider: 'openai', model: '' }]],
      [[{ provider: 7, model: 'gpt-5' }]],
      [[{ provider: 'openai', model: 'gpt-5' }, { model: 'gpt-5' }]],
    ]
    for (const [routes] of cases) {
      const ctx = new Context()
      ctx.provide('subagentModelSelection', { allowedRoutes: () => routes as never })
      expect(() => optionalSelectionPolicy(ctx)).toThrow(/allowedRoutes\(\) contains an entry/)
    }
  })

  it('leaves a mounted old-shaped connection to host admission: no decision answers 503 and skips the dispatcher', async () => {
    // A service with the old face (`requestRejection`, no `admit`, no
    // `webserver/authorize` listener) is still a mounted connection, so the
    // route declares `required`. The host sees no authorization decision and
    // fails closed with 503; ui-host neither warns nor invents its own 403.
    const { route, snapshot, warn } = mountOldShapedConnection()

    expect(route.auth).toBe('required')
    expect(warn).not.toHaveBeenCalled()

    const res = fakeResponse()
    await requestThroughHost(route, STATE_REQUEST, res.response)

    expect(res.status()).toBe(503)
    expect(snapshot).not.toHaveBeenCalled()
  })

  it('does not manufacture its own 403 for an old-shaped connection once the host admits a Peer', async () => {
    const { route, snapshot, warn } = mountOldShapedConnection()
    expect(route.auth).toBe('required')
    expect(warn).not.toHaveBeenCalled()

    const res = fakeResponse()
    await requestThroughHost(route, STATE_REQUEST, res.response, { kind: 'allow', peer: { id: 'trusted' } })

    expect(res.status()).toBe(200)
    expect(snapshot).toHaveBeenCalledTimes(1)
  })

  it('dispatches after host admission without calling connection.admit inside the handler', async () => {
    const admit = vi.fn(() => { throw new Error('the handler must not call connection.admit()') })
    const { ctx, routes, control } = uiHostContext({ connection: { admit } })
    const snapshot = vi.spyOn(control, 'readState')
    applyUiHost(ctx)
    const route = routeFor(routes)
    expect(route.auth).toBe('required')

    const res = fakeResponse()
    await requestThroughHost(route, STATE_REQUEST, res.response, { kind: 'allow', peer: { id: 'trusted' } })

    expect(res.status()).toBe(200)
    expect(snapshot).toHaveBeenCalledTimes(1)
    expect(admit).not.toHaveBeenCalled()
  })

  it.each([401, 403, 503] as const)('host denial %i reaches the client and never calls the dispatcher', async (status) => {
    const { ctx, routes, control } = uiHostContext({ connection: { admit: vi.fn() } })
    const snapshot = vi.spyOn(control, 'readState')
    applyUiHost(ctx)
    const route = routeFor(routes)
    expect(route.auth).toBe('required')

    const res = fakeResponse()
    await requestThroughHost(route, STATE_REQUEST, res.response, { kind: 'deny', status })

    expect(res.status()).toBe(status)
    expect(snapshot).not.toHaveBeenCalled()
  })

  it('accepts the host-admitted Peer at the direct handler seam without any connection dependency', async () => {
    const core = createCore()
    const snapshot = vi.spyOn(core, 'readState')
    const res = fakeResponse()
    await handleControlRequest(
      STATE_REQUEST,
      res.response,
      { control: core, nextScanId: () => 1 },
      { principal: { kind: 'owner' } },
    )

    expect(res.status()).toBe(200)
    expect(snapshot).toHaveBeenCalledTimes(1)
  })
})

describe('wire scope fallback (ticket 37 / ADR-0007)', () => {
  it('missing cwd scans user-global and echoes null', async () => {
    const result = await call(createCore(), '/agent-atelier/state', { headers: {} })

    expect(result.status).toBe(200)
    const body = result.body as {
      cwd: string | null
      scope: { cwd: string | null; projectRoot: string | null }
    }
    expect(body.cwd).toBeNull()
    expect(body.scope).toEqual({ cwd: null, projectRoot: null })
    expect('snapshot' in body).toBe(false)
  })

  it('unusable cwd spellings degrade to user-global instead of failing', async () => {
    const core = createCore()
    for (const cwd of ['', 'relative/path', 'a\0b', `/${'x'.repeat(5000)}`]) {
      const result = await call(core, '/agent-atelier/state', {
        search: new URLSearchParams({ cwd }),
        headers: {},
      })
      expect(result.status, `cwd=${JSON.stringify(cwd.slice(0, 20))}`).toBe(200)
      expect((result.body as { cwd: string | null }).cwd).toBeNull()
    }
  })

  it('a non-string cwd is still a protocol error', async () => {
    const result = await call(createCore(), '/agent-atelier/compose', { body: { agentName: 'alpha', cwd: 7 } })

    expect(result.status).toBe(400)
    expect(errorCode(result)).toBe('invalid-request')
  })

  it('state echoes the resolved project root, not just the requested directory', async () => {
    const core = createInMemoryControlCore({
      projectRoot: PROJECT,
      dshHome: HOME,
      files: { [`${PROJECT}/.git`]: '', [DOC]: DOC_TEXT },
      resolveProjectRootFor: async (cwd) => (cwd === PROJECT ? PROJECT : undefined),
    })
    const result = await call(core, '/agent-atelier/state', {
      search: new URLSearchParams({ cwd: PROJECT }),
      headers: {},
    })

    expect(result.status).toBe(200)
    const body = result.body as { scope: { cwd: string | null; projectRoot: string | null } }
    expect(body.scope).toEqual({ cwd: PROJECT, projectRoot: PROJECT })
  })

  it('registry edits land in the requested workspace, not the host default', async () => {
    const core = createCore()
    const workspace = `${PROJECT}-other`
    const registry = join(workspace, '.dsh', 'agents', 'registry.yaml')
    const result = await call(core, '/agent-atelier/registry', {
      body: { edit: { kind: 'setAvailable', modelName: 'gpt5', available: false }, cwd: workspace },
    })

    // The requested workspace was never registered on disk, so its project layer
    // is unavailable: the refusal is honest instead of writing the host default.
    expect(result.status).toBe(404)
    expect(core.files.get(REGISTRY)).toBe(REGISTRY_TEXT)
    expect(core.files.get(registry)).toBeUndefined()
  })

  it('state, registry-view and prompt-lineage agree on scope and layer facts for subdir and missing cwds', async () => {
    const workspace = `${PROJECT}-scope`
    const nested = join(workspace, 'sub')
    const gone = join(workspace, 'gone')
    const registry = join(workspace, '.dsh', 'agents', 'registry.yaml')
    const core = createInMemoryControlCore({
      projectRoot: workspace,
      dshHome: HOME,
      walkProjectRoot: true,
      files: {
        [join(workspace, '.git')]: '',
        [join(nested, '.keep')]: '',
        [registry]: REGISTRY_TEXT,
        [join(workspace, '.dsh', 'agents', 'alpha', 'alpha.agent.md')]: DOC_TEXT,
      },
    })

    const cases = [
      { cwd: nested, scope: { cwd: nested, projectRoot: workspace }, projectLayer: true },
      { cwd: gone, scope: { cwd: gone, projectRoot: null }, projectLayer: false },
    ] as const
    for (const testCase of cases) {
      const state = await call(core, '/agent-atelier/state', {
        method: 'GET',
        search: new URLSearchParams({ cwd: testCase.cwd }),
        headers: {},
      })
      const view = await call(core, '/agent-atelier/registry-view', {
        method: 'GET',
        search: new URLSearchParams({ space: 'merged', kind: 'model', cwd: testCase.cwd }),
        headers: {},
      })
      const lineage = await call(core, '/agent-atelier/prompt-lineage', {
        method: 'GET',
        search: new URLSearchParams({ cwd: testCase.cwd }),
        headers: {},
      })
      const layers = await call(core, '/agent-atelier/registry-layers', {
        method: 'GET',
        search: new URLSearchParams({ cwd: testCase.cwd }),
        headers: {},
      })
      expect([state.status, view.status, lineage.status, layers.status]).toEqual([200, 200, 200, 200])

      const stateBody = state.body as { scope: unknown }
      const layersBody = layers.body as { registryLayers: { source: string }[] }
      const viewBody = view.body as {
        scope: unknown
        availability: { spaces: { project: boolean }; layers: Record<string, { present: boolean }> }
      }
      const lineageBody = lineage.body as {
        scope: unknown
        layers: { source: string; path?: string; state: string }[]
        models: { name: string }[]
      }
      expect(stateBody.scope).toEqual(testCase.scope)
      expect(viewBody.scope).toEqual(testCase.scope)
      expect(lineageBody.scope).toEqual(testCase.scope)

      if (testCase.projectLayer) {
        expect(layersBody.registryLayers.map((layer) => layer.source)).toEqual(['project-dsh', 'user-dsh'])
        expect(viewBody.availability.spaces.project).toBe(true)
        expect(viewBody.availability.layers['project-dsh']?.present).toBe(true)
        expect(lineageBody.layers[0]).toMatchObject({ source: 'project-dsh', path: registry, state: 'declared' })
        expect(lineageBody.models.map((model) => model.name)).toContain('gpt5')
      } else {
        expect(layersBody.registryLayers.map((layer) => layer.source)).toEqual(['user-dsh'])
        expect(viewBody.availability.spaces.project).toBe(false)
        expect(viewBody.availability.layers['project-dsh']?.present).toBe(false)
        expect(lineageBody.layers[0]).toMatchObject({ source: 'project-dsh', state: 'not-scanned' })
        expect('path' in (lineageBody.layers[0] ?? {})).toBe(false)
        expect(lineageBody.models).toEqual([])
      }
    }
  })
})

/** Minimal ServerResponse double: captures status and body, no socket. */
function fakeResponse(): { response: ServerResponse; status: () => number; body: () => unknown } {
  let status = 0
  let payload = ''
  const response = {
    headersSent: false,
    writableEnded: false,
    statusCode: 0,
    setHeader() {},
    on() {},
    off() {},
    destroy() {},
    end(text?: string) {
      payload = text ?? ''
      this.writableEnded = true
    },
  }
  const proxy = new Proxy(response, {
    get(target, key) {
      if (key === 'statusCode') return status
      return Reflect.get(target, key)
    },
    set(target, key, value) {
      if (key === 'statusCode') status = Number(value)
      else Reflect.set(target, key, value)
      return true
    },
  }) as unknown as ServerResponse
  return { response: proxy, status: () => status, body: () => (payload === '' ? undefined : JSON.parse(payload)) }
}
