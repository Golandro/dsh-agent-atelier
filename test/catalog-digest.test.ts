/**
 * Prompt digest core (map #241, implementation #254).
 *
 * Correctness is pinned to the 35 official BLAKE3 known-answer vectors (32-byte
 * hash output) plus repository prompt goldens; registry tests prove empty vs
 * absent boundaries, effective sysPrompt selection, generation rebuilds, no
 * disk side effects and fail-closed behavior on backend/loader failures.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  DigestError,
  chunkDigestOf,
  chunkEtagOf,
  createPromptDigestState,
  entryDigestOf,
  entryEtagOf,
  formatDigestEtag,
  promptDigestsFor,
  promptDigestsOf,
  type Blake3Hash,
  type StoredPromptDigest,
} from '../src/catalog/digest.ts'
import { createAgentRegistryService, createAliasRegistryService } from '../src/catalog/index.ts'
import { createAgentProviders } from '../src/providers/index.ts'
import { createFileSystemAgentProvider, createNodeFileSystem } from '../src/providers/fs/index.ts'
import { scratchDir, write } from './support/fs.ts'

/** Official BLAKE3 test_vectors.json cases: input is repeating bytes 0..250; take first 32 bytes. */
const OFFICIAL_VECTORS: readonly (readonly [number, string])[] = [
  [0, 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262'],
  [1, '2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213'],
  [2, '7b7015bb92cf0b318037702a6cdd81dee41224f734684c2c122cd6359cb1ee63'],
  [3, 'e1be4d7a8ab5560aa4199eea339849ba8e293d55ca0a81006726d184519e647f'],
  [4, 'f30f5ab28fe047904037f77b6da4fea1e27241c5d132638d8bedce9d40494f32'],
  [5, 'b40b44dfd97e7a84a996a91af8b85188c66c126940ba7aad2e7ae6b385402aa2'],
  [6, '06c4e8ffb6872fad96f9aaca5eee1553eb62aed0ad7198cef42e87f6a616c844'],
  [7, '3f8770f387faad08faa9d8414e9f449ac68e6ff0417f673f602a646a891419fe'],
  [8, '2351207d04fc16ade43ccab08600939c7c1fa70a5c0aaca76063d04c3228eaeb'],
  [63, 'e9bc37a594daad83be9470df7f7b3798297c3d834ce80ba85d6e207627b7db7b'],
  [64, '4eed7141ea4a5cd4b788606bd23f46e212af9cacebacdc7d1f4c6dc7f2511b98'],
  [65, 'de1e5fa0be70df6d2be8fffd0e99ceaa8eb6e8c93a63f2d8d1c30ecb6b263dee'],
  [127, 'd81293fda863f008c09e92fc382a81f5a0b4a1251cba1634016a0f86a6bd640d'],
  [128, 'f17e570564b26578c33bb7f44643f539624b05df1a76c81f30acd548c44b45ef'],
  [129, '683aaae9f3c5ba37eaaf072aed0f9e30bac0865137bae68b1fde4ca2aebdcb12'],
  [1023, '10108970eeda3eb932baac1428c7a2163b0e924c9a9e25b35bba72b28f70bd11'],
  [1024, '42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7'],
  [1025, 'd00278ae47eb27b34faecf67b4fe263f82d5412916c1ffd97c8cb7fb814b8444'],
  [2048, 'e776b6028c7cd22a4d0ba182a8bf62205d2ef576467e838ed6f2529b85fba24a'],
  [2049, '5f4d72f40d7a5f82b15ca2b2e44b1de3c2ef86c426c95c1af0b6879522563030'],
  [3072, 'b98cb0ff3623be03326b373de6b9095218513e64f1ee2edd2525c7ad1e5cffd2'],
  [3073, '7124b49501012f81cc7f11ca069ec9226cecb8a2c850cfe644e327d22d3e1cd3'],
  [4096, '015094013f57a5277b59d8475c0501042c0b642e531b0a1c8f58d2163229e969'],
  [4097, '9b4052b38f1c5fc8b1f9ff7ac7b27cd242487b3d890d15c96a1c25b8aa0fb995'],
  [5120, '9cadc15fed8b5d854562b26a9536d9707cadeda9b143978f319ab34230535833'],
  [5121, '628bd2cb2004694adaab7bbd778a25df25c47b9d4155a55f8fbd79f2fe154cff'],
  [6144, '3e2e5b74e048f3add6d21faab3f83aa44d3b2278afb83b80b3c35164ebeca205'],
  [6145, 'f1323a8631446cc50536a9f705ee5cb619424d46887f3c376c695b70e0f0507f'],
  [7168, '61da957ec2499a95d6b8023e2b0e604ec7f6b50e80a9678b89d2628e99ada77a'],
  [7169, 'a003fc7a51754a9b3c7fae0367ab3d782dccf28855a03d435f8cfe74605e7817'],
  [8192, 'aae792484c8efe4f19e2ca7d371d8c467ffb10748d8a5a1ae579948f718a2a63'],
  [8193, 'bab6c09cb8ce8cf459261398d2e7aef35700bf488116ceb94a36d0f5f1b7bc3b'],
  [16384, 'f875d6646de28985646f34ee13be9a576fd515f76b5b0a26bb324735041ddde4'],
  [31744, '62b6960e1a44bcc1eb1a611a8d6235b6b4b78f32e7abc4fb4c6cdcce94895c47'],
  [102400, 'bc3e3d41a1146b069abffad3c0d44860cf664390afce4d9661f7902e7943e085'],
]

function vectorInput(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => index % 251)
}

