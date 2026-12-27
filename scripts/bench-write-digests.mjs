#!/usr/bin/env node
/**
 * Independent write-path prompt-digest benchmark (issue #250 / #256).
 *
 * This entry is intentionally NOT part of `pnpm run check`. It records the
 * write path and post-write authoritative recompute for the reference fixture
 * (50 agents × 8 KiB + 50 models × 4 KiB) and the stress fixture
 * (1,000 × 1 KiB + 1 × 8 MiB), using the real control core, providers, both
 * catalog registries and the in-process digest state. At least five rounds
 * are measured after warm-up; environment, p50/min/max and error counts are
 * part of the record. Only successful write targets appear in the report
 * digests; a failed commit returns no digest entries and performs no
 * authoritative recompute.
 *
 * Usage: node scripts/bench-write-digests.mjs [--json]
 */
import { readFileSync } from 'node:fs'
import { cpus, freemem, loadavg, release, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

import { createAgentRegistryService, createAliasRegistryService } from '../src/catalog/index.ts'
import { createControlCore } from '../src/control/core.ts'
import { createAgentProviders } from '../src/providers/index.ts'
import { createFileSystemAgentProvider } from '../src/providers/fs/index.ts'

const ROUNDS = 5
const MIB = 1024 * 1024
const BLAKE_VERSION = JSON.parse(
  readFileSync(new URL('../node_modules/@napi-rs/blake-hash/package.json', import.meta.url), 'utf8'),
).version

const PROJECT = resolve('/bench-write-project')
const DSH_HOME = resolve('/bench-write-home')
const AGENTS_DIR = join(PROJECT, '.dsh', 'agents')
const REGISTRY = join(AGENTS_DIR, 'registry.yaml')

const REFERENCE = { agents: 50, agentBytes: 8 * 1024, models: 50, modelBytes: 4 * 1024 }
const STRESS = { smallAgents: 499, largeAgents: 1, models: 500, smallBytes: 1024, largeBytes: 8 * MIB }

const errors = []
function recordError(phase, error) {
  errors.push({ phase, message: error instanceof Error ? error.message : String(error) })
}

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b)
  if (sorted.length === 0) return NaN
  const index = (sorted.length - 1) * q
  const low = Math.floor(index)
  const high = Math.ceil(index)
  if (low === high) return sorted[low]
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low)
}

function summary(values) {
  return { p50: quantile(values, 0.5), min: quantile(values, 0), max: quantile(values, 1), samples: values }
}

/** Deterministic payload of exactly `length` ASCII letters/digits (safe in YAML plain scalars). */
function makeText(length, seed = 0) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const pattern = Array.from({ length: 127 }, (_, index) => alphabet[(index + seed) % alphabet.length]).join('')
  return pattern.repeat(Math.ceil(length / pattern.length)).slice(0, length)
}

/** Minimal in-memory control file system (the benchmark never touches disk). */
function createMemoryFileSystem(initial) {
  const files = new Map(Object.entries(initial).map(([key, value]) => [resolve(key), value]))
  let counter = 0
  const fileSystem = {
    async listDirectory(path) {
      const directory = resolve(path)
      const prefix = directory.endsWith('/') ? directory : `${directory}/`
      const children = new Map()
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue
        const rest = key.slice(prefix.length)
        const name = rest.split('/', 1)[0] ?? ''
        if (name === '') continue
        children.set(name, rest.includes('/') ? 'directory' : 'file')
      }
      if (children.size === 0) return undefined
      return [...children].map(([name, kind]) => ({ name, kind })).sort((a, b) => a.name.localeCompare(b.name))
    },
    async readTextFile(path) { return files.get(resolve(path)) },
    async pathExists(path) {
      const target = resolve(path)
      if (files.has(target)) return true
      const prefix = target.endsWith('/') ? target : `${target}/`
      for (const key of files.keys()) if (key.startsWith(prefix)) return true
      return false
    },
    async ensureDirectory() {},
    async writeNewFile(directory, text) {
      const tempPath = join(resolve(directory), `.bench-write-${Date.now().toString(36)}-${(counter += 1)}`)
      files.set(tempPath, text)
      return tempPath
    },
    async renameFile(from, to) {
      const source = resolve(from)
      const text = files.get(source)
      if (text === undefined) throw new Error(`rename source is missing: ${source}`)
      files.set(resolve(to), text)
      files.delete(source)
    },
    async removeFile(path) { files.delete(resolve(path)) },
  }
  return { files, fileSystem }
}

function agentDoc(name, body) {
  return `---\nname: ${name}\ndescription: bench\n---\n${body}`
}

function buildRegistry(spec, override) {
  const lines = ['models:']
  for (let index = 0; index < spec.models; index += 1) {
    const payload = override?.index === index ? override.prompt : makeText(spec.modelBytes, 100 + index)
    lines.push(`  model-${index}:`, '    provider: openai', `    model: model-${index}`, `    sysPrompt: ${payload}`)
  }
  return lines.join('\n') + '\n'
}

