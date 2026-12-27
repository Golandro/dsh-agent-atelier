import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

const hashCalls = vi.hoisted(() => ({ count: 0 }))

vi.mock('@napi-rs/blake-hash', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@napi-rs/blake-hash')>()
  return {
    ...actual,
    blake3: (...args: Parameters<typeof actual.blake3>) => {
      hashCalls.count += 1
      return actual.blake3(...args)
    },
  }
})

import { promptDigestsOf } from '../src/catalog/digest.ts'
import { createControlFixture } from './support/control-fixture.ts'

import type { WriteReportDigest } from '../src/contract/index.ts'

const PROJECT = '/hash-proj'
const DSH_HOME = '/hash-home'
const AGENTS_DIR = join(PROJECT, '.dsh', 'agents')
const BETA_DOC = join(AGENTS_DIR, 'beta', 'beta.agent.md')
const ALPHA_TEXT = '---\nname: Alpha\ndescription: first\n---\nAlpha body\n'
const BETA_TEXT = '---\nname: Beta\ndescription: first\n---\nBeta body\n'
const REGISTRY_TEXT = [
  'models:',
  '  gpt5:',
  '    provider: openai',
  '    model: gpt-5',
  '    sysPrompt: Talk.',
  '  bare:',
  '    provider: openai',
  '    model: gpt-bare',
].join('\n') + '\n'

const fixture = createControlFixture({
  projectRoot: PROJECT,
  dshHome: DSH_HOME,
  docText: ALPHA_TEXT,
  registryText: REGISTRY_TEXT,
  extraFiles: { [BETA_DOC]: BETA_TEXT },
})

function digestOf(resourceId: string, body: string): WriteReportDigest {
  const digests = promptDigestsOf(body)
  return {
    resourceId: resourceId as WriteReportDigest['resourceId'],
    entryETag: digests.entryETag,
    chunks: digests.chunks.map((chunk) => ({ slot: chunk.slot, etag: chunk.etag })),
  }
}

describe('write reports reuse the catalog digest work without hashing twice', () => {
  it('hashes each loaded payload once per generation and only reads the affected registry after a write', async () => {
    const core = fixture.createCore()
    await core.snapshot({ cwd: PROJECT })
    // Warm generation: 2 agents + 1 prompted model, each chunk + entry hash.
    expect(hashCalls.count).toBe(6)
    // Expected digests are computed before the counted write windows so the
    // test's own fixtures never inflate the hash counter.
    const frontmatterExpected = digestOf('agent:alpha', 'Alpha body')
    const bodyExpected = digestOf('agent:alpha', 'Alpha changed')
    const promptExpected = digestOf('model:gpt5', 'Changed prompt.')

    const doc = await core.compose('alpha', { cwd: PROJECT })
    const frontmatterPlan = core.plan(doc, [
      { kind: 'setFrontmatterField', agentName: 'alpha', field: 'description', value: 'second' },
    ])
    hashCalls.count = 0
    const frontmatterReport = await core.commit(frontmatterPlan, { cwd: PROJECT })
    // Invalidate + one authoritative agent read: both agents are hashed once
    // in the new generation (2 x chunk+entry), the alias registry is untouched.
    expect(hashCalls.count).toBe(4)
    expect(frontmatterReport.digests).toEqual([frontmatterExpected])

    await core.snapshot({ cwd: PROJECT })
    // The agent generation was already rebuilt by the write; only the
    // invalidated alias generation hashes its prompted model once.
    expect(hashCalls.count).toBe(6)
    await core.snapshot({ cwd: PROJECT })
    expect(hashCalls.count).toBe(6)

    const bodyDoc = await core.compose('alpha', { cwd: PROJECT })
    const bodyPlan = core.plan(bodyDoc, [
      { kind: 'setBlockText', agentName: 'alpha', blockId: 'prose', text: 'Alpha changed\n' },
    ])
    hashCalls.count = 0
    const bodyReport = await core.commit(bodyPlan, { cwd: PROJECT })
    expect(hashCalls.count).toBe(4)
    expect(bodyReport.digests).toEqual([bodyExpected])
    expect(bodyReport.digests[0]?.entryETag).not.toBe(frontmatterReport.digests[0]?.entryETag)

    await core.snapshot({ cwd: PROJECT })
    hashCalls.count = 0
    const promptReport = await core.applyRegistryEdit({
      kind: 'setSysPrompt', modelName: 'gpt5', sysPrompt: 'Changed prompt.',
    }, { cwd: PROJECT })
    // The pre-write resolve read is same-generation reuse; the post-write
    // authoritative model read hashes the prompted model once in the new generation.
    expect(hashCalls.count).toBe(2)
    expect(promptReport.digests).toEqual([promptExpected])

    hashCalls.count = 0
    const availableReport = await core.applyRegistryEdit({
      kind: 'setAvailable', modelName: 'gpt5', available: false,
    }, { cwd: PROJECT })
    // Non-prompt edits invalidate but produce no digest entry and read nothing back.
    expect(hashCalls.count).toBe(0)
    expect(availableReport.digests).toEqual([])
  })
})