function fileTree(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${prefix}/${entry.name}`
      if (entry.isDirectory()) walk(join(dir, entry.name), rel)
      else out.push(rel)
    }
  }
  walk(root, '')
  return out.sort()
}

/** A node-backed agent registry with one project-agents root under a throwaway project. */
function agentFixture() {
  const root = scratchDir('atelier-digest-agent-')
  const project = join(root, 'project')
  const projectAgents = join(project, '.agents', 'agents')
  mkdirSync(join(project, '.git'), { recursive: true })
  mkdirSync(projectAgents, { recursive: true })
  const nodeFileSystem = createNodeFileSystem()
  const providers = createAgentProviders()
  providers.registerAgentProvider(() => createFileSystemAgentProvider({
    id: 'project-agents',
    source: 'project-agents',
    rank: 0,
    trust: 'untrusted',
    origin: 'user',
    resolveRoot: (projectRoot) => projectRoot === undefined ? undefined : projectAgents,
    selectFileSystem: () => nodeFileSystem,
  }))
  const registry = createAgentRegistryService({ providers, nodeFileSystem })
  return { root, project, projectAgents, registry }
}

function writeAgent(projectAgents: string, name: string, frontmatter: string, body: string): string {
  const doc = `---\n${frontmatter}\n---\n${body}`
  const path = join(projectAgents, name, `${name}.agent.md`)
  write(path, doc)
  return path
}

/** Two-layer alias registry over throwaway home and workspace. */
function aliasFixture(homeLayer: string | undefined, workspaceLayer: string | undefined, readDefaultPair?: () => { provider: string; model: string } | undefined) {
  const root = scratchDir('atelier-digest-alias-')
  const home = join(root, 'home-dsh')
  const workspace = join(root, 'workspace')
  mkdirSync(join(workspace, '.git'), { recursive: true })
  if (homeLayer !== undefined) write(join(home, 'agents', 'registry.yaml'), homeLayer)
  if (workspaceLayer !== undefined) write(join(workspace, '.dsh', 'agents', 'registry.yaml'), workspaceLayer)
  const nodeFileSystem = createNodeFileSystem()
  const registry = createAliasRegistryService({
    nodeFileSystem,
    ...(readDefaultPair === undefined ? {} : { readDefaultPair }),
  }, { dshHome: home })
  return { root, home, workspace, registry }
}

describe('official BLAKE3 known-answer vectors', () => {
  it('matches all 35 32-byte hashes', () => {
    expect(OFFICIAL_VECTORS).toHaveLength(35)
    for (const [length, expected] of OFFICIAL_VECTORS) {
      const digest = chunkDigestOf(vectorInput(length))
      expect(Buffer.from(digest).toString('hex'), `input_len=${length}`).toBe(expected)
    }
  })
})

describe('prompt digest wire format and goldens', () => {
  it('formats b3s: + 43-char unpadded base64url and rejects wrong digest lengths', () => {
    const etag = chunkEtagOf('hello')
    expect(etag).toMatch(/^b3s:[A-Za-z0-9_-]{43}$/)
    expect(etag).not.toContain('=')
    expect(etag).not.toContain('+')
    expect(etag).not.toContain('/')
    expect(Buffer.from(etag.slice(4), 'base64url')).toHaveLength(32)
    expect(() => formatDigestEtag(new Uint8Array(31))).toThrow(DigestError)
    expect(() => entryDigestOf([])).toThrow(DigestError)
    expect(() => entryEtagOf([new Uint8Array(31)])).toThrow(DigestError)
  })

  it('matches repository prompt goldens for empty, single-chunk, UTF-8 and CRLF payloads', () => {
    const cases: readonly { readonly payload: string; readonly expected: ReturnType<typeof promptDigestsOf> }[] = [
      { payload: '', expected: { entryETag: 'b3s:goeO2KSA7kF3VjaCDgWpNMpcdHIjymQwZljuWYLmwic', chunks: [{ slot: 0, etag: 'b3s:rxNJufX5oaagQE3qNtzJSZvLJcmtwRK3zJqTyuQfMmI' }] } },
      { payload: 'hello', expected: { entryETag: 'b3s:D3m_f0HhC4c-DyS3ARWbSVEDeWdSnRjcrMk5Ko-_UWM', chunks: [{ slot: 0, etag: 'b3s:6o8WPbOGgpJeRJHF5Y1Ls1Bu-MFOt4qG6QjFYkpnIA8' }] } },
      { payload: 'You review code.', expected: { entryETag: 'b3s:AUfLlx2QcZu_ompFOGpM8t1LtuEZe-md9-usykFwacQ', chunks: [{ slot: 0, etag: 'b3s:E8cSpMl_ATVkC-pTAWgfUzRjS9xmHwW33wzCDh8XLVM' }] } },
      { payload: 'Alpha body\n', expected: { entryETag: 'b3s:UK-qMzRdzJiua7WTJYyJcJL1eR0w8pgmBdnoRW7u7rc', chunks: [{ slot: 0, etag: 'b3s:FijjMllOiK4fT7gx9dJ2SDKhg7-OpYJraBA7LHchhtU' }] } },
      { payload: '提示词：检查代码 🚀\n', expected: { entryETag: 'b3s:MrqjwtSWtq8FZVAEfGMI4R1_dYLYcCA5KnZhL6-K4wI', chunks: [{ slot: 0, etag: 'b3s:GGe8IYsQ5NIiOQnPH7qW8ddQ0TNWGaA5_x6MSqQ09HU' }] } },
      { payload: 'line1\r\nline2\r\n', expected: { entryETag: 'b3s:fyiZb8LtnVnIxEjP1g3UX1BolQRgrlIRcAEtsD1dLs4', chunks: [{ slot: 0, etag: 'b3s:DI2hYpP7oPoUdkN_yv8x3PoBDPr-n0T-duE2dvciNic' }] } },
      { payload: 'line1\nline2\n', expected: { entryETag: 'b3s:CITJnoQr4RNsOW669QacifZHOmpC4Pstuc5ZEgkAZN8', chunks: [{ slot: 0, etag: 'b3s:pwYDSP8z5iTvKXcxF4cz7_zknPo9H5N-qfPvNn83yyY' }] } },
    ]
    for (const { payload, expected } of cases) {
      const actual = promptDigestsOf(payload)
      expect(actual).toEqual(expected)
      // Single chunk is still assembled; entry ETag differs from chunk ETag.
      expect(actual.entryETag).not.toBe(actual.chunks[0]?.etag)
    }
    // CRLF is not normalized to LF: any byte change produces a different ETag.
    expect(promptDigestsOf('line1\r\nline2\r\n')).not.toEqual(promptDigestsOf('line1\nline2\n'))
    // UTF-8 is hashed over bytes, not UTF-16 code units.
    expect(chunkEtagOf('提示词：检查代码 🚀\n')).not.toBe(chunkEtagOf(Buffer.from('提示词：检查代码 🚀\n', 'utf16le').toString('utf8')))
  })

  it('assembles multi-chunk entry digests from ordered raw32 chunk digests and allows repeated chunks', () => {
    const first = chunkDigestOf('Hello, ')
    const second = chunkDigestOf('world!')
    const repeated = chunkDigestOf('Hello, ')
    expect(entryEtagOf([first, second])).toBe('b3s:yzhB4Es63s3srH6UBkzxCc3iEywLA-2-QCqfewpdmtU')
    expect(entryEtagOf([repeated, repeated])).toBe('b3s:sqlyvnCINmkmTCnGjJwoeRN2YcejqzL7kXgdATxau34')
    expect(entryEtagOf([second, first])).toBe('b3s:oa8H--xR9HnMBEykUx8hkpBviqTTRjDrxv0FjRjQDbw')
    expect(entryEtagOf([first, second])).not.toBe(entryEtagOf([second, first]))
    expect(entryDigestOf([first, second])).toHaveLength(32)
  })
})

describe('digest state reuse, corruption and fail-closed backend behavior', () => {
  function countingHash() {
    let calls = 0
    const hash: Blake3Hash = (input) => {
      calls += 1
      return chunkDigestOf(input)
    }
    return { hash, calls: () => calls }
  }

  it('reuses a valid state record without hashing again; missing/corrupt/version-mismatched state rebuilds', () => {
    const state = createPromptDigestState()
    const counting = countingHash()
    const first = promptDigestsFor(state, 'alpha', 'Alpha body', counting.hash)
    expect(counting.calls()).toBe(2)
    const reused = promptDigestsFor(state, 'alpha', 'Alpha body', counting.hash)
    expect(reused).toEqual(first)
    expect(counting.calls()).toBe(2)
    expect(state.get('alpha')?.resourceId).toBe('alpha')

    // Missing record -> rebuild.
    state.delete('alpha')
    expect(promptDigestsFor(state, 'alpha', 'Alpha body', counting.hash)).toEqual(first)
    expect(counting.calls()).toBe(4)

    const corruptions: readonly ((record: StoredPromptDigest) => StoredPromptDigest)[] = [
      (record) => ({ ...record, version: 99 }),
      (record) => ({ ...record, resourceId: 'other' }),
      (record) => ({ ...record, entryETag: 'b3s:not-valid' }),
      (record) => ({ ...record, entryRaw: '0'.repeat(64) }),
      (record) => ({ ...record, chunks: [] }),
      (record) => ({ ...record, chunks: [{ ...record.chunks[0], slot: 1 }] as StoredPromptDigest['chunks'] }),
      (record) => ({ ...record, chunks: [{ ...record.chunks[0], etag: 'b3s:short' }] as StoredPromptDigest['chunks'] }),
    ]
    for (const corrupt of corruptions) {
      const valid = state.get('alpha')
      expect(valid).toBeDefined()
      state.set('alpha', corrupt(valid as StoredPromptDigest))
      const before = counting.calls()
      const rebuilt = promptDigestsFor(state, 'alpha', 'Alpha body', counting.hash)
      expect(rebuilt).toEqual(first)
      expect(counting.calls()).toBe(before + 2)
      expect(state.get('alpha')?.entryETag).toBe(first.entryETag)
    }
  })

  it('fails closed on missing binding / unsupported platform / load failure and stores no partial record', () => {
    const failures = [
      'Cannot find native binding (missing platform binary)',
      'Unsupported OS: sunos, architecture: x64',
      'Failed to load native binding',
    ]
    for (const message of failures) {
      const state = createPromptDigestState()
      let calls = 0
      const broken: Blake3Hash = () => {
        calls += 1
        throw new Error(message)
      }
      let error: unknown
      try {
        promptDigestsFor(state, 'alpha', 'payload', broken)
      } catch (caught) {
        error = caught
      }
      expect(error).toBeInstanceOf(DigestError)
      expect((error as DigestError).cause).toBeInstanceOf(Error)
      expect(((error as DigestError).cause as Error).message).toBe(message)
      expect(calls).toBe(1)
      expect(state.size).toBe(0)
      expect(() => promptDigestsOf('payload', broken)).toThrow(DigestError)
      expect(() => chunkDigestOf('payload', broken)).toThrow(DigestError)
      expect(() => formatDigestEtag(new Uint8Array(32))).not.toThrow()
      expect(() => promptDigestsOf('payload', () => new Uint8Array(16))).toThrow(DigestError)
    }
  })

  it('static import fails closed when the native binding cannot load', () => {
    const digestUrl = pathToFileURL(resolve('src/catalog/digest.ts')).href
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(digestUrl)})`],
      {
        cwd: resolve('.'),
        env: { ...process.env, NAPI_RS_NATIVE_LIBRARY_PATH: join(tmpdir(), 'missing-blake-hash.node') },
        encoding: 'utf8',
      },
    )
    expect(result.status).not.toBe(0)
    expect(`${result.stdout}${result.stderr}`).toMatch(/Cannot find native binding|native binding/)
  })
})

