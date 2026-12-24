#!/usr/bin/env node
/**
 * Isolated DeepSeek Harness verification host.
 *
 * `up` starts a real host against a fresh temporary DSH_HOME / DSH_AGENTS_HOME,
 * an independent profile, a temporary workspace and an idle loopback port;
 * `doctor` is the read-only gate that answers "is this instance worth driving";
 * `cleanup` terminates only the recorded process, preserves evidence, then
 * removes temporary data; `smoke` runs the whole loop once.
 *
 * The module is dependency-injected so tests can cover every decision and
 * failure branch without starting a host. No command ever touches the
 * maintainer's real DSH home or a released repository state.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { connect as netConnect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const REPO_ROOT = resolve(dirname(SCRIPT_PATH), '..')
const PROBE_AGENT_TEXT = [
  '---',
  'name: probe',
  'description: Isolated verify-host probe agent.',
  'modelOrder: [dsh-default]',
  '---',
  'You are the isolated verify-host probe agent.',
  '',
].join('\n')

export const EXIT = Object.freeze({ ok: 0, failure: 1, usage: 2 })
export const DEFAULT_PROFILE = 'atelier-verify'
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_TIMEOUT_MS = 30000
export const DEFAULT_INTERVAL_MS = 250
const KILL_TIMEOUT_MS = 5000
const PORT_RELEASE_TIMEOUT_MS = 3000
const EVIDENCE_FILES = ['doctor.json', 'state.json', 'workspace-snapshot.json', 'host.log']
const BUILD_INPUTS = [
  'src',
  'package.json',
  'tsconfig.build.json',
  'cordis.patch.yml',
  'scripts/build-client.ts',
  'scripts/vite-client.config.ts',
  'scripts/client-build',
  'scripts/platform-runtime.mjs',
  'scripts/jsx-runtime.ts',
]
const COMMAND_OPTIONS = {
  up: new Set(['state', 'workspace', 'evidence', 'profile', 'host', 'port', 'timeoutMs', 'intervalMs', 'build', 'probe', 'json', 'bundleRoot']),
  doctor: new Set(['state', 'json']),
  cleanup: new Set(['state', 'evidence', 'expectPid', 'json']),
  smoke: new Set(['state', 'evidence', 'profile', 'host', 'port', 'timeoutMs', 'intervalMs', 'build', 'json', 'bundleRoot']),
}

export class UsageError extends Error {
  constructor(message) {
    super(message)
    this.name = 'UsageError'
  }
}

const FLAG_KEYS = { build: 'build', probe: 'probe', json: 'json' }
const VALUE_KEYS = {
  state: 'state',
  workspace: 'workspace',
  evidence: 'evidence',
  profile: 'profile',
  host: 'host',
  port: 'port',
  'timeout-ms': 'timeoutMs',
  'interval-ms': 'intervalMs',
  'expect-pid': 'expectPid',
  'bundle-root': 'bundleRoot',
}
const NUMBER_KEYS = new Set(['port', 'timeoutMs', 'intervalMs', 'expectPid'])

/** Parse argv into { command, options } or throw UsageError. */
export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) throw new UsageError('missing command: up | doctor | cleanup | smoke')
  const [command, ...rest] = argv
  if (command === '-h' || command === '--help' || command === 'help') return { command: 'help', options: {} }
  if (!Object.hasOwn(COMMAND_OPTIONS, command)) throw new UsageError(`unknown command: ${command}`)
  const allowed = COMMAND_OPTIONS[command]
  const options = {}
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index]
    if (arg === '-h' || arg === '--help') return { command: 'help', options: { topic: command } }
    if (!arg.startsWith('--')) throw new UsageError(`unexpected argument: ${arg}`)
    let key = arg.slice(2)
    let value
    const equals = key.indexOf('=')
    if (equals !== -1) {
      value = key.slice(equals + 1)
      key = key.slice(0, equals)
    }
    if (Object.hasOwn(FLAG_KEYS, key)) {
      if (value !== undefined) throw new UsageError(`--${key} does not take a value`)
      options[FLAG_KEYS[key]] = true
      continue
    }
    if (!Object.hasOwn(VALUE_KEYS, key)) throw new UsageError(`unknown option: --${key}`)
    if (value === undefined) {
      index += 1
      value = rest[index]
      if (value === undefined || value.startsWith('--')) throw new UsageError(`--${key} needs a value`)
    }
    const name = VALUE_KEYS[key]
    if (!allowed.has(name)) throw new UsageError(`--${key} is not valid for ${command}`)
    options[name] = NUMBER_KEYS.has(name) ? parseInteger(key, value) : value
  }
  for (const name of Object.keys(options)) {
    if (!allowed.has(name)) throw new UsageError(`--${name} is not valid for ${command}`)
  }
  if (options.port !== undefined && (options.port < 0 || options.port > 65535)) throw new UsageError('--port must be between 0 and 65535')
  return { command, options }
}

function parseInteger(name, raw) {
  if (!/^[0-9]+$/u.test(raw)) throw new UsageError(`--${name} must be a non-negative integer`)
  return Number(raw)
}

