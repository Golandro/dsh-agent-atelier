import { describe, expect, it } from 'vitest'

import { abortError, ControlClientError, isAbortError } from '../src/control/client-contract/client-errors.ts'
import { createRegistryWriter } from '../src/client/ui-core/registry-writes.ts'

import type { AliasDefinition } from '../src/contract/index.ts'
import type { ModelResource, RegistryEdit, ResourceWriteOutcome, WritePlan, WriteRejection } from '../src/control/index.ts'
import type { RegistryWriteDependencies } from '../src/client/ui-core/registry-writes.ts'

const PROJECT = '/proj'
const REGISTRY = `${PROJECT}/.dsh/agents/registry.yaml`

const EDIT: RegistryEdit = { kind: 'setAvailable', modelName: 'gpt5', available: false }
const ALIAS_EDIT: RegistryEdit = { kind: 'remapAlias', alias: 'gpt5', target: 'gpt4' }

const OK_PLAN: WritePlan = {
  entries: [{ file: REGISTRY, content: 'x', blockIds: [], baseText: 'x' }],
  rejections: [],
  base: 'base:1',
}

function modelOutcome(file: string, unchanged = false): ResourceWriteOutcome<ModelResource> {
  return {
    status: 200,
    resource: {
      modelName: 'gpt5',
      provider: 'openai',
      model: 'gpt-5',
      available: true,
      source: 'project-dsh',
      path: file,
      entryETag: null,
      chunks: [],
    },
    unchanged,
  }
}

function aliasOutcome(file: string, unchanged = false): ResourceWriteOutcome<AliasDefinition> {
  return {
    status: 200,
    resource: { alias: 'gpt5', targets: ['gpt4'], source: 'project-dsh', path: file },
    unchanged,
  }
}

type ReloadOptions = Parameters<RegistryWriteDependencies['reloadAfterWrite']>[0]
type PlanFn = RegistryWriteDependencies['planModelWrite']
type ApplyFn = RegistryWriteDependencies['applyModelWrite']

interface HarnessOptions {
  readonly planModelWrite?: PlanFn
  readonly applyModelWrite?: ApplyFn
  readonly planAliasWrite?: RegistryWriteDependencies['planAliasWrite']
  readonly applyAliasWrite?: RegistryWriteDependencies['applyAliasWrite']
  readonly reload?: (options: ReloadOptions) => Promise<void>
}

interface Harness {
  readonly writer: ReturnType<typeof createRegistryWriter>
  readonly reloads: ReloadOptions[]
  readonly calls: string[]
}

function harness(options: HarnessOptions = {}): Harness {
  const reloads: ReloadOptions[] = []
  const calls: string[] = []
  const writer = createRegistryWriter({
    planModelWrite: async (name, edits, call) => {
      calls.push(`plan:model:${name}`)
      return await (options.planModelWrite ?? (async () => OK_PLAN))(name, edits, call)
    },
    applyModelWrite: async (name, edits, call) => {
      calls.push(`apply:model:${name}`)
      return await (options.applyModelWrite ?? (async () => modelOutcome(REGISTRY)))(name, edits, call)
    },
    planAliasWrite: async (alias, edits, call) => {
      calls.push(`plan:alias:${alias}`)
      return await (options.planAliasWrite ?? (async () => OK_PLAN))(alias, edits, call)
    },
    applyAliasWrite: async (alias, edits, call) => {
      calls.push(`apply:alias:${alias}`)
      return await (options.applyAliasWrite ?? (async () => aliasOutcome(REGISTRY)))(alias, edits, call)
    },
    reloadAfterWrite: async (reloadOptions) => {
      reloads.push(reloadOptions)
      if (options.reload !== undefined) await options.reload(reloadOptions)
    },
  })
  return { writer, reloads, calls }
}

function signal(): AbortSignal {
  return new AbortController().signal
}

function rejection(overrides: Partial<WriteRejection> = {}): WriteRejection {
  return {
    code: 'not-found',
    message: 'missing entry',
    editIndex: 0,
    ...overrides,
  }
}