describe('agentRegistry digest projection', () => {
  it('projects body digests for present/empty bodies and excludes frontmatter', async () => {
    const fixture = agentFixture()
    writeAgent(fixture.projectAgents, 'alpha', 'name: Alpha\nmodelOrder: [fast]', 'Alpha body')
    writeAgent(fixture.projectAgents, 'empty', 'name: Empty\nmodelOrder: [fast]', '')
    writeAgent(fixture.projectAgents, 'twin', 'name: Twin\nmodelOrder: [other]\ndescription: different', 'Alpha body')
    const treeBefore = fileTree(fixture.root)

    const list = await fixture.registry.list({ cwd: fixture.project })
    const byName = new Map(list.map((definition) => [definition.agentName, definition]))
    const alpha = byName.get('alpha')
    const empty = byName.get('empty')
    const twin = byName.get('twin')
    expect(alpha?.body).toBe('Alpha body')
    expect(alpha?.digests).toEqual(promptDigestsOf('Alpha body'))
    expect(twin?.digests).toEqual(alpha?.digests)
    expect(twin?.digests).not.toBe(alpha?.digests)
    expect(empty?.digests).toEqual(promptDigestsOf(''))
    expect(empty?.digests?.chunks).toHaveLength(1)
    expect(empty?.digests?.entryETag).not.toBe(empty?.digests?.chunks[0]?.etag)
    expect(alpha?.digests?.entryETag).not.toBe(alpha?.digests?.chunks[0]?.etag)

    const again = await fixture.registry.get('alpha', { cwd: fixture.project })
    expect(again?.digests).toEqual(alpha?.digests)
    expect(fileTree(fixture.root)).toEqual(treeBefore)
  })

  it('rebuilds from content after invalidate, keeps same ETag for same content, and changes on any byte edit', async () => {
    const fixture = agentFixture()
    const path = writeAgent(fixture.projectAgents, 'alpha', 'name: Alpha\nmodelOrder: [fast]', 'Alpha body')
    const original = await fixture.registry.get('alpha', { cwd: fixture.project })
    const originalDigest = original?.digests
    expect(originalDigest).toEqual(promptDigestsOf('Alpha body'))

    // No watcher / no mtime-stat freshness: an edit is not observed until invalidate().
    write(path, '---\nname: Alpha\nmodelOrder: [fast]\n---\nChanged body')
    expect((await fixture.registry.get('alpha', { cwd: fixture.project }))?.digests).toEqual(originalDigest)

    fixture.registry.invalidate()
    const changed = await fixture.registry.get('alpha', { cwd: fixture.project })
    expect(changed?.body).toBe('Changed body')
    expect(changed?.digests).toEqual(promptDigestsOf('Changed body'))
    expect(changed?.digests?.entryETag).not.toBe(originalDigest?.entryETag)
    expect(changed?.digests?.chunks[0]?.etag).not.toBe(originalDigest?.chunks[0]?.etag)

    // Restoring the same bytes across generations rebuilds to the same ETag.
    write(path, '---\nname: Alpha\nmodelOrder: [fast]\n---\nAlpha body')
    fixture.registry.invalidate()
    expect((await fixture.registry.get('alpha', { cwd: fixture.project }))?.digests).toEqual(originalDigest)

    // CRLF inside the body is preserved byte-for-byte.
    const crlfPath = writeAgent(fixture.projectAgents, 'beta', 'name: Beta\nmodelOrder: [fast]', 'line1\r\nline2')
    fixture.registry.invalidate()
    const crlf = await fixture.registry.get('beta', { cwd: fixture.project })
    expect(crlf?.digests).toEqual(promptDigestsOf('line1\r\nline2'))
    expect(crlf?.digests?.entryETag).not.toBe(promptDigestsOf('line1\nline2').entryETag)
    rmSync(crlfPath)
  })
})