export function helpText() {
  return [
    'Usage: node scripts/verify-host.mjs <command> [options]',
    '',
    'Commands:',
    '  up        Create a fresh temp DSH_HOME, profile and workspace, install this checkout,',
    '            start an isolated host, and wait for doctor readiness.',
    '  doctor    Read-only check that the recorded instance is alive, owned and on our workspace.',
    '  cleanup   Stop only the recorded process tree, preserve evidence, then remove temp data.',
    '  smoke     Run up -> doctor -> probe read -> cleanup preserving evidence, print PASS/FAIL.',
    '',
    'Common options:',
    '  --state <file>       Instance metadata path (default: <tmpdir>/atelier-verify-state/instance.json)',
    '  --json               Print a machine-readable result',
    '',
    'up options:',
    '  --workspace <dir>    Use an existing workspace (default: fresh temp workspace under the run root)',
    '  --evidence <dir>     Evidence directory preserved by cleanup (default: per-instance under tmpdir)',
    '  --profile <name>     Custom profile name (default: atelier-verify)',
    '  --host <addr>        Loopback bind address (default: 127.0.0.1)',
    '  --port <n>           Listen port; 0 or omitted picks an idle port',
    '  --timeout-ms <n>     Readiness timeout (default: 30000)',
    '  --interval-ms <n>    Readiness poll interval (default: 250)',
    '  --build              Run pnpm run build when lib/ is missing or older than src/',
    '  --probe              Seed .dsh/agents/probe/probe.agent.md before launch',
    '  --bundle-root <dir>  Checkout whose lib/ is installed (default: this repository)',
    '',
    'doctor options:',
    '  --state <file>       Instance metadata path',
    '',
    'cleanup options:',
    '  --state <file>       Instance metadata path',
    '  --evidence <dir>     Override the preserved evidence directory',
    '  --expect-pid <n>     Refuse unless the metadata pid equals this value',
    '',
    'smoke options:',
    '  --state <file>, --evidence <dir>, --profile, --host, --port, --timeout-ms, --interval-ms,',
    '  --build, --bundle-root, --json',
    '',
    'The host runs under a fresh temp DSH_HOME (and DSH_AGENTS_HOME), never the real one.',
    'lib/ must be built (pnpm run build) before up installs this checkout.',
  ].join('\n')
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

function realListFiles(root) {
  const out = []
  const walk = (dir, prefix) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (entry.isDirectory()) walk(join(dir, entry.name), rel)
      else if (entry.isFile()) out.push(rel)
    }
  }
  walk(root, '')
  return out
}

function realStat(path) {
  try {
    const value = statSync(path)
    return { mtimeMs: value.mtimeMs, size: value.size, isDirectory: value.isDirectory() }
  } catch {
    return null
  }
}

function openPort(host, port, timeoutMs = 400) {
  return new Promise((resolvePort) => {
    const socket = netConnect({ host, port })
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolvePort(value)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

function freePort(host) {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, host, () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => resolvePort(port))
    })
  })
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error && error.code === 'EPERM'
  }
}

function processToken(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    const close = stat.lastIndexOf(')')
    if (close === -1) return null
    const fields = stat.slice(close + 2).trim().split(/\s+/u)
    // Field 22 overall (starttime) is index 19 after comm.
    return fields[19] ?? null
  } catch {
    return null
  }
}

function signalProcess(pid, pgid, signal) {
  const group = Number.isInteger(pgid) && pgid > 0 && pgid === pid
  try {
    process.kill(group ? -pgid : pid, signal)
  } catch (error) {
    if (error && error.code === 'ESRCH') return
    if (group && error && (error.code === 'EPERM' || error.code === 'ENOSYS')) {
      process.kill(pid, signal)
      return
    }
    throw error
  }
}

function realRunCommand(spec) {
  return new Promise((resolveCommand, reject) => {
    let stdout = ''
    let stderr = ''
    let child
    try {
      child = nodeSpawn(spec.command, spec.args ?? [], {
        cwd: spec.cwd,
        env: spec.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(error)
      return
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => { stdout += chunk })
    child.stderr?.on('data', (chunk) => { stderr += chunk })
    child.once('error', reject)
    child.once('close', (code, signal) => resolveCommand({ code: code ?? 1, signal, stdout, stderr }))
  })
}

async function realSpawnHost(spec) {
  mkdirSync(dirname(spec.logPath), { recursive: true })
  const child = nodeSpawn(spec.command, spec.args ?? [], {
    cwd: spec.cwd,
    env: spec.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  const append = (chunk) => {
    try {
      const existing = existsSync(spec.logPath) ? readFileSync(spec.logPath, 'utf8') : ''
      writeFileSync(spec.logPath, existing + chunk)
    } catch {
      // The host log is evidence; a failed append must not crash the child.
    }
  }
  child.stdout?.on('data', append)
  child.stderr?.on('data', append)
  await new Promise((resolveSpawn, reject) => {
    child.once('spawn', resolveSpawn)
    child.once('error', reject)
  })
  child.unref()
  return { pid: child.pid }
}

async function realFetchRaw(url, options = {}) {
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: options.headers ?? {},
    redirect: options.redirect ?? 'manual',
    signal: options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined,
  })
  const text = await response.text()
  const headers = {}
  for (const [key, value] of response.headers.entries()) headers[key.toLowerCase()] = value
  const setCookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : []
  if (setCookies.length > 0) headers['set-cookie'] = setCookies
  return { status: response.status, headers, setCookies, text }
}

/** Real filesystem / process / network dependencies; tests override fields. */
export function createDeps(overrides = {}) {
  const deps = {
    repoRoot: REPO_ROOT,
    bundleRoot: REPO_ROOT,
    tmpdir: () => tmpdir(),
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    env: process.env,
    dshBin: process.env.DSH_BIN || 'dsh',
    mkdtemp: (prefix) => mkdtempSync(prefix),
    exists: (path) => existsSync(path),
    stat: (path) => realStat(path),
    readFile: (path) => readFileSync(path),
    writeFile: (path, data, options) => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, data, options)
    },
    mkdirp: (path) => mkdirSync(path, { recursive: true }),
    rmrf: (path) => rmSync(path, { recursive: true, force: true }),
    copyFile: (source, destination) => {
      mkdirSync(dirname(destination), { recursive: true })
      copyFileSync(source, destination)
    },
    rename: (source, destination) => {
      mkdirSync(dirname(destination), { recursive: true })
      renameSync(source, destination)
    },
    listFiles: (root) => realListFiles(root),
    runCommand: (spec) => realRunCommand(spec),
    spawnHost: (spec) => realSpawnHost(spec),
    fetchRaw: (url, options) => realFetchRaw(url, options),
    isProcessAlive: (pid) => isAlive(pid),
    readProcessToken: (pid) => processToken(pid),
    killProcess: (pid, pgid, signal) => signalProcess(pid, pgid, signal),
    isPortOpen: (host, port) => openPort(host, port),
    getFreePort: (host) => freePort(host),
    checkBuild: (root) => inspectBuild(root, deps),
  }
  return { ...deps, ...overrides }
}

