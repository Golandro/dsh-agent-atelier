#!/usr/bin/env node
/**
 * Independent prompt-digest benchmark (issue #250 / #254).
 *
 * This entry is intentionally NOT part of `pnpm run check`. It records the
 * reference fixture (50 agents × 8 KiB + 50 models × 4 KiB) and the stress
 * fixture (1,000 × 1 KiB + 8 MiB), plus fresh-process startup/import, first-hash
 * and RSS measurements. Measurements are interleaved over at least five rounds
 * with warm-up excluded; p50/min/max and the environment are part of the record.
 * Throughput is recorded only; hard budgets follow #250/#254.
 *
 * Usage: node scripts/bench-digest.mjs [--json]
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { cpus, freemem, loadavg, release, totalmem } from 'node:os'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

const digestModuleUrl = new URL('../src/catalog/digest.ts', import.meta.url).href
const digest = await import(digestModuleUrl)
const { chunkDigestOf, createPromptDigestState, promptDigestsFor, promptDigestsOf } = digest

const ROUNDS = 5
const MIB = 1024 * 1024
const BLAKE_VERSION = JSON.parse(
  readFileSync(new URL('../node_modules/@napi-rs/blake-hash/package.json', import.meta.url), 'utf8'),
).version
const ROOT_PACKAGE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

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
  return {
    p50: quantile(values, 0.5),
    min: quantile(values, 0),
    max: quantile(values, 1),
    samples: values,
  }
}

function makeText(length, seed = 0) {
  if (length === 0) return ''
  const pattern = Array.from({ length: 97 }, (_, index) => String.fromCharCode(32 + ((index + seed) % 95))).join('')
  return pattern.repeat(Math.ceil(length / pattern.length)).slice(0, length)
}

function makePayloads(specs) {
  return specs.map(({ id, length, seed }) => ({ id, payload: makeText(length, seed) }))
}

function agentPayloads() {
  return Array.from({ length: 50 }, (_, index) => ({
    id: `agent-${index}`,
    length: 8 * 1024,
    seed: index,
  }))
}

function modelPayloads() {
  return Array.from({ length: 50 }, (_, index) => ({
    id: `model-${index}`,
    length: 4 * 1024,
    seed: 100 + index,
  }))
}

const REFERENCE_SPECS = [...agentPayloads(), ...modelPayloads()]
const STRESS_SPECS = [
  ...Array.from({ length: 1000 }, (_, index) => ({ id: `small-${index}`, length: 1024, seed: 200 + index })),
  { id: 'large-8mib', length: 8 * MIB, seed: 999 },
]

function timed(fn) {
  const start = performance.now()
  const value = fn()
  return { ms: performance.now() - start, value }
}

function runChild(code) {
  const start = performance.now()
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: resolve('.'),
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
  const wallMs = performance.now() - start
  if (result.status !== 0) {
    throw new Error(`child failed (${result.status}): ${result.stderr || result.stdout}`)
  }
  return { wallMs, ...JSON.parse(result.stdout.trim()) }
}

// Fresh-process probes measure the production static import of the pinned
// native dependency (the private digest helper statically imports this same
// package). Node's TypeScript stripping is a test/source-only cost and is not
// part of the shipped runtime, so it is excluded from the startup budget.
const baselineChildCode = [
  'globalThis.__keep = process.hrtime.bigint()',
  'process.stdout.write(JSON.stringify({ rss: process.memoryUsage().rss }))',
].join(';')

const importChildCode = [
  "const m = await import('@napi-rs/blake-hash')",
  'const rss = process.memoryUsage().rss',
  'const started = process.hrtime.bigint()',
  "m.blake3('first-hash-probe')",
  'const firstHashMs = Number(process.hrtime.bigint() - started) / 1e6',
  'process.stdout.write(JSON.stringify({ rss, firstHashMs }))',
].join(';')

function measureStartup() {
  const runPair = (warm) => {
    const baseline = runChild(baselineChildCode)
    const imported = runChild(importChildCode)
    return {
      warmup: warm,
      baselineWallMs: baseline.wallMs,
      importWallMs: imported.wallMs,
      startupDeltaMs: imported.wallMs - baseline.wallMs,
      baselineRssMiB: baseline.rss / MIB,
      importRssMiB: imported.rss / MIB,
      rssDeltaMiB: (imported.rss - baseline.rss) / MIB,
      firstHashMs: imported.firstHashMs,
    }
  }
  const coldFirst = runPair(true)
  const pairs = []
  for (let round = 0; round < ROUNDS; round += 1) {
    // Interleave the order to avoid a systematic drift favouring the first child.
    if (round % 2 === 0) {
      pairs.push(runPair(false))
    } else {
      const imported = runChild(importChildCode)
      const baseline = runChild(baselineChildCode)
      pairs.push({
        warmup: false,
        baselineWallMs: baseline.wallMs,
        importWallMs: imported.wallMs,
        startupDeltaMs: imported.wallMs - baseline.wallMs,
        baselineRssMiB: baseline.rss / MIB,
        importRssMiB: imported.rss / MIB,
        rssDeltaMiB: (imported.rss - baseline.rss) / MIB,
        firstHashMs: imported.firstHashMs,
      })
    }
  }
  return {
    coldFirstRun: coldFirst,
    warmupExcluded: true,
    rounds: ROUNDS,
    startupImportDeltaMs: summary(pairs.map((pair) => pair.startupDeltaMs)),
    startupImportWallMs: summary(pairs.map((pair) => pair.importWallMs)),
    startupBaselineWallMs: summary(pairs.map((pair) => pair.baselineWallMs)),
    rssDeltaMiB: summary(pairs.map((pair) => pair.rssDeltaMiB)),
    firstHashMs: summary(pairs.map((pair) => pair.firstHashMs)),
    pairs,
  }
}

function measureReferenceDigest(payloads) {
  // Baseline read path touches payload lengths without hashing; A/B is interleaved.
  const baselineLoop = () => {
    let sum = 0
    for (const item of payloads) sum += item.payload.length
    return sum
  }
  const digestLoop = () => {
    const state = createPromptDigestState()
    let sum = 0
    for (const item of payloads) sum += promptDigestsFor(state, item.id, item.payload).entryETag.length
    return sum
  }
  // Warm-up excluded.
  baselineLoop()
  digestLoop()
  const baselineMs = []
  const digestMs = []
  for (let round = 0; round < ROUNDS; round += 1) {
    if (round % 2 === 0) {
      baselineMs.push(timed(baselineLoop).ms)
      digestMs.push(timed(digestLoop).ms)
    } else {
      digestMs.push(timed(digestLoop).ms)
      baselineMs.push(timed(baselineLoop).ms)
    }
  }
  // Same-generation reuse: fill a state once, then re-read all entries.
  const reuseState = createPromptDigestState()
  for (const item of payloads) promptDigestsFor(reuseState, item.id, item.payload)
  const reuseMs = []
  for (let round = 0; round < ROUNDS; round += 1) {
    reuseMs.push(timed(() => {
      let sum = 0
      for (const item of payloads) sum += promptDigestsFor(reuseState, item.id, item.payload).entryETag.length
      return sum
    }).ms)
  }
  return {
    payloadCount: payloads.length,
    totalBytes: payloads.reduce((sum, item) => sum + item.payload.length, 0),
    rounds: ROUNDS,
    baselineNoDigestMs: summary(baselineMs),
    coldDigestMs: summary(digestMs),
    coldDigestIncrementMs: summary(digestMs.map((value, index) => value - baselineMs[index])),
    hotReuseDigestMs: summary(reuseMs),
  }
}

function measureSizes() {
  const sizes = [0, 1024, 64 * 1024, 512 * 1024, 4 * MIB, 8 * MIB]
  const payloads = sizes.map((size) => makeText(size, 77))
  // Warm-up.
  for (const payload of payloads) chunkDigestOf(payload)
  const samples = sizes.map(() => [])
  for (let round = 0; round < ROUNDS; round += 1) {
    for (const [index, payload] of payloads.entries()) {
      samples[index].push(timed(() => chunkDigestOf(payload)).ms)
    }
  }
  return sizes.map((size, index) => {
    const stats = summary(samples[index])
    const mib = size / MIB
    return {
      bytes: size,
      p50Ms: stats.p50,
      minMs: stats.min,
      maxMs: stats.max,
      throughputMiBPerSec: mib === 0 ? null : mib / (stats.p50 / 1000),
      samples: stats.samples,
    }
  })
}

function measureSingle512KiB() {
  const payload = makeText(512 * 1024, 55)
  for (let index = 0; index < 2; index += 1) promptDigestsOf(payload)
  const chunkMs = []
  const promptMs = []
  for (let round = 0; round < ROUNDS; round += 1) {
    if (round % 2 === 0) {
      chunkMs.push(timed(() => chunkDigestOf(payload)).ms)
      promptMs.push(timed(() => promptDigestsOf(payload)).ms)
    } else {
      promptMs.push(timed(() => promptDigestsOf(payload)).ms)
      chunkMs.push(timed(() => chunkDigestOf(payload)).ms)
    }
  }
  return {
    bytes: 512 * 1024,
    rounds: ROUNDS,
    chunkDigestMs: summary(chunkMs),
    promptDigestsMs: summary(promptMs),
  }
}

function measureStress(specs) {
  const payloads = makePayloads(specs)
  // Warm-up.
  {
    const state = createPromptDigestState()
    for (const item of payloads) promptDigestsFor(state, item.id, item.payload)
  }
  const times = []
  const rssBefore = process.memoryUsage().rss
  for (let round = 0; round < ROUNDS; round += 1) {
    const state = createPromptDigestState()
    times.push(timed(() => {
      let sum = 0
      for (const item of payloads) sum += promptDigestsFor(state, item.id, item.payload).entryETag.length
      return sum
    }).ms)
  }
  return {
    payloadCount: payloads.length,
    totalBytes: payloads.reduce((sum, item) => sum + item.payload.length, 0),
    rounds: ROUNDS,
    coldDigestMs: summary(times),
    rssBeforeMiB: rssBefore / MIB,
    rssAfterMiB: process.memoryUsage().rss / MIB,
  }
}

const measurement = {
  tool: 'scripts/bench-digest.mjs',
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
    declaredRange: ROOT_PACKAGE.dependencies?.['@napi-rs/blake-hash'] ?? null,
  },
  fixtures: {
    reference: { agents: 50, agentBytes: 8 * 1024, models: 50, modelBytes: 4 * 1024 },
    stress: { small: 1000, smallBytes: 1024, large: 1, largeBytes: 8 * MIB },
  },
}

try {
  measurement.startup = measureStartup()
  measurement.reference = measureReferenceDigest(makePayloads(REFERENCE_SPECS))
  measurement.single512KiB = measureSingle512KiB()
  measurement.sizes = measureSizes()
  measurement.stress = measureStress(STRESS_SPECS)
} catch (error) {
  recordError('measurement', error)
}

const budgets = {
  startupImportDeltaP50Ms: 20,
  startupImportDeltaMaxMs: 50,
  firstHashP50Ms: 1,
  rssDeltaP50MiB: 32,
  coldDigestIncrementP50Ms: 10,
  single512KiBChunkP50Ms: 2,
}

const checks = {
  startupImportP50: measurement.startup ? measurement.startup.startupImportDeltaMs.p50 <= budgets.startupImportDeltaP50Ms : false,
  startupImportMax: measurement.startup ? measurement.startup.startupImportDeltaMs.max <= budgets.startupImportDeltaMaxMs : false,
  firstHashP50: measurement.startup ? measurement.startup.firstHashMs.p50 <= budgets.firstHashP50Ms : false,
  rssDeltaP50: measurement.startup ? measurement.startup.rssDeltaMiB.p50 <= budgets.rssDeltaP50MiB : false,
  coldDigestP50: measurement.reference ? measurement.reference.coldDigestIncrementMs.p50 <= budgets.coldDigestIncrementP50Ms : false,
  single512KiBChunkP50: measurement.single512KiB ? measurement.single512KiB.chunkDigestMs.p50 <= budgets.single512KiBChunkP50Ms : false,
  eightMiBCompleted: measurement.sizes ? measurement.sizes.some((row) => row.bytes === 8 * MIB && Number.isFinite(row.p50Ms)) : false,
  noErrors: errors.length === 0,
}

const evidence = { measurement, budgets, checks, errors }
if (!checks.noErrors) evidence.checks.noErrors = false
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name)
console.error(`bench-digest: errors=${errors.length} failed=${failed.length === 0 ? 'none' : failed.join(',')}`)
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
} else {
  const s = measurement.startup
  const r = measurement.reference
  const c = measurement.single512KiB
  const sizes = measurement.sizes ?? []
  const stress = measurement.stress
  console.log(`Node ${process.version} · ${process.platform}/${process.arch} · @napi-rs/blake-hash ${BLAKE_VERSION}`)
  if (s) {
    console.log(`startup import delta: p50 ${s.startupImportDeltaMs.p50.toFixed(2)} ms, max ${s.startupImportDeltaMs.max.toFixed(2)} ms (budget ≤20 / ≤50)`)
    console.log(`first hash: p50 ${s.firstHashMs.p50.toFixed(3)} ms (budget ≤1) · RSS delta p50 ${s.rssDeltaMiB.p50.toFixed(2)} MiB (budget ≤32)`)
  }
  if (r) {
    console.log(`reference fixture cold digest: p50 ${r.coldDigestMs.p50.toFixed(2)} ms, increment p50 ${r.coldDigestIncrementMs.p50.toFixed(2)} ms (budget ≤10) · hot reuse p50 ${r.hotReuseDigestMs.p50.toFixed(2)} ms`)
  }
  if (c) {
    console.log(`512 KiB chunk digest: p50 ${c.chunkDigestMs.p50.toFixed(3)} ms (budget ≤2) · prompt p50 ${c.promptDigestsMs.p50.toFixed(3)} ms`)
  }
  for (const row of sizes) {
    console.log(`size ${row.bytes} B: p50 ${row.p50Ms.toFixed(3)} ms${row.throughputMiBPerSec === null ? '' : ` · ${row.throughputMiBPerSec.toFixed(1)} MiB/s`}`)
  }
  if (stress) {
    console.log(`stress fixture cold digest: p50 ${stress.coldDigestMs.p50.toFixed(2)} ms · RSS ${stress.rssBeforeMiB.toFixed(1)} → ${stress.rssAfterMiB.toFixed(1)} MiB`)
  }
  console.log(`checks: ${failed.length === 0 ? 'PASS' : `FAIL (${failed.join(', ')})`} · errors=${errors.length}`)
  for (const error of errors) console.error(`error [${error.phase}]: ${error.message}`)
}
if (failed.length > 0) process.exitCode = 1