describe('aliasRegistry effective sysPrompt digest projection', () => {
  const HOME_LAYER = [
    'models:',
    '  with-prompt:',
    '    provider: deepseek',
    '    model: chat',
    '    sysPrompt: "Global prompt."',
    '  no-prompt:',
    '    provider: deepseek',
    '    model: chat2',
    '  empty-prompt:',
    '    provider: deepseek',
    '    model: chat3',
    '    sysPrompt: ""',
    'aliases:',
    '  fast: [with-prompt]',
    '',
  ].join('\n')
  const WORKSPACE_LAYER = [
    'models:',
    '  with-prompt:',
    '    provider: deepseek',
    '    model: chat',
    '    sysPrompt: "Workspace prompt."',
    '  utf8-prompt:',
    '    provider: acme',
    '    model: chat',
    '    sysPrompt: "提示词：检查代码 🚀"',
    'aliases:',
    '  fast: [with-prompt]',
    '',
  ].join('\n')

  it('hashes effective sysPrompt only; absent/empty sysPrompt carries no chunks or entry ETag', async () => {
    const fixture = aliasFixture(HOME_LAYER, WORKSPACE_LAYER)
    const treeBefore = fileTree(fixture.root)
    const snapshot = await fixture.registry.snapshot({ cwd: fixture.workspace })
    const byName = new Map(snapshot.models.map((model) => [model.modelName, model]))

    const withPrompt = byName.get('with-prompt')
    expect(withPrompt?.sysPrompt).toBe('Workspace prompt.')
    expect(withPrompt?.digests).toEqual(promptDigestsOf('Workspace prompt.'))
    expect(withPrompt?.digests?.entryETag).not.toBe(withPrompt?.digests?.chunks[0]?.etag)

    const utf8 = byName.get('utf8-prompt')
    expect(utf8?.digests).toEqual(promptDigestsOf('提示词：检查代码 🚀'))

    const noPrompt = byName.get('no-prompt')
    expect(noPrompt?.sysPrompt).toBeUndefined()
    expect(noPrompt?.digests).toBeUndefined()
    const emptyPrompt = byName.get('empty-prompt')
    expect(emptyPrompt?.sysPrompt).toBeUndefined()
    expect(emptyPrompt?.digests).toBeUndefined()

    // Raw layer projection stays declaration-only (no digest state on declarations).
    const layers = await fixture.registry.layers({ cwd: fixture.workspace })
    expect(layers.flatMap((layer) => layer.models).every((model) => !('digests' in model))).toBe(true)

    const fetched = await fixture.registry.getModel('with-prompt', { cwd: fixture.workspace })
    expect(fetched?.digests).toEqual(withPrompt?.digests)
    expect(await fixture.registry.getModel('no-prompt', { cwd: fixture.workspace })).toMatchObject({ modelName: 'no-prompt' })
    expect((await fixture.registry.getModel('no-prompt', { cwd: fixture.workspace }))?.digests).toBeUndefined()
    expect(fileTree(fixture.root)).toEqual(treeBefore)
  })

  it('rebuilds on invalidate after a successful layer write and leaves synthesized entries without digests', async () => {
    const fixture = aliasFixture(HOME_LAYER, WORKSPACE_LAYER, () => ({ provider: 'acme', model: 'synth-only' }))
    const first = await fixture.registry.snapshot({ cwd: fixture.workspace })
    const firstPrompt = first.models.find((model) => model.modelName === 'with-prompt')
    expect(firstPrompt?.digests).toEqual(promptDigestsOf('Workspace prompt.'))
    const synthesized = first.models.find((model) => model.synthesized === true)
    expect(synthesized?.sysPrompt).toBeUndefined()
    expect(synthesized?.digests).toBeUndefined()

    // Same content in a new generation rebuilds to the same ETag.
    fixture.registry.invalidate()
    const rebuilt = await fixture.registry.snapshot({ cwd: fixture.workspace })
    expect(rebuilt.models.find((model) => model.modelName === 'with-prompt')?.digests).toEqual(firstPrompt?.digests)

    // A successful layer write invalidates through the write path; emulate it by
    // rewriting the layer plus calling invalidate() the write handler uses.
    const layerPath = join(fixture.workspace, '.dsh', 'agents', 'registry.yaml')
    write(layerPath, WORKSPACE_LAYER.replace('Workspace prompt.', 'Rewritten prompt.'))
    // Still the old memoised generation until invalidate().
    expect((await fixture.registry.snapshot({ cwd: fixture.workspace })).models.find((model) => model.modelName === 'with-prompt')?.digests)
      .toEqual(firstPrompt?.digests)
    fixture.registry.invalidate()
    const afterWrite = await fixture.registry.snapshot({ cwd: fixture.workspace })
    expect(afterWrite.models.find((model) => model.modelName === 'with-prompt')?.digests)
      .toEqual(promptDigestsOf('Rewritten prompt.'))
    expect(afterWrite.models.find((model) => model.modelName === 'with-prompt')?.digests?.entryETag)
      .not.toBe(firstPrompt?.digests?.entryETag)

    // Removing sysPrompt in the effective layer removes digests on rebuild.
    write(layerPath, 'models:\n  with-prompt:\n    provider: deepseek\n    model: chat\naliases:\n  fast: [with-prompt]\n')
    fixture.registry.invalidate()
    expect((await fixture.registry.snapshot({ cwd: fixture.workspace })).models.find((model) => model.modelName === 'with-prompt')?.digests)
      .toBeUndefined()
  })
})

describe('dependency declaration', () => {
  it('pins @napi-rs/blake-hash exactly in runtime dependencies only', () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
      peerDependencies?: Record<string, string>
    }
    expect(pkg.dependencies?.['@napi-rs/blake-hash']).toBe('1.4.0')
    expect(pkg.devDependencies?.['@napi-rs/blake-hash']).toBeUndefined()
    expect(pkg.peerDependencies?.['@napi-rs/blake-hash']).toBeUndefined()
  })
})