function readText(path, deps) {
  return deps.readFile(path).toString('utf8')
}

function writeJson(path, value, deps, mode = 0o600) {
  deps.mkdirp(dirname(path))
  const temp = `${path}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`
  deps.writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode })
  deps.rename(temp, path)
}

function statePathFor(options, deps) {
  return resolve(options.state ?? join(deps.tmpdir(), 'atelier-verify-state', 'instance.json'))
}

function instanceEnv(instance, deps) {
  const base = { ...(deps.env ?? process.env) }
  base.DSH_HOME = instance.dshHome
  base.DSH_AGENTS_HOME = join(instance.runRoot, 'agents-home')
  return base
}

function assertSafeTempDir(path, deps, label) {
  const resolved = resolve(path)
  const root = resolve(deps.tmpdir())
  const rel = relative(root, resolved)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`refusing to remove ${label} outside the temp directory: ${resolved}`)
  }
  return resolved
}

/** Collect lib file stats and compare against key source inputs. */
export function inspectBuild(root, deps = createDeps()) {
  const libRoot = join(root, 'lib')
  const libFiles = deps.listFiles(libRoot)
  if (!libFiles.includes('index.js')) {
    return { missing: true, stale: false, buildId: null, newestInput: null, oldestOutput: null }
  }
  const hash = createHash('sha256')
  let oldestOutput = Infinity
  for (const file of [...libFiles].sort()) {
    const info = deps.stat(join(libRoot, file))
    if (info === null) continue
    oldestOutput = Math.min(oldestOutput, info.mtimeMs)
    hash.update(`${file}:${info.size}:${info.mtimeMs}\n`)
  }
  let newestInput = 0
  for (const input of BUILD_INPUTS) {
    const abs = join(root, input)
    const info = deps.stat(abs)
    if (info === null) continue
    if (info.isDirectory) {
      for (const file of deps.listFiles(abs)) {
        const child = deps.stat(join(abs, file))
        if (child !== null) newestInput = Math.max(newestInput, child.mtimeMs)
      }
    } else {
      newestInput = Math.max(newestInput, info.mtimeMs)
    }
  }
  return {
    missing: false,
    stale: oldestOutput === Infinity || newestInput > oldestOutput,
    buildId: hash.digest('hex').slice(0, 16),
    newestInput,
    oldestOutput: oldestOutput === Infinity ? null : oldestOutput,
  }
}

