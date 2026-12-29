import { describe, expect, it } from 'vitest'

import {
  isAgentReadCapable,
  isAgentResourceReadCapable,
  isDiagnosticReadCapable,
  isGroupAvailabilityCapable,
  isGroupSelectionCapable,
  isPromptLineageCapable,
  isPromptPreviewCapable,
  isReadTokenCapable,
  isRegistryViewCapable,
  isResourceWriteCapable,
} from '../src/control/index.ts'
import { methodSliceOf } from '../src/control/client-contract/structural-slice.ts'

import type {
  AgentReadPort,
  AgentResourceReadPort,
  ControlClient,
  ControlClientWithCapabilities,
  DiagnosticReadPort,
  GroupAvailabilityPort,
  GroupSelectionPort,
  PromptLineagePort,
  PromptPreviewPort,
  ReadTokenPort,
  RegistryViewPort,
  ResourceWritePort,
} from '../src/control/index.ts'

interface GuardCase {
  readonly name: string
  readonly methods: readonly string[]
  readonly guard: (client: unknown) => boolean
  readonly narrow: (client: unknown) => unknown
}

const guards: readonly GuardCase[] = [
  {
    name: 'isAgentReadCapable',
    methods: ['listAgents'],
    guard: isAgentReadCapable,
    narrow: (client) => {
      if (!isAgentReadCapable(client)) throw new Error('expected AgentReadPort')
      const port: AgentReadPort = client
      return port
    },
  },
  {
    name: 'isAgentResourceReadCapable',
    methods: ['readAgentDetail', 'readAgentChainReport', 'readAgentPromptPreview'],
    guard: isAgentResourceReadCapable,
    narrow: (client) => {
      if (!isAgentResourceReadCapable(client)) throw new Error('expected AgentResourceReadPort')
      const port: AgentResourceReadPort = client
      return port
    },
  },
  {
    name: 'isDiagnosticReadCapable',
    methods: ['readFindings', 'readAssemblies', 'readModels', 'readAliases'],
    guard: isDiagnosticReadCapable,
    narrow: (client) => {
      if (!isDiagnosticReadCapable(client)) throw new Error('expected DiagnosticReadPort')
      const port: DiagnosticReadPort = client
      return port
    },
  },
  {
    name: 'isGroupAvailabilityCapable',
    methods: ['applyGroupAvailability'],
    guard: isGroupAvailabilityCapable,
    narrow: (client) => {
      if (!isGroupAvailabilityCapable(client)) throw new Error('expected GroupAvailabilityPort')
      const port: GroupAvailabilityPort = client
      return port
    },
  },
  {
    name: 'isGroupSelectionCapable',
    methods: ['planGroupSelection', 'applyGroupSelection'],
    guard: isGroupSelectionCapable,
    narrow: (client) => {
      if (!isGroupSelectionCapable(client)) throw new Error('expected GroupSelectionPort')
      const port: GroupSelectionPort = client
      return port
    },
  },
  {
    name: 'isPromptLineageCapable',
    methods: ['promptLineage'],
    guard: isPromptLineageCapable,
    narrow: (client) => {
      if (!isPromptLineageCapable(client)) throw new Error('expected PromptLineagePort')
      const port: PromptLineagePort = client
      return port
    },
  },
  {
    name: 'isPromptPreviewCapable',
    methods: ['promptPreview'],
    guard: isPromptPreviewCapable,
    narrow: (client) => {
      if (!isPromptPreviewCapable(client)) throw new Error('expected PromptPreviewPort')
      const port: PromptPreviewPort = client
      return port
    },
  },
  {
    name: 'isReadTokenCapable',
    methods: ['readSnapshot', 'readRegistryView', 'readPromptLineage'],
    guard: isReadTokenCapable,
    narrow: (client) => {
      if (!isReadTokenCapable(client)) throw new Error('expected ReadTokenPort')
      const port: ReadTokenPort = client
      return port
    },
  },
  {
    name: 'isRegistryViewCapable',
    methods: ['registryView'],
    guard: isRegistryViewCapable,
    narrow: (client) => {
      if (!isRegistryViewCapable(client)) throw new Error('expected RegistryViewPort')
      const port: RegistryViewPort = client
      return port
    },
  },
  {
    name: 'isResourceWriteCapable',
    methods: ['planAgentWrite', 'applyAgentWrite', 'planModelWrite', 'applyModelWrite', 'planAliasWrite', 'applyAliasWrite'],
    guard: isResourceWriteCapable,
    narrow: (client) => {
      if (!isResourceWriteCapable(client)) throw new Error('expected ResourceWritePort')
      const port: ResourceWritePort = client
      return port
    },
  },
]

