#!/usr/bin/env node
/**
 * Independent read-face benchmark (issue #250 / #255).
 *
 * Not part of `pnpm run check`. Records the reference fixture (50 agents ×
 * 8 KiB + 50 models × 4 KiB) and stress fixture (1,000 agents × 1 KiB + one
 * model × 8 MiB): same-generation warm manifest serialization + BLAKE3 cost
 * against the baseline projection read path, direct handler / dispatcher
 * 200-vs-304 totals and body bytes, and real HTTP TTFB / total / body bytes.
 * Measurements are interleaved over at least five rounds after warm-up.
 *
 * Usage: node scripts/bench-read.mjs [--json]
 */
import { createServer } from 'node:http'
import { cpus, freemem, loadavg, release, totalmem } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

import { createInMemoryControlCore } from '../test/support/memory.ts'
import { createControlHandler } from '../src/control/index.ts'
import {
  manifestTokenOfPromptLineage,
  manifestTokenOfRegistryView,
  manifestTokenOfState,
  promptEntryEtagMap,
} from '../src/control/read-manifest.ts'
import { dispatchControlRequest } from '../src/dsh/host/wire.ts'
import { handleControlRequest } from '../src/dsh/host/ui-host.ts'

const ROUNDS = 5
const MIB = 1024 * 1024
const PROJECT = '/bench-read-proj'
const HOME = '/bench-read-home'
const AGENTS_DIR = join(PROJECT, '.dsh', 'agents')
const REGISTRY = join(AGENTS_DIR, 'registry.yaml')
const QUERY = { space: 'merged', kind: 'model' }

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

function makeSafeText(length, seed) {
  const pattern = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 '
  if (length === 0) return ''
  const rotated = pattern.slice(seed % pattern.length) + pattern.slice(0, seed % pattern.length)
  return rotated.repeat(Math.ceil(length / rotated.length)).slice(0, length)
}

function buildFixture(kind) {
  const spec = kind === 'reference'
    ? { agents: 50, agentBytes: 8 * 1024, models: 50, modelBytes: 4 * 1024 }
    : { agents: 1000, agentBytes: 1024, models: 1, modelBytes: 8 * MIB }
  const files = { [join(PROJECT, '.git')]: '' }
  for (let index = 0; index < spec.agents; index += 1) {
    const name = `agent-${index}`
    const body = makeSafeText(spec.agentBytes, index)
    files[join(AGENTS_DIR, name, `${name}.agent.md`)] = [
      '---',
      `name: ${name}`,
      'modelOrder: [model-0]',
      '---',
      body,
    ].join('\n')
  }
  const registry = ['models:']
  for (let index = 0; index < spec.models; index += 1) {
    const prompt = makeSafeText(spec.modelBytes, 100 + index)
    registry.push(
      `  model-${index}:`,
      '    provider: bench',
      `    model: model-${index}`,
      `    sysPrompt: "${prompt}"`,
    )
  }
  registry.push('aliases:', '  default: [model-0]')
  files[REGISTRY] = registry.join('\n')
  const core = createInMemoryControlCore({ projectRoot: PROJECT, dshHome: HOME, files })
  return { spec, core }
}

function timed(fn) {
  const start = performance.now()
  const value = fn()
  return { ms: performance.now() - start, value }
}

async function timedAsync(fn) {
  const start = performance.now()
  const value = await fn()
  return { ms: performance.now() - start, value }
}