function buildFixture(kind) {
  const spec = kind === 'reference' ? REFERENCE : STRESS
  const files = { [join(PROJECT, '.git')]: '' }
  const agentNames = []
  if (kind === 'reference') {
    for (let index = 0; index < spec.agents; index += 1) {
      const name = `agent-${index}`
      agentNames.push(name)
      files[join(AGENTS_DIR, name, `${name}.agent.md`)] = agentDoc(name, makeText(spec.agentBytes, index))
    }
  } else {
    for (let index = 0; index < spec.smallAgents; index += 1) {
      const name = `agent-small-${index}`
      agentNames.push(name)
      files[join(AGENTS_DIR, name, `${name}.agent.md`)] = agentDoc(name, makeText(spec.smallBytes, index))
    }
    for (let index = 0; index < spec.largeAgents; index += 1) {
      const name = `agent-large-${index}`
      agentNames.push(name)
      files[join(AGENTS_DIR, name, `${name}.agent.md`)] = agentDoc(name, makeText(spec.largeBytes, 900 + index))
    }
  }
  const baseRegistry = buildRegistry(spec)
  files[REGISTRY] = baseRegistry
  const { files: fileMap, fileSystem } = createMemoryFileSystem(files)
  const providers = createAgentProviders()
  providers.registerAgentProvider(() => createFileSystemAgentProvider({
    id: 'project-dsh', source: 'project-dsh', rank: 0, trust: 'untrusted', origin: 'user',
    resolveRoot: (root) => (root === undefined ? undefined : join(root, '.dsh', 'agents')),
    selectFileSystem: () => fileSystem,
  }))
  providers.registerAgentProvider(() => createFileSystemAgentProvider({
    id: 'user-dsh', source: 'user-dsh', rank: 1, trust: 'untrusted', origin: 'user',
    resolveRoot: () => join(DSH_HOME, 'agents'),
    selectFileSystem: () => fileSystem,
  }))
  const agentRegistry = createAgentRegistryService({ providers, nodeFileSystem: fileSystem })
  const aliasRegistry = createAliasRegistryService({ nodeFileSystem: fileSystem }, { dshHome: DSH_HOME })
  const core = createControlCore({
    agentRegistry,
    aliasRegistry,
    fileSystem,
    resolveProjectRoot: () => PROJECT,
    resolveDshHome: () => DSH_HOME,
  })
  return { kind, spec, files: fileMap, fileSystem, agentRegistry, aliasRegistry, core, baseRegistry }
}

async function measureFixture(kind) {
  const fixture = buildFixture(kind)
  const { core, files, agentRegistry, aliasRegistry, baseRegistry } = fixture
  const agentName = kind === 'reference' ? 'agent-0' : 'agent-small-0'
  const agentPath = join(AGENTS_DIR, agentName, `${agentName}.agent.md`)
  const baseAgentText = files.get(agentPath)
  if (baseAgentText === undefined) throw new Error('missing benchmark agent file')
  const doc = await core.compose(agentName, { cwd: PROJECT })
  const plan = core.plan(doc, [{ kind: 'setFrontmatterField', agentName, field: 'description', value: 'bench-edited' }])
  const targetAgentText = plan.entries[0]?.content
  if (targetAgentText === undefined) throw new Error('benchmark plan produced no entry')

  const modelName = 'model-0'
  const oldPrompt = makeText(fixture.spec.modelBytes, 100)
  const newPrompt = makeText(fixture.spec.modelBytes, 9001)
  const updatedRegistry = buildRegistry(fixture.spec, { index: 0, prompt: newPrompt })
  const registryEdit = { kind: 'setSysPrompt', modelName, sysPrompt: newPrompt }

  const resetAgent = () => {
    files.set(agentPath, baseAgentText)
    core.invalidate()
  }
  const resetRegistry = () => {
    files.set(REGISTRY, baseRegistry)
    core.invalidate()
  }
  const prepareAgent = async () => {
    resetAgent()
    await agentRegistry.get(agentName, { cwd: PROJECT })
  }
  const prepareRegistry = async () => {
    resetRegistry()
    await aliasRegistry.getModel(modelName, { cwd: PROJECT })
  }

  // Warm-up: populate both registries once and exercise both write paths.
  await core.snapshot({ cwd: PROJECT })
  await prepareAgent()
  await core.commit(plan, { cwd: PROJECT })
  await prepareRegistry()
  await core.applyRegistryEdit(registryEdit, { cwd: PROJECT })

  const commitMs = []
  const commitRecomputeMs = []
  const registryMs = []
  const registryRecomputeMs = []
  const failedCommitMs = []
  const digestCounts = { commit: new Set(), registry: new Set(), failed: new Set() }

  for (let round = 0; round < ROUNDS; round += 1) {
    await prepareAgent()
    let started = performance.now()
    const commitReport = await core.commit(plan, { cwd: PROJECT })
    commitMs.push(performance.now() - started)
    digestCounts.commit.add(commitReport.digests.length)

    files.set(agentPath, targetAgentText)
    started = performance.now()
    core.invalidate()
    await agentRegistry.get(agentName, { cwd: PROJECT })
    commitRecomputeMs.push(performance.now() - started)

    // A conflicting write succeeds nowhere: no digests, no authoritative read.
    await prepareAgent()
    files.set(agentPath, 'changed on disk during benchmark')
    started = performance.now()
    const failedReport = await core.commit(plan, { cwd: PROJECT })
    failedCommitMs.push(performance.now() - started)
    digestCounts.failed.add(failedReport.digests.length)

    await prepareRegistry()
    started = performance.now()
    const registryReport = await core.applyRegistryEdit(registryEdit, { cwd: PROJECT })
    registryMs.push(performance.now() - started)
    digestCounts.registry.add(registryReport.digests.length)

    files.set(REGISTRY, updatedRegistry)
    started = performance.now()
    core.invalidate()
    await aliasRegistry.getModel(modelName, { cwd: PROJECT })
    registryRecomputeMs.push(performance.now() - started)
  }

  if (files.get(REGISTRY) === undefined) throw new Error('registry file vanished')

  return {
    fixture: { ...fixture.spec, agentName, modelName, oldPromptBytes: oldPrompt.length },
    writePath: {
      commit: summary(commitMs),
      registry: summary(registryMs),
      failedCommit: summary(failedCommitMs),
    },
    postWriteRecompute: {
      commitAuthoritativeRead: summary(commitRecomputeMs),
      registryAuthoritativeRead: summary(registryRecomputeMs),
    },
    digestCounts: {
      commit: [...digestCounts.commit],
      registry: [...digestCounts.registry],
      failedCommit: [...digestCounts.failed],
    },
  }
}