/** Extract the token-bearing entry URL printed by `dsh web` from a log. */
export function extractEntryUrl(text) {
  if (typeof text !== 'string') return null
  const matches = text.match(/https?:\/\/[^\s"'<>]+/gu) ?? []
  for (const candidate of matches) {
    try {
      const url = new URL(candidate)
      if (url.searchParams.has('token')) return candidate
    } catch {
      // keep looking
    }
  }
  return null
}

/** Take the first name=value pair from a Set-Cookie header array/string. */
export function extractCookie(setCookies) {
  const list = Array.isArray(setCookies) ? setCookies : setCookies === undefined ? [] : [setCookies]
  for (const line of list) {
    if (typeof line !== 'string') continue
    const pair = line.split(';')[0]?.trim()
    if (pair && pair.includes('=')) return pair
  }
  return null
}

function stateUrl(instance, path) {
  return `${instance.baseUrl}${path}`
}

async function waitForEntryUrl(instance, deadline, intervalMs, deps) {
  while (true) {
    try {
      const text = deps.exists(instance.logPath) ? readText(instance.logPath, deps) : ''
      const url = extractEntryUrl(text)
      if (url !== null) return url
    } catch {
      // keep polling until the deadline
    }
    if (deps.now() >= deadline) return null
    await deps.sleep(intervalMs)
  }
}

async function acquireCookie(instance, entryUrl, deps) {
  const response = await deps.fetchRaw(entryUrl, { redirect: 'manual', timeoutMs: 5000 })
  const cookie = extractCookie(response.setCookies ?? response.headers?.['set-cookie'])
  if (cookie === null) {
    throw new Error(`token exchange returned status ${response.status} without a session cookie`)
  }
  return cookie
}

async function probeState(instance, deps) {
  return deps.fetchRaw(stateUrl(instance, `/agent-atelier/state?cwd=${encodeURIComponent(instance.workspace)}`), {
    headers: instance.cookie ? { cookie: instance.cookie } : {},
    redirect: 'manual',
    timeoutMs: 4000,
  })
}

function isStateShape(body, workspace) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false
  if (body.cwd !== workspace) return false
  if (!Number.isFinite(body.scanId)) return false
  const snapshot = body.snapshot
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false
  if (!Array.isArray(snapshot.agents) || !Array.isArray(snapshot.models) || !Array.isArray(snapshot.aliases)) return false
  const scope = snapshot.scope
  if (scope === null || typeof scope !== 'object' || Array.isArray(scope)) return false
  return scope.cwd === workspace
}

/**
 * Read-only instance check. Every condition must hold: recorded process alive
 * and same start token, port responsive, authenticated state route returns 200
 * with the expected shape, echoed cwd matches the isolated workspace, and the
 * built lib / dsh version still match the launch record.
 */
export async function checkInstance(instance, deps = createDeps()) {
  const checks = []
  const add = (id, ok, detail) => { checks.push({ id, ok, detail }) }
  let alive = false
  try {
    alive = deps.isProcessAlive(instance.pid)
  } catch {
    alive = false
  }
  let tokenNow = null
  if (alive) {
    try {
      tokenNow = deps.readProcessToken(instance.pid)
    } catch {
      tokenNow = null
    }
  }
  const tokenOk = instance.processToken == null || tokenNow === instance.processToken
  add('process', alive && tokenOk, alive
    ? (tokenOk ? `pid ${instance.pid} alive` : `pid ${instance.pid} start token changed (pid reused)`)
    : `pid ${instance.pid} is not running`)

  let portOpen = false
  try {
    portOpen = await deps.isPortOpen(instance.host, instance.port)
  } catch {
    portOpen = false
  }
  add('port', portOpen, portOpen ? `${instance.host}:${instance.port} accepts connections` : `${instance.host}:${instance.port} is not accepting connections`)

  let routeOk = false
  let cwdOk = false
  let routeDetail = 'state route not called'
  let stateResult = null
  try {
    const response = await probeState(instance, deps)
    stateResult = response
    if (response.status === 401 || response.status === 403) {
      routeDetail = `state route returned ${response.status}: authentication/ownership rejected`
    } else {
      let body
      try {
        body = JSON.parse(response.text)
      } catch {
        body = undefined
      }
      routeOk = response.status === 200 && isStateShape(body, instance.workspace)
      cwdOk = response.status === 200 && body !== undefined && body !== null && typeof body === 'object' && body.cwd === instance.workspace
      routeDetail = routeOk
        ? 'GET /agent-atelier/state returned 200 with expected JSON shape'
        : `state route returned ${response.status} with unexpected shape or a different workspace`
    }
  } catch (error) {
    routeDetail = `state request failed: ${error instanceof Error ? error.message : String(error)}`
  }
  add('state-route', routeOk, routeDetail)
  add('workspace-cwd', cwdOk, cwdOk
    ? `response cwd matches ${instance.workspace}`
    : `response cwd does not match isolated workspace ${instance.workspace}`)

  let buildOk = false
  let buildDetail = 'build not checked'
  if (instance.buildId && instance.bundleRoot) {
    try {
      const build = deps.checkBuild(instance.bundleRoot)
      buildOk = build.missing !== true && build.buildId === instance.buildId
      buildDetail = buildOk ? `build ${instance.buildId} matches` : `build id changed (expected ${instance.buildId}, got ${build.buildId ?? 'missing'})`
    } catch (error) {
      buildDetail = `build check failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  add('build', buildOk, buildDetail)

  let versionOk = false
  let versionDetail = 'version not checked'
  if (instance.dshVersion && instance.dshBin) {
    try {
      const result = await deps.runCommand({
        command: instance.dshBin,
        args: ['--version'],
        cwd: instance.workspace,
        env: instanceEnv(instance, deps),
      })
      versionOk = result.code === 0 && result.stdout.trim().includes(instance.dshVersion)
      versionDetail = versionOk ? `dsh version ${instance.dshVersion} matches` : `dsh version mismatch (expected ${instance.dshVersion}, got ${result.stdout.trim() || result.stderr.trim()})`
    } catch (error) {
      versionDetail = `version check failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  add('version', versionOk, versionDetail)

  const failures = checks.filter((check) => !check.ok).map((check) => `${check.id}: ${check.detail}`)
  return { ok: failures.length === 0, checks, failures, state: stateResult }
}

/** Load metadata from a state file; returns null when absent or unreadable. */
export function loadInstance(stateFile, deps = createDeps()) {
  try {
    if (!deps.exists(stateFile)) return null
    const parsed = JSON.parse(readText(stateFile, deps))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function statePath(options = {}, deps = createDeps()) {
  return statePathFor(options, deps)
}

function resultSummary(result) {
  if (result === null || typeof result !== 'object') return String(result)
  return JSON.stringify(result, null, 2)
}

/** Write evidence and verify the recorded files are present and non-empty. */
function verifyEvidenceFiles(evidenceDir, files, deps) {
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, missing: [], detail: 'no evidence files recorded' }
  }
  const missing = []
  for (const file of files) {
    const info = deps.stat(join(evidenceDir, file))
    if (info === null || info.isDirectory || info.size <= 0) missing.push(file)
  }
  return { ok: missing.length === 0, missing, detail: missing.length === 0 ? `${files.length} evidence files non-empty` : `evidence missing/empty: ${missing.join(', ')}` }
}

function workspaceSnapshot(instance, deps) {
  const files = deps.listFiles(instance.workspace)
  const entries = []
  for (const file of [...files].sort()) {
    const abs = join(instance.workspace, file)
    const info = deps.stat(abs)
    if (info === null) continue
    const buffer = deps.readFile(abs)
    const content = buffer.toString('utf8')
    const entry = {
      path: file,
      size: info.size,
      mtimeMs: info.mtimeMs,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    }
    if (buffer.length <= 65536 && !content.includes('\u0000')) entry.content = content
    entries.push(entry)
  }
  return { root: instance.workspace, capturedAt: new Date(deps.now()).toISOString(), files: entries }
}

async function captureEvidence(instance, evidenceDir, deps) {
  deps.mkdirp(evidenceDir)
  const doctorResult = await checkInstance(instance, deps)
  writeJson(join(evidenceDir, 'doctor.json'), doctorResult, deps)

  let stateEvidence
  try {
    const response = await probeState(instance, deps)
    let body
    try {
      body = JSON.parse(response.text)
    } catch {
      body = undefined
    }
    stateEvidence = { status: response.status, headers: response.headers, body, raw: response.text }
  } catch (error) {
    stateEvidence = { error: error instanceof Error ? error.message : String(error) }
  }
  writeJson(join(evidenceDir, 'state.json'), stateEvidence, deps)

  writeJson(join(evidenceDir, 'workspace-snapshot.json'), workspaceSnapshot(instance, deps), deps)

  const logPath = instance.logPath
  if (deps.exists(logPath)) {
    deps.copyFile(logPath, join(evidenceDir, 'host.log'))
  } else {
    deps.writeFile(join(evidenceDir, 'host.log'), `host log missing at ${logPath}\n`)
  }
  return doctorResult
}

async function waitForExit(instance, deps, timeoutMs) {
  const deadline = deps.now() + timeoutMs
  while (deps.isProcessAlive(instance.pid)) {
    if (deps.now() >= deadline) return false
    await deps.sleep(50)
  }
  return true
}

async function waitForPortRelease(instance, deps, timeoutMs) {
  const deadline = deps.now() + timeoutMs
  while (await deps.isPortOpen(instance.host, instance.port)) {
    if (deps.now() >= deadline) return false
    await deps.sleep(100)
  }
  return true
}

/**
 * Stop only the recorded process tree, preserve evidence, confirm evidence
 * survives, then delete temporary data. Idempotent after a completed cleanup.
 */
export async function cleanup(rawOptions = {}, deps = createDeps()) {
  const stateFile = statePathFor(rawOptions, deps)
  const instance = loadInstance(stateFile, deps)
  if (instance === null) {
    return { ok: false, error: `no instance metadata at ${stateFile}; refusing to guess a process to stop` }
  }
  if (!Number.isInteger(instance.pid) || instance.pid <= 0) {
    return { ok: false, error: 'instance metadata has no valid pid; refusing cleanup' }
  }
  if (rawOptions.expectPid !== undefined && rawOptions.expectPid !== instance.pid) {
    return { ok: false, error: `pid mismatch: metadata pid is ${instance.pid}, expected ${rawOptions.expectPid}; refusing cleanup` }
  }
  const evidenceDir = resolve(rawOptions.evidence ?? instance.evidenceDir ?? join(deps.tmpdir(), 'atelier-verify-evidence', instance.instanceId))

  if (instance.cleaned === true) {
    const verified = verifyEvidenceFiles(instance.evidenceDir ?? evidenceDir, instance.evidenceFiles ?? EVIDENCE_FILES, deps)
    return verified.ok
      ? { ok: true, alreadyCleaned: true, evidenceDir: instance.evidenceDir ?? evidenceDir, evidenceFiles: instance.evidenceFiles ?? EVIDENCE_FILES }
      : { ok: false, alreadyCleaned: true, evidenceDir: instance.evidenceDir ?? evidenceDir, error: `already cleaned but evidence check failed: ${verified.detail}` }
  }

  const alive = deps.isProcessAlive(instance.pid)
  if (alive) {
    const currentToken = deps.readProcessToken(instance.pid)
    if (instance.processToken && currentToken !== null && currentToken !== instance.processToken) {
      return { ok: false, error: `pid ${instance.pid} start token changed; refusing to stop an unrelated process` }
    }
  }

  let doctorResult
  try {
    doctorResult = await captureEvidence(instance, evidenceDir, deps)
  } catch (error) {
    return { ok: false, error: `evidence capture failed; temporary data kept: ${error instanceof Error ? error.message : String(error)}` }
  }

  if (alive) {
    try {
      deps.killProcess(instance.pid, instance.pgid, 'SIGTERM')
      let exited = await waitForExit(instance, deps, KILL_TIMEOUT_MS)
      if (!exited) {
        deps.killProcess(instance.pid, instance.pgid, 'SIGKILL')
        exited = await waitForExit(instance, deps, KILL_TIMEOUT_MS)
      }
      if (!exited) {
        return { ok: false, error: `process ${instance.pid} did not exit; temporary data kept` }
      }
    } catch (error) {
      return { ok: false, error: `failed to stop process ${instance.pid}; temporary data kept: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  let portReleased = false
  try {
    portReleased = await waitForPortRelease(instance, deps, PORT_RELEASE_TIMEOUT_MS)
  } catch {
    portReleased = false
  }
  if (!portReleased) {
    return { ok: false, error: `port ${instance.host}:${instance.port} is still open; temporary data kept` }
  }

  // Final log copy happens after the process exits, so the tail is captured.
  try {
    if (deps.exists(instance.logPath)) deps.copyFile(instance.logPath, join(evidenceDir, 'host.log'))
  } catch (error) {
    return { ok: false, error: `evidence copy failed; temporary data kept: ${error instanceof Error ? error.message : String(error)}` }
  }
  const verifiedBefore = verifyEvidenceFiles(evidenceDir, EVIDENCE_FILES, deps)
  if (!verifiedBefore.ok) {
    return { ok: false, error: `evidence verification failed; temporary data kept: ${verifiedBefore.detail}` }
  }

  try {
    const dshHome = assertSafeTempDir(instance.dshHome, deps, 'DSH_HOME')
    const runRoot = assertSafeTempDir(instance.runRoot, deps, 'run root')
    if (deps.exists(dshHome)) deps.rmrf(dshHome)
    if (instance.workspaceCreated === true) {
      const workspace = assertSafeTempDir(instance.workspace, deps, 'workspace')
      if (deps.exists(workspace)) deps.rmrf(workspace)
    }
    if (deps.exists(runRoot)) deps.rmrf(runRoot)
  } catch (error) {
    return { ok: false, error: `temporary data removal failed: ${error instanceof Error ? error.message : String(error)}` }
  }

  const verifiedAfter = verifyEvidenceFiles(evidenceDir, EVIDENCE_FILES, deps)
  if (!verifiedAfter.ok) {
    return { ok: false, error: `evidence disappeared after cleanup: ${verifiedAfter.detail}` }
  }
  const updated = {
    ...instance,
    cleaned: true,
    cleanedAt: new Date(deps.now()).toISOString(),
    evidenceDir,
    evidenceFiles: [...EVIDENCE_FILES],
  }
  writeJson(stateFile, updated, deps)
  return { ok: true, alreadyCleaned: false, evidenceDir, evidenceFiles: [...EVIDENCE_FILES], doctor: doctorResult }
}

/** Read-only doctor entry point (loads metadata and calls checkInstance). */
export async function doctor(rawOptions = {}, deps = createDeps()) {
  const stateFile = statePathFor(rawOptions, deps)
  const instance = loadInstance(stateFile, deps)
  if (instance === null) return { ok: false, stateFile, checks: [], failures: [`state metadata not found: ${stateFile}`] }
  const result = await checkInstance(instance, deps)
  return { ...result, stateFile, instanceId: instance.instanceId }
}

/**
 * Start one isolated host. On any post-spawn failure (including readiness
 * timeout) the started process is stopped through cleanup before returning.
 */
export async function up(rawOptions = {}, deps = createDeps()) {
  const options = { ...rawOptions }
  const stateFile = statePathFor(options, deps)
  const host = options.host ?? DEFAULT_HOST
  const profile = options.profile ?? DEFAULT_PROFILE
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS
  const bundleRoot = resolve(options.bundleRoot ?? deps.bundleRoot ?? deps.repoRoot)
  const dshBin = deps.dshBin ?? process.env.DSH_BIN ?? 'dsh'

  const existing = loadInstance(stateFile, deps)
  if (existing !== null && existing.cleaned !== true && deps.isProcessAlive(existing.pid)) {
    return { ok: false, error: `state ${stateFile} already tracks a live instance (pid ${existing.pid}); clean it up first` }
  }

  let runRoot = null
  let dshHome = null
  let workspace = null
  let workspaceCreated = false
  let instance = null
  let started = false

  const removeRunRoot = () => {
    if (runRoot !== null) {
      try { deps.rmrf(runRoot) } catch { /* best effort before launch */ }
    }
  }

  try {
    runRoot = deps.mkdtemp(join(deps.tmpdir(), 'atelier-verify-'))
    const instanceId = basename(runRoot)
    dshHome = join(runRoot, 'dsh-home')
    deps.mkdirp(dshHome)
    deps.mkdirp(join(runRoot, 'agents-home'))
    if (options.workspace !== undefined) {
      workspace = resolve(options.workspace)
      deps.mkdirp(workspace)
    } else {
      workspace = join(runRoot, 'workspace')
      deps.mkdirp(join(workspace, '.dsh', 'agents'))
      workspaceCreated = true
    }
    const logPath = join(runRoot, 'host.log')
    const evidenceDir = resolve(options.evidence ?? join(deps.tmpdir(), 'atelier-verify-evidence', instanceId))

    let build = deps.checkBuild(bundleRoot)
    if (build.missing || build.stale) {
      if (options.build !== true) {
        removeRunRoot()
        return {
          ok: false,
          error: build.missing
            ? `lib/ is missing in ${bundleRoot}; run pnpm run build or pass --build`
            : `lib/ is older than source inputs in ${bundleRoot}; run pnpm run build or pass --build`,
          build,
        }
      }
      const env = { ...(deps.env ?? process.env), DSH_HOME: dshHome, DSH_AGENTS_HOME: join(runRoot, 'agents-home') }
      const built = await deps.runCommand({ command: 'pnpm', args: ['run', 'build'], cwd: bundleRoot, env })
      if (built.code !== 0) {
        removeRunRoot()
        return { ok: false, error: `pnpm run build failed (exit ${built.code}): ${(built.stderr || built.stdout).trim()}` }
      }
      build = deps.checkBuild(bundleRoot)
      if (build.missing || build.stale) {
        removeRunRoot()
        return { ok: false, error: 'build completed but lib/ is still missing or stale', build }
      }
    }

    const env = { ...(deps.env ?? process.env), DSH_HOME: dshHome, DSH_AGENTS_HOME: join(runRoot, 'agents-home') }
    const versionResult = await deps.runCommand({ command: dshBin, args: ['--version'], cwd: workspace, env })
    if (versionResult.code !== 0) {
      removeRunRoot()
      return { ok: false, error: `dsh --version failed (exit ${versionResult.code}): ${(versionResult.stderr || versionResult.stdout).trim()}` }
    }
    const dshVersion = versionResult.stdout.trim().split(/\s+/u).pop() ?? versionResult.stdout.trim()

    const initResult = await deps.runCommand({
      command: dshBin,
      args: ['--profile', profile, '--from-default-profile', 'web', '--dump-default-config'],
      cwd: workspace,
      env,
    })
    if (initResult.code !== 0) {
      removeRunRoot()
      return { ok: false, error: `profile initialization failed (exit ${initResult.code}): ${(initResult.stderr || initResult.stdout).trim()}` }
    }

    const installResult = await deps.runCommand({
      command: dshBin,
      args: ['plugin', '--profile', profile, 'add', bundleRoot, '--store-dir', join(runRoot, 'pnpm-store')],
      cwd: workspace,
      env,
    })
    if (installResult.code !== 0) {
      removeRunRoot()
      return { ok: false, error: `local bundle install failed (exit ${installResult.code}): ${(installResult.stderr || installResult.stdout).trim()}` }
    }
    deps.writeFile(join(runRoot, 'install.log'), `${initResult.stdout}\n${installResult.stdout}\n${installResult.stderr}\n`)

    let probePath = null
    if (options.probe === true) {
      const probeDir = join(workspace, '.dsh', 'agents', 'probe')
      deps.mkdirp(probeDir)
      probePath = join(probeDir, 'probe.agent.md')
      deps.writeFile(probePath, PROBE_AGENT_TEXT)
    }

    let port = options.port
    if (port === undefined || port === 0) port = await deps.getFreePort(host)
    const baseUrl = `http://${host}:${port}`
    const instanceIdValue = basename(runRoot)
    instance = {
      schemaVersion: 1,
      instanceId: instanceIdValue,
      pid: 0,
      pgid: 0,
      processToken: null,
      host,
      port,
      baseUrl,
      profile,
      dshHome,
      workspace,
      workspaceCreated,
      bundleRoot,
      runRoot,
      stateFile,
      evidenceDir,
      logPath,
      dshBin,
      dshVersion,
      buildId: build.buildId,
      startedAt: new Date(deps.now()).toISOString(),
      probePath,
      cleaned: false,
    }

    const handle = await deps.spawnHost({
      command: dshBin,
      args: ['--profile', profile, '--host', host, '--port', String(port), '--no-open'],
      cwd: workspace,
      env,
      logPath,
    })
    started = true
    instance.pid = handle.pid
    instance.pgid = handle.pgid ?? handle.pid
    instance.processToken = deps.readProcessToken(handle.pid)
    writeJson(stateFile, instance, deps)

    const deadline = deps.now() + timeoutMs
    const entryUrl = await waitForEntryUrl(instance, deadline, intervalMs, deps)
    if (entryUrl === null) {
      const cleanupResult = await cleanup({ state: stateFile, evidence: evidenceDir }, deps)
      return {
        ok: false,
        timedOut: true,
        error: `host did not print a token entry URL within ${timeoutMs}ms`,
        cleanup: cleanupResult,
        stateFile,
      }
    }
    instance.entryUrl = entryUrl
    try {
      instance.cookie = await acquireCookie(instance, entryUrl, deps)
    } catch (error) {
      const cleanupResult = await cleanup({ state: stateFile, evidence: evidenceDir }, deps)
      return {
        ok: false,
        timedOut: false,
        error: `token exchange failed: ${error instanceof Error ? error.message : String(error)}`,
        cleanup: cleanupResult,
        stateFile,
      }
    }
    writeJson(stateFile, instance, deps)

    let lastDoctor = null
    while (true) {
      lastDoctor = await checkInstance(instance, deps)
      if (lastDoctor.ok) break
      if (deps.now() >= deadline) {
        const cleanupResult = await cleanup({ state: stateFile, evidence: evidenceDir }, deps)
        return {
          ok: false,
          timedOut: true,
          error: `doctor did not pass within ${timeoutMs}ms: ${lastDoctor.failures.join('; ')}`,
          doctor: lastDoctor,
          cleanup: cleanupResult,
          stateFile,
        }
      }
      await deps.sleep(intervalMs)
    }
    writeJson(stateFile, instance, deps)
    return { ok: true, instance, doctor: lastDoctor, stateFile }
  } catch (error) {
    if (started && runRoot !== null) {
      // Persist whatever metadata we have; remove temp only if there is no instance.
      if (instance !== null) {
        try { writeJson(stateFile, instance, deps) } catch { /* keep original error */ }
        const cleanupResult = await cleanup({ state: stateFile }, deps)
        return { ok: false, error: error instanceof Error ? error.message : String(error), cleanup: cleanupResult, stateFile }
      }
    }
    removeRunRoot()
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Full offline-testable smoke loop: up -> doctor -> probe read -> cleanup. */
export async function smoke(rawOptions = {}, deps = createDeps()) {
  const options = { ...rawOptions }
  const stateFile = statePathFor(options, deps)
  let upResult
  try {
    upResult = await up({ ...options, probe: true, state: stateFile }, deps)
  } catch (error) {
    return { ok: false, verdict: 'FAIL', error: error instanceof Error ? error.message : String(error), evidenceDir: null }
  }
  if (!upResult.ok) {
    return {
      ok: false,
      verdict: 'FAIL',
      error: upResult.error,
      evidenceDir: upResult.instance?.evidenceDir ?? upResult.cleanup?.evidenceDir ?? null,
    }
  }
  const instance = upResult.instance
  let probeOk = false
  let probeDetail = 'probe read not attempted'
  try {
    const response = await probeState(instance, deps)
    const body = JSON.parse(response.text)
    const probeAgent = Array.isArray(body?.snapshot?.agents)
      ? body.snapshot.agents.find((agent) => agent?.agentName === 'probe')
      : undefined
    probeOk = response.status === 200 && probeAgent !== undefined && probeAgent.source === 'project-dsh'
    probeDetail = probeOk
      ? `probe agent found in project-dsh (path ${probeAgent.path})`
      : `probe agent missing or wrong source (status ${response.status})`
  } catch (error) {
    probeDetail = `probe read failed: ${error instanceof Error ? error.message : String(error)}`
  }

  const cleanupResult = await cleanup({ state: stateFile, evidence: instance.evidenceDir }, deps)
  if (!cleanupResult.ok) {
    return {
      ok: false,
      verdict: 'FAIL',
      error: `cleanup failed: ${cleanupResult.error}`,
      probe: { ok: probeOk, detail: probeDetail },
      cleanup: cleanupResult,
      evidenceDir: cleanupResult.evidenceDir ?? instance.evidenceDir,
    }
  }
  const evidenceDir = cleanupResult.evidenceDir
  try {
    deps.mkdirp(evidenceDir)
    writeJson(join(evidenceDir, 'smoke.json'), {
      verdict: probeOk ? 'PASS' : 'FAIL',
      probe: { ok: probeOk, detail: probeDetail },
      doctor: upResult.doctor,
      instanceId: instance.instanceId,
      workspace: instance.workspace,
      finishedAt: new Date(deps.now()).toISOString(),
    }, deps)
  } catch (error) {
    return {
      ok: false,
      verdict: 'FAIL',
      error: `smoke result write failed: ${error instanceof Error ? error.message : String(error)}`,
      probe: { ok: probeOk, detail: probeDetail },
      cleanup: cleanupResult,
      evidenceDir,
    }
  }
  const verified = verifyEvidenceFiles(evidenceDir, [...cleanupResult.evidenceFiles ?? EVIDENCE_FILES, 'smoke.json'], deps)
  if (!verified.ok || !probeOk) {
    return {
      ok: false,
      verdict: 'FAIL',
      error: verified.ok ? probeDetail : `evidence verification failed: ${verified.detail}`,
      probe: { ok: probeOk, detail: probeDetail },
      cleanup: cleanupResult,
      evidenceDir,
    }
  }
  return {
    ok: true,
    verdict: 'PASS',
    probe: { ok: true, detail: probeDetail },
    cleanup: cleanupResult,
    evidenceDir,
    instanceId: instance.instanceId,
  }
}

function printResult(command, result, options, deps) {
  if (options.json === true) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return
  }
  if (command === 'up') {
    if (result.ok) {
      process.stdout.write(`verify-host up: ready\n`)
      process.stdout.write(`instance: ${result.instance.instanceId} (pid ${result.instance.pid})\n`)
      process.stdout.write(`baseUrl: ${result.instance.baseUrl}\n`)
      process.stdout.write(`workspace: ${result.instance.workspace}\n`)
      process.stdout.write(`evidence: ${result.instance.evidenceDir}\n`)
      process.stdout.write(`state: ${result.stateFile}\n`)
    } else {
      process.stderr.write(`verify-host up: FAILED: ${result.error}\n`)
    }
    return
  }
  if (command === 'doctor') {
    for (const check of result.checks ?? []) {
      process.stdout.write(`${check.ok ? 'ok' : 'FAIL'} ${check.id}: ${check.detail}\n`)
    }
    if (result.ok) process.stdout.write('verify-host doctor: PASS\n')
    else {
      process.stderr.write(`verify-host doctor: FAIL\n`)
      for (const failure of result.failures ?? []) process.stderr.write(`  ${failure}\n`)
    }
    return
  }
  if (command === 'cleanup') {
    if (result.ok) {
      process.stdout.write(`verify-host cleanup: ${result.alreadyCleaned ? 'already clean' : 'clean'}\n`)
      process.stdout.write(`evidence: ${result.evidenceDir}\n`)
    } else {
      process.stderr.write(`verify-host cleanup: FAILED: ${result.error}\n`)
    }
    return
  }
  if (command === 'smoke') {
    if (result.evidenceDir) process.stdout.write(`evidence: ${result.evidenceDir}\n`)
    if (result.error) process.stderr.write(`verify-host smoke: ${result.error}\n`)
    process.stdout.write(`verify-host smoke: ${result.verdict}\n`)
  }
}

/** CLI entry: returns an exit code instead of calling process.exit. */
export async function main(argv, injectedDeps) {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`verify-host: ${error.message}\n\n${helpText()}\n`)
      return EXIT.usage
    }
    throw error
  }
  if (parsed.command === 'help') {
    process.stdout.write(`${helpText()}\n`)
    return EXIT.ok
  }
  const deps = injectedDeps ?? createDeps()
  const { command, options } = parsed
  try {
    let result
    if (command === 'up') result = await up(options, deps)
    else if (command === 'doctor') result = await doctor(options, deps)
    else if (command === 'cleanup') result = await cleanup(options, deps)
    else result = await smoke(options, deps)
    printResult(command, result, options, deps)
    if (command === 'smoke') return result.verdict === 'PASS' && result.ok ? EXIT.ok : EXIT.failure
    return result.ok ? EXIT.ok : EXIT.failure
  } catch (error) {
    process.stderr.write(`verify-host ${command}: ${error instanceof Error ? error.message : String(error)}\n`)
    return EXIT.failure
  }
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code }).catch((error) => {
    process.stderr.write(`verify-host: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = EXIT.failure
  })
}
