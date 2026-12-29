/**
 * Single-write-lock contract (#294 / #306): every write entrypoint of one core
 * serializes through the same kernel instance, while two independent cores do
 * not block each other (per-core lock, never a module-level singleton).
 */
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createControlFixture } from './support/control-fixture.ts'


const PROJECT = '/lock-proj'
const HOME = '/lock-home'
const DOC = join(PROJECT, '.dsh', 'agents', 'alpha', 'alpha.agent.md')
const REGISTRY_TEXT = [
  'models:',
  '  alpha:',
  '    provider: openai',
  '    model: m1',
  '    modelGroup: g',
  '    available: false',
  '  beta:',
  '    provider: openai',
  '    model: m2',
  '    modelGroup: g',
  '    available: false',
].join('\n') + '\n'

const fixture = createControlFixture({ projectRoot: PROJECT, dshHome: HOME, registryText: REGISTRY_TEXT })

type Core = ReturnType<typeof fixture.createCore>

async function runLegacyCommit(core: Core): Promise<unknown> {
  const doc = await core.compose('alpha', { cwd: PROJECT })
  const plan = core.plan(doc, [{ kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'legacy' }])
  const report = await core.commit(plan, { cwd: PROJECT })
  expect(report.results).toEqual([{ ok: true, file: DOC }])
  return report
}

async function runLegacyRegistry(core: Core): Promise<unknown> {
  const report = await core.applyRegistryEdit({ kind: 'setSysPrompt', modelName: 'beta', sysPrompt: 'legacy' }, { cwd: PROJECT })
  expect(report.results).toEqual([{ ok: true, file: join(PROJECT, '.dsh', 'agents', 'registry.yaml') }])
  return report
}

async function runResourceApply(core: Core): Promise<unknown> {
  const result = await core.applyResourcePlan({
    resource: { kind: 'model', name: 'alpha' },
    edits: [{ kind: 'setSysPrompt', modelName: 'alpha', sysPrompt: 'resource' }],
  }, { cwd: PROJECT })
  expect(result.kind).toBe('report')
  return result
}

async function runGroupSelection(core: Core): Promise<unknown> {
  const result = await core.applyGroupSelection({ cwd: PROJECT, group: 'g', layer: 'project-dsh', operation: 'clear' })
  expect(result.kind).toBe('report')
  return result
}

async function runGroupAvailability(core: Core): Promise<unknown> {
  const result = await core.applyGroupAvailability({ cwd: PROJECT, group: 'g', action: 'open' })
  expect(result.kind).toBe('report')
  return result
}

const OPERATIONS = {
  'legacy-commit': runLegacyCommit,
  'legacy-registry': runLegacyRegistry,
  'resource-apply': runResourceApply,
  'group-selection': runGroupSelection,
  'group-availability': runGroupAvailability,
} as const

type OperationName = keyof typeof OPERATIONS

function gateFirstRename(core: Core): {
  readonly entered: Promise<void>
  readonly release: () => void
  readonly writes: () => number
} {
  let enteredResolve: () => void = () => {}
  const entered = new Promise<void>((resolve) => { enteredResolve = resolve })
  let releaseResolve: () => void = () => {}
  const released = new Promise<void>((resolve) => { releaseResolve = resolve })
  const originalRename = core.fileSystem.renameFile.bind(core.fileSystem)
  const originalWrite = core.fileSystem.writeNewFile.bind(core.fileSystem)
  let writes = 0
  let first = true
  core.fileSystem.writeNewFile = async (directory, text, mode) => {
    writes += 1
    return await originalWrite(directory, text, mode)
  }
  core.fileSystem.renameFile = async (from, to) => {
    if (first) {
      first = false
      enteredResolve()
      await released
    }
    return await originalRename(from, to)
  }
  return { entered, release: () => releaseResolve(), writes: () => writes }
}

async function assertPairSerialized(first: OperationName, second: OperationName): Promise<void> {
  const core = fixture.createCore()
  const gate = gateFirstRename(core)
  const firstRun = OPERATIONS[first](core)
  await gate.entered
  let firstSettled = false
  const firstTracked = firstRun.then((value) => { firstSettled = true; return value })
  const secondRun = OPERATIONS[second](core)
  let secondSettled = false
  const secondTracked = secondRun.then((value) => { secondSettled = true; return value })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(firstSettled).toBe(false)
  expect(secondSettled).toBe(false)
  expect(gate.writes()).toBe(1)
  gate.release()
  await Promise.all([firstTracked, secondTracked])
  expect(gate.writes()).toBeGreaterThanOrEqual(2)
}

const PAIRS: readonly (readonly [OperationName, OperationName])[] = [
  ['legacy-commit', 'legacy-registry'],
  ['legacy-commit', 'resource-apply'],
  ['legacy-registry', 'resource-apply'],
  ['resource-apply', 'group-selection'],
  ['resource-apply', 'group-availability'],
  ['legacy-commit', 'group-selection'],
  ['legacy-commit', 'group-availability'],
  ['legacy-registry', 'group-availability'],
  ['group-selection', 'group-availability'],
]

describe('write kernel single lock across control write faces', () => {
  for (const [first, second] of PAIRS) {
    it(`serializes ${first} and ${second} on one core`, async () => {
      await assertPairSerialized(first, second)
    })
  }

  it('does not share the lock between two independent cores', async () => {
    const coreA = fixture.createCore()
    const coreB = fixture.createCore()
    const gate = gateFirstRename(coreA)
    const first = OPERATIONS['legacy-commit'](coreA)
    await gate.entered
    const second = await Promise.race([
      OPERATIONS['legacy-commit'](coreB).then(() => 'completed'),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 100)),
    ])
    expect(second).toBe('completed')
    gate.release()
    await first
  })
})