async function measureFaces(core, handler) {
  const snapshot = await core.snapshot({ cwd: PROJECT })
  const entryEtags = promptEntryEtagMap(snapshot.models)
  const stateRead = await handler.state(PROJECT)
  const stateValue = stateRead.value

  const samples = {
    state: { baseline: [], manifest: [], handler: [] },
    registryView: { baseline: [], manifest: [], handler: [] },
    promptLineage: { baseline: [], manifest: [], handler: [] },
  }
  // Warm-up, excluded.
  await core.registryView(QUERY, { cwd: PROJECT })
  await handler.registryView(QUERY, PROJECT)
  await core.promptLineage({ cwd: PROJECT })
  await handler.promptLineage(PROJECT)
  await handler.state(PROJECT)

  for (let round = 0; round < ROUNDS; round += 1) {
    // State: baseline is the scope-only payload (no projection work), so the
    // manifest serialization + BLAKE3 is measured directly.
    const stateManifest = timed(() => manifestTokenOfState(stateValue))
    const stateHandler = await timedAsync(() => handler.state(PROJECT))
    samples.state.manifest.push(stateManifest.ms)
    samples.state.baseline.push(0)
    samples.state.handler.push(stateHandler.ms)

    const viewBaseline = await timedAsync(() => core.registryView(QUERY, { cwd: PROJECT }))
    const viewManifest = timed(() => manifestTokenOfRegistryView(viewBaseline.value))
    const viewHandler = await timedAsync(() => handler.registryView(QUERY, PROJECT))
    samples.registryView.baseline.push(viewBaseline.ms)
    samples.registryView.manifest.push(viewManifest.ms)
    samples.registryView.handler.push(viewHandler.ms)

    const lineageBaseline = await timedAsync(() => core.promptLineage({ cwd: PROJECT }))
    const lineageManifest = timed(() => manifestTokenOfPromptLineage(lineageBaseline.value, entryEtags))
    const lineageHandler = await timedAsync(() => handler.promptLineage(PROJECT))
    samples.promptLineage.baseline.push(lineageBaseline.ms)
    samples.promptLineage.manifest.push(lineageManifest.ms)
    samples.promptLineage.handler.push(lineageHandler.ms)
  }

  const faces = {}
  for (const [face, series] of Object.entries(samples)) {
    const baseline = summary(series.baseline)
    const manifest = summary(series.manifest)
    const handler = summary(series.handler)
    const budgetMs = Math.max(5, baseline.p50 * 0.1)
    faces[face] = {
      baselineReadMs: baseline,
      manifestIncrementalMs: manifest,
      handlerReadMs: handler,
      budgetMs,
      budgetPass: manifest.p50 <= budgetMs,
    }
  }
  return { snapshot, faces }
}

const ROUTES = [
  { face: 'state', pathname: '/agent-atelier/state', search: { cwd: PROJECT }, read: (handler) => handler.state(PROJECT) },
  { face: 'registryView', pathname: '/agent-atelier/registry-view', search: { ...QUERY, cwd: PROJECT }, read: (handler) => handler.registryView(QUERY, PROJECT) },
  { face: 'promptLineage', pathname: '/agent-atelier/prompt-lineage', search: { cwd: PROJECT }, read: (handler) => handler.promptLineage(PROJECT) },
]

function searchOf(query) {
  return new URLSearchParams(query)
}

function bodyBytesOf(result) {
  if (result.text !== undefined) return Buffer.byteLength(result.text, 'utf8')
  if (result.body === undefined) return 0
  return Buffer.byteLength(JSON.stringify(result.body), 'utf8')
}

async function measureDirect(core, handler) {
  const out = {}
  for (const route of ROUTES) {
    const fresh = await dispatchControlRequest({
      control: core, handler, method: 'GET', pathname: route.pathname,
      search: searchOf(route.search), headers: {}, bodyText: null, scanId: 1,
    })
    const etag = fresh.headers?.etag ?? ''
    const samples200 = []
    const samples304 = []
    const bodyBytes200 = bodyBytesOf(fresh)
    for (let round = 0; round < ROUNDS; round += 1) {
      samples200.push((await timedAsync(() => dispatchControlRequest({
        control: core, handler, method: 'GET', pathname: route.pathname,
        search: searchOf(route.search), headers: {}, bodyText: null, scanId: 1,
      }))).ms)
      samples304.push((await timedAsync(() => dispatchControlRequest({
        control: core, handler, method: 'GET', pathname: route.pathname,
        search: searchOf(route.search), headers: { 'if-none-match': etag }, bodyText: null, scanId: 1,
      }))).ms)
    }
    const cached = await dispatchControlRequest({
      control: core, handler, method: 'GET', pathname: route.pathname,
      search: searchOf(route.search), headers: { 'if-none-match': etag }, bodyText: null, scanId: 1,
    })
    out[route.face] = {
      handlerReadMs: (await timedAsync(() => route.read(handler))).ms,
      status200: { totalMs: summary(samples200), bodyBytes: bodyBytes200, etag },
      status304: {
        totalMs: summary(samples304),
        bodyBytes: bodyBytesOf(cached),
        status: cached.status,
        etag: cached.headers?.etag ?? null,
        cacheControl: cached.headers?.['cache-control'] ?? null,
      },
    }
  }
  return out
}