function completeOf(methods: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(methods.map((name) => [name, async () => undefined]))
}

function withoutMethod(methods: readonly string[], omitted: string): Record<string, unknown> {
  return completeOf(methods.filter((name) => name !== omitted))
}

type ExpectedCapabilities = ControlClient
  & PromptPreviewPort
  & RegistryViewPort
  & PromptLineagePort
  & AgentReadPort
  & AgentResourceReadPort
  & DiagnosticReadPort
  & ReadTokenPort
  & GroupSelectionPort
  & GroupAvailabilityPort
  & ResourceWritePort

type AggregateMatches = ControlClientWithCapabilities extends ExpectedCapabilities
  ? ExpectedCapabilities extends ControlClientWithCapabilities ? true : false
  : false

const aggregateMatches: AggregateMatches = true

describe('control capability port guards (#303)', () => {
  for (const entry of guards) {
    describe(entry.name, () => {
      it('accepts a complete object with extra members and narrows to the port', () => {
        const complete = { ...completeOf(entry.methods), unrelated: () => undefined }
        expect(entry.guard(complete)).toBe(true)
        expect(entry.narrow(complete)).toBe(complete)
      })

      it('rejects null, undefined, primitives, arrays and functions', () => {
        for (const value of [null, undefined, 'client', 42, true, [], () => undefined]) {
          expect(entry.guard(value)).toBe(false)
        }
      })

      it('rejects missing methods, non-function methods and partial objects', () => {
        expect(entry.guard({})).toBe(false)
        for (const method of entry.methods) {
          expect(entry.guard(withoutMethod(entry.methods, method)), `missing ${method}`).toBe(false)
          expect(entry.guard({ ...completeOf(entry.methods), [method]: 'not-a-function' }), `non-function ${method}`).toBe(false)
        }
        if (entry.methods.length > 1) {
          expect(entry.guard(completeOf(entry.methods.slice(0, 1)))).toBe(false)
        }
      })
    })
  }

  it('methodSliceOf returns a Pick slice only when every named method is a function', () => {
    const candidate: unknown = {
      readSnapshot: async () => undefined,
      readRegistryView: async () => undefined,
      readPromptLineage: async () => undefined,
    }
    const stateSlice = methodSliceOf<Pick<ReadTokenPort, 'readSnapshot'>>(candidate, ['readSnapshot'])
    expect(stateSlice).toBe(candidate)
    if (stateSlice === undefined) throw new Error('expected readSnapshot slice')
    const typed: Pick<ReadTokenPort, 'readSnapshot'> = stateSlice
    expect(typed.readSnapshot).toBeTypeOf('function')
    expect(methodSliceOf<Pick<ReadTokenPort, 'readSnapshot' | 'readRegistryView'>>(candidate, ['readSnapshot', 'readRegistryView'])).toBe(candidate)
    expect(methodSliceOf<Pick<ReadTokenPort, 'readSnapshot' | 'readRegistryView'>>({ readSnapshot: async () => undefined }, ['readSnapshot', 'readRegistryView'])).toBeUndefined()
    expect(methodSliceOf<Pick<ReadTokenPort, 'readSnapshot'>>(null, ['readSnapshot'])).toBeUndefined()
    expect(methodSliceOf<Pick<ReadTokenPort, 'readSnapshot'>>('readSnapshot', ['readSnapshot'])).toBeUndefined()
  })

  it('ControlClientWithCapabilities equals the frozen ControlClient plus all ten optional ports', () => {
    expect(aggregateMatches).toBe(true)
  })
})
