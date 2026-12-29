import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { composeControlSnapshot } from '../src/control/client-contract/legacy-snapshot.ts'
import * as readResources from '../src/control/client-contract/read-resources.ts'

import type { SnapshotReadInput } from '../src/control/client-contract/legacy-snapshot.ts'

function sourceOf(relativePath: string): string {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')
}

const scope = { cwd: '/proj', projectRoot: '/proj' }

const INPUT = {
  state: { cwd: '/proj', scope },
  agents: {
    cwd: '/proj',
    scope,
    agents: [
      {
        agentName: 'alpha',
        name: 'Alpha',
        description: 'first',
        providerId: 'fs',
        origin: 'user',
        source: 'user',
        path: '/proj/alpha/alpha.agent.md',
        extra: {},
        entryETag: 'b3s:agent',
        chunks: [{ slot: 0, etag: 'b3s:chunk' }],
        diagnostics: { errors: 2, hints: 1 },
      },
    ],
  },
  models: {
    cwd: '/proj',
    scope,
    models: [
      { modelName: 'gpt5', provider: 'p', model: 'm', entryETag: 'b3s:model', chunks: [{ slot: 0, etag: 'b3s:m' }] },
      { modelName: 'plain', provider: 'p', model: 'm2', entryETag: null, chunks: [] },
    ],
  },
  aliases: { cwd: '/proj', scope, aliases: [{ alias: 'a', target: 'gpt5' }] },
  findings: { cwd: '/proj', scope, agentDiagnostics: [], aliasDiagnostics: [], findings: [] },
  assemblies: { cwd: '/proj', scope, assemblies: {} },
  registryLayers: { cwd: '/proj', scope, registryLayers: [] },
  promptLineage: { cwd: '/proj', scope, layers: [], models: [{ name: 'gpt5', sysPrompt: 'effective prompt' }] },
} as unknown as SnapshotReadInput

describe('composeControlSnapshot (#305 legacy snapshot)', () => {
  it('recomposes agents and models from server read resources without diagnostics or hashing', () => {
    const snapshot = composeControlSnapshot(INPUT)

    expect(snapshot.agents).toHaveLength(1)
    expect(snapshot.agents[0]).toMatchObject({
      agentName: 'alpha',
      digests: { entryETag: 'b3s:agent', chunks: [{ slot: 0, etag: 'b3s:chunk' }] },
    })
    expect(snapshot.agents[0]).not.toHaveProperty('diagnostics')
    expect(snapshot.agents[0]).not.toHaveProperty('entryETag')
    expect(snapshot.agents[0]).not.toHaveProperty('chunks')

    const withPrompt = snapshot.models.find((model) => model.modelName === 'gpt5')
    expect(withPrompt?.sysPrompt).toBe('effective prompt')
    expect(withPrompt?.digests).toEqual({ entryETag: 'b3s:model', chunks: [{ slot: 0, etag: 'b3s:m' }] })

    const plain = snapshot.models.find((model) => model.modelName === 'plain')
    expect(plain).toBeDefined()
    expect(plain?.sysPrompt).toBeUndefined()
    expect(plain?.digests).toBeUndefined()
    expect(plain).not.toHaveProperty('entryETag')
    expect(plain).not.toHaveProperty('chunks')
  })

  it('passes aliases, registry layers, findings, assemblies and scope through unchanged', () => {
    const snapshot = composeControlSnapshot(INPUT)
    expect(snapshot.aliases).toEqual(INPUT.aliases.aliases)
    expect(snapshot.registryLayers).toEqual(INPUT.registryLayers.registryLayers)
    expect(snapshot.findings).toEqual(INPUT.findings.findings)
    expect(snapshot.agentDiagnostics).toEqual(INPUT.findings.agentDiagnostics)
    expect(snapshot.aliasDiagnostics).toEqual(INPUT.findings.aliasDiagnostics)
    expect(snapshot.assemblies).toEqual(INPUT.assemblies.assemblies)
    expect(snapshot.scope).toEqual(scope)
  })
})

describe('legacy snapshot isolation (#305)', () => {
  it('removes snapshot composition from read-resources at runtime and source level', () => {
    expect('composeControlSnapshot' in readResources).toBe(false)
    const source = sourceOf('src/control/client-contract/read-resources.ts')
    expect(source).not.toContain('composeControlSnapshot')
    expect(source).not.toContain('SnapshotReadInput')
    expect(source).not.toMatch(/from\s+['"]\.\/legacy-snapshot/)
    expect(source).not.toContain("from './legacy-snapshot.ts'")
  })

  it('keeps legacy-snapshot imports confined to the HTTP / RPC legacy outer surfaces', () => {
    const newCapabilityModules = [
      'src/control/client-contract/http-client.ts',
      'src/control/client-contract/rpc-client.ts',
      'src/control/client.ts',
      'src/control/index.ts',
    ]
    for (const file of newCapabilityModules) {
      expect(sourceOf(file), file).not.toMatch(/legacy-snapshot|composeControlSnapshot/)
    }
    expect(sourceOf('src/control/client-contract/http-legacy.ts')).toMatch(/from '\.\/legacy-snapshot\.ts'/)
    expect(sourceOf('src/control/client-contract/rpc-legacy.ts')).toMatch(/from '\.\/legacy-snapshot\.ts'/)
  })
})