describe('registry writes: resource write face', () => {
  it('plans and applies a model edit with the plan base, then reloads once with the cwd', async () => {
    const h = harness()
    const options = { cwd: PROJECT, signal: signal() }
    const outcomeValue = await h.writer.run([EDIT], options)

    expect(outcomeValue).toEqual({
      status: 'ok',
      changedCount: 1,
      rows: [{ ok: true, editIndex: 0, file: REGISTRY }],
    })
    expect(h.calls).toEqual(['plan:model:gpt5', 'apply:model:gpt5'])
    expect(h.reloads).toEqual([{ cwd: PROJECT, signal: options.signal }])
  })

  it('routes alias edits through the alias resource plan/apply pair', async () => {
    const h = harness()
    const outcomeValue = await h.writer.run([ALIAS_EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('ok')
    expect(h.calls).toEqual(['plan:alias:gpt5', 'apply:alias:gpt5'])
    expect(h.reloads).toHaveLength(1)
  })

  it('routes all eight edit kinds to their model or alias resource', async () => {
    const edits: readonly RegistryEdit[] = [
      { kind: 'setAvailable', modelName: 'm1', available: false },
      { kind: 'setSysPrompt', modelName: 'm2', sysPrompt: 'be terse' },
      { kind: 'setModelGroup', modelName: 'm3', modelGroup: 'g' },
      { kind: 'deleteModel', modelName: 'm4' },
      { kind: 'remapAlias', alias: 'a1', target: 'm1' },
      { kind: 'deleteAlias', alias: 'a2' },
      { kind: 'addAlias', alias: 'a3', target: 'm1', source: 'project-dsh' },
      { kind: 'addModel', modelName: 'm5', provider: 'acme', model: 'chat', source: 'project-dsh' },
    ]
    const h = harness()
    const outcomeValue = await h.writer.run(edits, { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('ok')
    expect(outcomeValue.changedCount).toBe(edits.length)
    expect(h.calls).toEqual([
      'plan:model:m1', 'apply:model:m1',
      'plan:model:m2', 'apply:model:m2',
      'plan:model:m3', 'apply:model:m3',
      'plan:model:m4', 'apply:model:m4',
      'plan:alias:a1', 'apply:alias:a1',
      'plan:alias:a2', 'apply:alias:a2',
      'plan:alias:a3', 'apply:alias:a3',
      'plan:model:m5', 'apply:model:m5',
    ])
    expect(h.reloads).toHaveLength(1)
  })

  it('returns plan rejections as failure rows without applying or reloading', async () => {
    const h = harness({
      planModelWrite: async () => ({
        entries: [],
        base: 'base:1',
        rejections: [rejection({
          file: REGISTRY,
          messageKey: 'diagnostic.write.invalidEdit.modelNotInFile',
          params: { modelName: 'gpt5', file: REGISTRY },
        })],
      }),
    })
    const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue).toEqual({
      status: 'failed',
      changedCount: 0,
      rows: [{
        ok: false,
        editIndex: 0,
        file: REGISTRY,
        code: 'not-found',
        message: 'missing entry',
        messageKey: 'diagnostic.write.invalidEdit.modelNotInFile',
        params: { modelName: 'gpt5', file: REGISTRY },
      }],
    })
    expect(h.calls).toEqual(['plan:model:gpt5'])
    expect(h.reloads).toHaveLength(0)
  })

  it('keeps an unchanged outcome as a successful row with the flag', async () => {
    const h = harness({ applyModelWrite: async () => modelOutcome(REGISTRY, true) })
    const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue).toEqual({
      status: 'ok',
      changedCount: 1,
      rows: [{ ok: true, editIndex: 0, file: REGISTRY, unchanged: true }],
    })
  })
})

describe('registry writes: failure mapping', () => {
  it('maps an apply edit-rejected rejection onto failure rows', async () => {
    const h = harness({
      applyModelWrite: async () => {
        throw new ControlClientError(400, 'edit-rejected', 'refused', {
          rejections: [rejection({ code: 'read-only', message: 'built-in entries are not user-editable', file: undefined })],
        })
      },
    })
    const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('failed')
    expect(outcomeValue.changedCount).toBe(0)
    expect(outcomeValue.rows[0]).toMatchObject({ ok: false, editIndex: 0, code: 'read-only', message: 'built-in entries are not user-editable' })
    expect(h.reloads).toHaveLength(0)
  })

  it('keeps write-stage report rows (including messageKey / params) on non-2xx', async () => {
    const h = harness({
      applyModelWrite: async () => {
        throw new ControlClientError(409, 'conflict', 'changed on disk', {
          report: {
            results: [{
              ok: false,
              file: REGISTRY,
              code: 'conflict',
              message: 'file changed on disk',
              messageKey: 'diagnostic.write.conflict.changedOnDisk',
              params: { file: REGISTRY },
            }],
            digests: [],
          },
        })
      },
    })
    const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('failed')
    expect(outcomeValue.rows[0]).toMatchObject({
      ok: false,
      editIndex: 0,
      file: REGISTRY,
      code: 'conflict',
      message: 'file changed on disk',
      messageKey: 'diagnostic.write.conflict.changedOnDisk',
      params: { file: REGISTRY },
    })
    expect(h.reloads).toHaveLength(0)
  })

  it('does not smuggle an ok report row into changedCount on non-2xx', async () => {
    const h = harness({
      applyModelWrite: async () => {
        throw new ControlClientError(409, 'conflict', 'mixed report', {
          report: {
            results: [
              { ok: true, file: REGISTRY },
              { ok: false, file: REGISTRY, code: 'conflict', message: 'mixed report' },
            ],
            digests: [],
          },
        })
      },
    })
    const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('failed')
    expect(outcomeValue.changedCount).toBe(0)
    expect(outcomeValue.rows).toHaveLength(1)
    expect(outcomeValue.rows[0]).toMatchObject({ ok: false, code: 'conflict', message: 'mixed report' })
  })

  const cases: readonly { readonly name: string; readonly error: Error; readonly code: string }[] = [
    { name: '400 envelope maps to invalid-edit', error: new ControlClientError(400, 'invalid-request', 'bad body'), code: 'invalid-edit' },
    { name: '403 maps to invalid-edit', error: new ControlClientError(403, 'forbidden', 'marker required'), code: 'invalid-edit' },
    { name: '404 maps to not-found', error: new ControlClientError(404, 'not-found', 'missing'), code: 'not-found' },
    { name: '409 stale-plan falls back to conflict', error: new ControlClientError(409, 'stale-plan', 'stale'), code: 'conflict' },
    { name: '413 maps to invalid-edit', error: new ControlClientError(413, 'payload-too-large', 'too large'), code: 'invalid-edit' },
    { name: '415 maps to invalid-edit', error: new ControlClientError(415, 'unsupported-media-type', 'wrong type'), code: 'invalid-edit' },
    { name: '500 without a report falls back to io-error', error: new ControlClientError(500, 'internal', 'boom'), code: 'io-error' },
  ]

  for (const testCase of cases) {
    it(testCase.name, async () => {
      const h = harness({ applyModelWrite: async () => { throw testCase.error } })
      const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

      expect(outcomeValue.status).toBe('failed')
      expect(outcomeValue.changedCount).toBe(0)
      expect(outcomeValue.rows).toHaveLength(1)
      expect(outcomeValue.rows[0]).toMatchObject({ ok: false, editIndex: 0, code: testCase.code, message: testCase.error.message })
      expect(h.reloads).toHaveLength(0)
    })
  }

  it('network failure uses the separate network code', async () => {
    const h = harness({ applyModelWrite: async () => { throw new TypeError('fetch failed') } })
    const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('failed')
    expect(outcomeValue.rows[0]).toMatchObject({ ok: false, editIndex: 0, code: 'network', message: 'fetch failed' })
    expect(h.reloads).toHaveLength(0)
  })
})

describe('registry writes: batch and lifecycle', () => {
  it('keeps going after a failure and aggregates per-edit rows with one reload', async () => {
    let applies = 0
    const h = harness({
      applyModelWrite: async () => {
        applies += 1
        if (applies === 2) {
          throw new ControlClientError(409, 'conflict', 'second failed', {
            report: { results: [{ ok: false, file: REGISTRY, code: 'conflict', message: 'second failed' }], digests: [] },
          })
        }
        return modelOutcome(REGISTRY)
      },
    })
    const outcomeValue = await h.writer.run([EDIT, EDIT, EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('partial')
    expect(outcomeValue.changedCount).toBe(2)
    expect(outcomeValue.rows.map((row) => row.ok)).toEqual([true, false, true])
    expect(outcomeValue.rows.map((row) => row.editIndex)).toEqual([0, 1, 2])
    expect(h.reloads).toHaveLength(1)
  })

  it('does not reload when the whole batch failed', async () => {
    const h = harness({ applyModelWrite: async () => { throw new ControlClientError(404, 'not-found', 'gone') } })
    const outcomeValue = await h.writer.run([EDIT, EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('failed')
    expect(outcomeValue.changedCount).toBe(0)
    expect(outcomeValue.rows).toHaveLength(2)
    expect(h.reloads).toHaveLength(0)
  })

  it('empty batch sends nothing', async () => {
    const h = harness()
    const outcomeValue = await h.writer.run([], { cwd: PROJECT, signal: signal() })
    expect(outcomeValue).toEqual({ status: 'ok', rows: [], changedCount: 0 })
    expect(h.calls).toEqual([])
    expect(h.reloads).toHaveLength(0)
  })

  it('rejects a second batch while one is in flight without planning or applying', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const h = harness({
      planModelWrite: async () => {
        await gate
        return OK_PLAN
      },
    })

    const first = h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })
    await Promise.resolve()
    expect(h.writer.isBusy()).toBe(true)

    const second = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })
    expect(second).toEqual({ status: 'busy', rows: [], changedCount: 0 })
    expect(h.calls).toEqual(['plan:model:gpt5'])

    release()
    expect((await first).status).toBe('ok')
  })

  it('rethrows AbortError before sending, reloading, or staying busy', async () => {
    const h = harness()
    const controller = new AbortController()
    controller.abort()

    const error = await h.writer.run([EDIT], { cwd: PROJECT, signal: controller.signal }).catch((caught) => caught)
    expect(isAbortError(error)).toBe(true)
    expect(h.calls).toHaveLength(0)
    expect(h.reloads).toHaveLength(0)
    expect(h.writer.isBusy()).toBe(false)

    const fresh = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })
    expect(fresh.status).toBe('ok')
  })

  it('keeps the write rows and reports the reload error when the read-back fails', async () => {
    const h = harness({ reload: async () => { throw new Error('state read failed') } })
    const outcomeValue = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() })

    expect(outcomeValue.status).toBe('ok')
    expect(outcomeValue.changedCount).toBe(1)
    expect(outcomeValue.rows[0]).toMatchObject({ ok: true, file: REGISTRY })
    expect(outcomeValue.reloadError).toBe('state read failed')
    expect(h.reloads).toHaveLength(1)
  })

  it('maps an abort raised during reload back to AbortError', async () => {
    const h = harness({ reload: async () => { throw abortError() } })
    const error = await h.writer.run([EDIT], { cwd: PROJECT, signal: signal() }).catch((caught) => caught)
    expect(isAbortError(error)).toBe(true)
    expect(h.writer.isBusy()).toBe(false)
  })

  it('stops after a mid-batch abort without reloading', async () => {
    const controller = new AbortController()
    let applied = 0
    const h = harness({
      applyModelWrite: async () => {
        applied += 1
        if (applied === 1) controller.abort()
        return modelOutcome(REGISTRY)
      },
    })

    const error = await h.writer.run([EDIT, EDIT], { cwd: PROJECT, signal: controller.signal }).catch((caught) => caught)
    expect(isAbortError(error)).toBe(true)
    expect(applied).toBe(1)
    expect(h.reloads).toHaveLength(0)
    expect(h.writer.isBusy()).toBe(false)
  })
})