async function measureHttp(core, handler) {
  const server = createServer((req, res) => {
    void handleControlRequest(req, res, { control: core, handler, nextScanId: () => 1 })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const origin = `http://127.0.0.1:${address.port}`
  try {
    const out = {}
    const routes = [
      ...ROUTES,
      {
        face: 'chunk',
        pathname: '/agent-atelier/models/model-0/chunks/0',
        search: { cwd: PROJECT },
      },
    ]
    for (const route of routes) {
      const url = `${origin}${route.pathname}?${searchOf(route.search).toString()}`
      const fresh = await fetch(url)
      const freshBody = await fresh.arrayBuffer()
      const etag = fresh.headers.get('etag') ?? ''
      const ttfb200 = []
      const total200 = []
      const ttfb304 = []
      const total304 = []
      const bytes200 = []
      const bytes304 = []
      for (let round = 0; round < ROUNDS; round += 1) {
        const start200 = performance.now()
        const response200 = await fetch(url)
        const ttfb = performance.now() - start200
        const body200 = await response200.arrayBuffer()
        ttfb200.push(ttfb)
        total200.push(performance.now() - start200)
        bytes200.push(body200.byteLength)
        const start304 = performance.now()
        const response304 = await fetch(url, { headers: { 'if-none-match': etag } })
        const ttfb304Value = performance.now() - start304
        const body304 = await response304.arrayBuffer()
        ttfb304.push(ttfb304Value)
        total304.push(performance.now() - start304)
        bytes304.push(body304.byteLength)
        if (response200.status !== 200) recordError(`http ${route.face} 200`, new Error(`status ${response200.status}`))
        if (response304.status !== 304) recordError(`http ${route.face} 304`, new Error(`status ${response304.status}`))
      }
      out[route.face] = {
        status200: {
          status: fresh.status,
          ttfbMs: summary(ttfb200),
          totalMs: summary(total200),
          bodyBytes: summary(bytes200),
          initialBodyBytes: freshBody.byteLength,
        },
        status304: {
          ttfbMs: summary(ttfb304),
          totalMs: summary(total304),
          bodyBytes: summary(bytes304),
        },
        etag,
        cacheControl: fresh.headers.get('cache-control'),
      }
    }
    return out
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error === undefined ? resolve() : reject(error)))
  }
}

async function measureFixture(kind) {
  const { spec, core } = buildFixture(kind)
  const warmStart = performance.now()
  await core.snapshot({ cwd: PROJECT })
  const warmGenerationMs = performance.now() - warmStart
  const handler = createControlHandler({ core })
  const { faces } = await measureFaces(core, handler)
  const direct = await measureDirect(core, handler)
  const http = await measureHttp(core, handler)
  return { spec, warmGenerationMs, faces, direct, http }
}

const measurement = {
  tool: 'scripts/bench-read.mjs',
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
  },
  fixtures: {
    reference: { agents: 50, agentBytes: 8 * 1024, models: 50, modelBytes: 4 * 1024 },
    stress: { agents: 1000, agentBytes: 1024, models: 1, modelBytes: 8 * MIB },
  },
  rounds: ROUNDS,
  warmupExcluded: true,
}

try {
  measurement.reference = await measureFixture('reference')
  measurement.stress = await measureFixture('stress')
} catch (error) {
  recordError('measurement', error)
}

const budgets = { manifestIncrementalBudgetMs: 'max(5 ms, baselineReadMs.p50 * 0.1)' }
const checks = {
  noErrors: errors.length === 0,
}
for (const fixture of ['reference', 'stress']) {
  const measured = measurement[fixture]
  if (measured === undefined) {
    checks[`${fixture}Measured`] = false
    continue
  }
  for (const [face, stats] of Object.entries(measured.faces)) {
    checks[`${fixture}.${face}.manifestBudget`] = stats.budgetPass
  }
  for (const [face, stats] of Object.entries(measured.http)) {
    checks[`${fixture}.http.${face}.status200`] = stats.status200.status === 200
    checks[`${fixture}.http.${face}.status304`] = stats.status304.totalMs.p50 > 0 && stats.status304.bodyBytes.max === 0
  }
  for (const [face, stats] of Object.entries(measured.direct)) {
    checks[`${fixture}.direct.${face}.304`] = stats.status304.status === 304 && stats.status304.bodyBytes === 0
  }
}

const evidence = { measurement, budgets, checks, errors }
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name)
console.error(`bench-read: errors=${errors.length} failed=${failed.length === 0 ? 'none' : failed.join(',')}`)
if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
} else {
  for (const fixture of ['reference', 'stress']) {
    const measured = measurement[fixture]
    if (measured === undefined) continue
    console.log(`[${fixture}] warm generation ${measured.warmGenerationMs.toFixed(2)} ms`)
    for (const [face, stats] of Object.entries(measured.faces)) {
      console.log(`  ${face}: baseline p50 ${stats.baselineReadMs.p50.toFixed(3)} ms · manifest p50 ${stats.manifestIncrementalMs.p50.toFixed(3)} ms · handler p50 ${stats.handlerReadMs.p50.toFixed(3)} ms · budget ${stats.budgetMs.toFixed(2)} ms`,
        stats.budgetPass ? 'PASS' : 'FAIL')
    }
  }
  console.log(`checks: ${failed.length === 0 ? 'all passed' : `failed ${failed.join(', ')}`}`)
}
process.exitCode = failed.length === 0 ? 0 : 1