const measurement = {
  tool: 'scripts/bench-write-digests.mjs',
  date: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    release: release(),
    cpu: cpus()[0]?.model ?? 'unknown',
    cpuCount: cpus().length,
    loadavg: loadavg(),
    totalMemoryMiB: totalmem() / MIB,
    freeMemoryMiB: freemem() / MIB,
    dependency: '@napi-rs/blake-hash',
    dependencyVersion: BLAKE_VERSION,
  },
  rounds: ROUNDS,
  fixtures: {
    reference: { ...REFERENCE, totalPromptBytes: REFERENCE.agents * REFERENCE.agentBytes + REFERENCE.models * REFERENCE.modelBytes },
    stress: { ...STRESS, totalPromptBytes: (STRESS.smallAgents + STRESS.models) * STRESS.smallBytes + STRESS.largeAgents * STRESS.largeBytes },
  },
  results: {},
}

try {
  measurement.results.reference = await measureFixture('reference')
  measurement.results.stress = await measureFixture('stress')
} catch (error) {
  recordError('measurement', error)
}

const checks = {
  referenceCommitDigestCount: JSON.stringify(measurement.results.reference?.digestCounts.commit) === '[1]',
  referenceRegistryDigestCount: JSON.stringify(measurement.results.reference?.digestCounts.registry) === '[1]',
  stressCommitDigestCount: JSON.stringify(measurement.results.stress?.digestCounts.commit) === '[1]',
  stressRegistryDigestCount: JSON.stringify(measurement.results.stress?.digestCounts.registry) === '[1]',
  failedCommitNoDigests:
    JSON.stringify(measurement.results.reference?.digestCounts.failedCommit) === '[0]'
    && JSON.stringify(measurement.results.stress?.digestCounts.failedCommit) === '[0]',
  noErrors: errors.length === 0,
}
const evidence = { measurement, checks, errors }
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name)
console.error(`bench-write-digests: errors=${errors.length} failed=${failed.length === 0 ? 'none' : failed.join(',')}`)
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
} else {
  console.log(`Node ${process.version} · ${process.platform}/${process.arch} · @napi-rs/blake-hash ${BLAKE_VERSION}`)
  for (const [kind, result] of Object.entries(measurement.results)) {
    console.log(`[${kind}] commit total p50 ${result.writePath.commit.p50.toFixed(2)} ms · failed commit p50 ${result.writePath.failedCommit.p50.toFixed(2)} ms`)
    console.log(`[${kind}] registry total p50 ${result.writePath.registry.p50.toFixed(2)} ms`)
    console.log(`[${kind}] commit recompute p50 ${result.postWriteRecompute.commitAuthoritativeRead.p50.toFixed(2)} ms · registry recompute p50 ${result.postWriteRecompute.registryAuthoritativeRead.p50.toFixed(2)} ms`)
  }
  console.log(`checks: ${failed.length === 0 ? 'PASS' : `FAIL (${failed.join(', ')})`} · errors=${errors.length}`)
  for (const error of errors) console.error(`error [${error.phase}]: ${error.message}`)
}
if (failed.length > 0) process.exitCode = 1
