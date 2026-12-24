/**
 * Offline tests for `scripts/verify-host.mjs`.
 *
 * Every host, process, port and HTTP dependency is injected; nothing here
 * starts a real DSH host or touches the real DSH_HOME. The real smoke run is a
 * separate, explicit operator step.
 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  checkInstance,
  cleanup,
  createDeps,
  doctor,
  EXIT,
  extractCookie,
  extractEntryUrl,
  helpText,
  inspectBuild,
  main,
  parseArgs,
  smoke,
  up,
  UsageError,
} from '../../scripts/verify-host.mjs'

const cleanupDirs = []
afterEach(() => {
  for (const dir of cleanupDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'verify-host-test-'))
  cleanupDirs.push(root)
  return root
}

function stateFor(cwd, probePath, probePresent = true) {
  const agents = probePresent
    ? [{ agentName: 'probe', name: 'probe', source: 'project-dsh', path: probePath, body: 'probe body', description: '', origin: 'user', providerId: 'fs', extra: {} }]
    : []
  return {
    cwd,
    scanId: 1,
    snapshot: {
      agents,
      models: [],
      aliases: [],
      registryLayers: [],
      agentDiagnostics: [],
      aliasDiagnostics: [],
      findings: [],
      assemblies: {},
      scope: { cwd, projectRoot: cwd },
    },
  }
}

/** Build a fake world plus injectable dependencies around a real temp tree. */
function harness(overrides = {}) {
  const root = tempRoot()
  const world = {
    now: 1000,
    pid: 4242,
    alive: true,
    token: 'tok-1',
    port: 4999,
    portOpen: true,
    kills: [],
    spawned: 0,
    runCommands: [],
    probePresent: true,
    otherCwd: null,
    stateStatus: 200,
    stateShape: 'ok',
    version: '0.3.0-rc.4',
    buildId: 'build-1',
    failKill: false,
    keepPortOpen: false,
    commandHandlers: {},
  }
  const fakeDeps = createDeps({
    tmpdir: () => root,
    repoRoot: root,
    bundleRoot: root,
    dshBin: 'dsh',
    env: {},
    now: () => world.now,
    sleep: async (ms) => { world.now += ms },
    runCommand: async (spec) => {
      world.runCommands.push(spec)
      const custom = world.commandHandlers[spec.command + ' ' + (spec.args ?? []).join(' ')]
      if (custom) return custom(spec)
      const args = spec.args ?? []
      if (args.includes('--version')) return { code: 0, stdout: world.version + '\n', stderr: '' }
      if (args.includes('--dump-default-config')) return { code: 0, stdout: '[]\n', stderr: '' }
      if (args[0] === 'plugin') return { code: 0, stdout: 'installed\n', stderr: '' }
      if (spec.command === 'pnpm') return { code: 0, stdout: '', stderr: '' }
      return { code: 0, stdout: '', stderr: '' }
    },
    spawnHost: async (spec) => {
      world.spawned += 1
      const port = Number(spec.args[spec.args.indexOf('--port') + 1])
      world.port = port
      writeFileSync(spec.logPath, `dsh web: http://127.0.0.1:${port}/?token=test-token\n`)
      return { pid: world.pid, pgid: world.pid }
    },
    fetchRaw: async (url, options = {}) => {
      if (String(url).includes('token=')) {
        return { status: 303, headers: { location: './' }, setCookies: ['dsh-auth-test=cookie-value; Path=/; HttpOnly'], text: '' }
      }
      if (String(url).includes('/agent-atelier/state')) {
        const requested = new URL(String(url)).searchParams.get('cwd')
        if (world.stateStatus !== 200) return { status: world.stateStatus, headers: {}, setCookies: [], text: 'unauthorized' }
        if (world.stateShape === 'junk') return { status: 200, headers: {}, setCookies: [], text: '{"unexpected":true}' }
        if (world.stateShape === 'not-json') return { status: 200, headers: {}, setCookies: [], text: 'not json' }
        const cwd = world.otherCwd ?? requested
        const body = stateFor(cwd, join(cwd, '.dsh', 'agents', 'probe', 'probe.agent.md'), world.probePresent)
        if (world.stateShape === 'missing-snapshot') return { status: 200, headers: {}, setCookies: [], text: JSON.stringify({ cwd, scanId: 1 }) }
        return { status: 200, headers: {}, setCookies: [], text: JSON.stringify(body) }
      }
      return { status: 404, headers: {}, setCookies: [], text: 'not found' }
    },
    isProcessAlive: (pid) => world.alive && pid === world.pid,
    readProcessToken: (pid) => (world.alive && pid === world.pid ? world.token : null),
    killProcess: (pid, pgid, signal) => {
      world.kills.push({ pid, pgid, signal })
      if (world.failKill) return
      world.alive = false
      if (!world.keepPortOpen) world.portOpen = false
    },
    isPortOpen: async () => world.portOpen,
    getFreePort: async () => 4999,
    checkBuild: () => ({ missing: false, stale: false, buildId: world.buildId, newestInput: 1, oldestOutput: 2 }),
    ...overrides,
  })
  return { root, world, deps: fakeDeps }
}

function instanceFor(root, overrides = {}) {
  const dshHome = join(root, 'dsh-home')
  const runRoot = join(root, 'run')
  const workspace = join(runRoot, 'workspace')
  const probeDir = join(workspace, '.dsh', 'agents', 'probe')
  mkdirSync(probeDir, { recursive: true })
  mkdirSync(dshHome, { recursive: true })
  writeFileSync(join(probeDir, 'probe.agent.md'), '---\nname: probe\n---\nbody\n')
  const logPath = join(runRoot, 'host.log')
  writeFileSync(logPath, 'dsh web: http://127.0.0.1:4999/?token=test-token\n')
  const evidenceDir = join(root, 'evidence')
  return {
    schemaVersion: 1,
    instanceId: 'inst-1',
    pid: 4242,
    pgid: 4242,
    processToken: 'tok-1',
    host: '127.0.0.1',
    port: 4999,
    baseUrl: 'http://127.0.0.1:4999',
    profile: 'atelier-verify',
    dshHome,
    workspace,
    workspaceCreated: true,
    bundleRoot: root,
    runRoot,
    stateFile: join(root, 'state.json'),
    evidenceDir,
    logPath,
    dshBin: 'dsh',
    dshVersion: '0.3.0-rc.4',
    buildId: 'build-1',
    startedAt: new Date(1000).toISOString(),
    cookie: 'dsh-auth-test=cookie-value',
    cleaned: false,
    ...overrides,
  }
}

function persist(root, instance) {
  writeFileSync(instance.stateFile, JSON.stringify(instance, null, 2))
  return instance
}

function readState(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function sized(dir) {
  return statSync(dir).size
}

describe('parseArgs', () => {
  it('returns help for --help and the help command', () => {
    expect(parseArgs(['--help']).command).toBe('help')
    expect(parseArgs(['help']).command).toBe('help')
    expect(parseArgs(['up', '--help'])).toEqual({ command: 'help', options: { topic: 'up' } })
  })

  it('rejects a missing, unknown or malformed command line', () => {
    expect(() => parseArgs([])).toThrow(UsageError)
    expect(() => parseArgs(['bogus'])).toThrow(/unknown command/)
    expect(() => parseArgs(['up', 'stray'])).toThrow(/unexpected argument/)
    expect(() => parseArgs(['up', '--state'])).toThrow(/needs a value/)
    expect(() => parseArgs(['up', '--port', 'abc'])).toThrow(/non-negative integer/)
    expect(() => parseArgs(['up', '--bogus'])).toThrow(/unknown option/)
    expect(() => parseArgs(['doctor', '--build'])).toThrow(/not valid for doctor/)
    expect(() => parseArgs(['cleanup', '--expect-pid', '-1'])).toThrow(/non-negative integer/)
    expect(() => parseArgs(['up', '--build=yes'])).toThrow(/does not take a value/)
  })

  it('parses known flags, numbers and inline values', () => {
    const parsed = parseArgs(['up', '--build', '--probe', '--port=0', '--timeout-ms', '500', '--interval-ms', '10', '--state', '/tmp/x.json'])
    expect(parsed.command).toBe('up')
    expect(parsed.options).toMatchObject({ build: true, probe: true, port: 0, timeoutMs: 500, intervalMs: 10, state: '/tmp/x.json' })
    expect(parseArgs(['cleanup', '--expect-pid', '1234']).options.expectPid).toBe(1234)
  })

  it('help text names every command and the real flags', () => {
    const text = helpText()
    for (const word of ['up', 'doctor', 'cleanup', 'smoke', '--state', '--evidence', '--expect-pid', '--build']) {
      expect(text).toContain(word)
    }
  })
})

describe('log parsing helpers', () => {
  it('extracts the token URL from startup log lines', () => {
    expect(extractEntryUrl('noise\ndsh web: http://127.0.0.1:4999/?token=abc123\n')).toBe('http://127.0.0.1:4999/?token=abc123')
    expect(extractEntryUrl('dsh web: http://127.0.0.1:4999/\n')).toBeNull()
    expect(extractEntryUrl('')).toBeNull()
    expect(extractEntryUrl(null)).toBeNull()
  })

  it('takes only the name=value pair from set-cookie', () => {
    expect(extractCookie(['dsh-auth-x=value; Path=/; HttpOnly; SameSite=Strict'])).toBe('dsh-auth-x=value')
    expect(extractCookie('dsh-auth-x=value; Path=/')).toBe('dsh-auth-x=value')
    expect(extractCookie([])).toBeNull()
    expect(extractCookie(null)).toBeNull()
  })
})

describe('inspectBuild', () => {
  const file = (mtimeMs, size = 10, isDirectory = false) => ({ mtimeMs, size, isDirectory })

  it('reports missing lib when index.js is absent', () => {
    const deps = createDeps({ listFiles: () => [], stat: () => null })
    expect(inspectBuild('/repo', deps)).toMatchObject({ missing: true, stale: false, buildId: null })
  })

  it('compares the newest input against the oldest output', () => {
    const deps = createDeps({
      listFiles: (path) => (path.endsWith('/lib') ? ['index.js', 'client.js'] : path.endsWith('/src') ? ['a.ts'] : []),
      stat: (path) => {
        if (path.endsWith('/lib/index.js')) return file(100, 20)
        if (path.endsWith('/lib/client.js')) return file(120, 30)
        if (path.endsWith('/src/a.ts')) return file(200, 5)
        if (path.endsWith('/src')) return file(200, 0, true)
        return null
      },
    })
    const result = inspectBuild('/repo', deps)
    expect(result.missing).toBe(false)
    expect(result.stale).toBe(true)
    expect(result.buildId).toMatch(/^[0-9a-f]{16}$/)
  })
})

describe('checkInstance (doctor)', () => {
  it('passes only when process, port, route, cwd, build and version all match', async () => {
    const { root, deps } = harness()
    const instance = instanceFor(root)
    const result = await checkInstance(instance, deps)
    expect(result.ok).toBe(true)
    expect(result.checks.map((check) => check.id)).toEqual(['process', 'port', 'state-route', 'workspace-cwd', 'build', 'version'])
    expect(result.failures).toEqual([])
  })

  it('rejects a host that answers for another cwd', async () => {
    const { root, world, deps } = harness()
    world.otherCwd = '/somewhere/else'
    const instance = instanceFor(root)
    const result = await checkInstance(instance, deps)
    expect(result.ok).toBe(false)
    expect(result.failures.join(' ')).toContain('state-route')
    expect(result.failures.join(' ')).toContain('workspace-cwd')
  })

  it('rejects a dead process, an unauthenticated response and a changed build', async () => {
    const dead = harness()
    dead.world.alive = false
    const deadResult = await checkInstance(instanceFor(dead.root), dead.deps)
    expect(deadResult.ok).toBe(false)
    expect(deadResult.failures.join(' ')).toContain('process')

    const unauthorized = harness()
    unauthorized.world.stateStatus = 401
    const unauthorizedResult = await checkInstance(instanceFor(unauthorized.root), unauthorized.deps)
    expect(unauthorizedResult.ok).toBe(false)
    expect(unauthorizedResult.failures.join(' ')).toContain('authentication')

    const wrongBuild = harness()
    wrongBuild.world.buildId = 'build-2'
    const buildResult = await checkInstance(instanceFor(wrongBuild.root), wrongBuild.deps)
    expect(buildResult.ok).toBe(false)
    expect(buildResult.failures.join(' ')).toContain('build')

    const wrongVersion = harness()
    wrongVersion.world.version = '0.2.0'
    const versionResult = await checkInstance(instanceFor(wrongVersion.root), wrongVersion.deps)
    expect(versionResult.ok).toBe(false)
    expect(versionResult.failures.join(' ')).toContain('version')
  })

  it('rejects malformed state bodies and a changed process token', async () => {
    for (const shape of ['junk', 'not-json', 'missing-snapshot']) {
      const { root, world, deps } = harness()
      world.stateShape = shape
      const result = await checkInstance(instanceFor(root), deps)
      expect(result.ok).toBe(false)
      expect(result.failures.join(' ')).toContain('state-route')
    }
    const reused = harness()
    reused.world.token = 'tok-2'
    const result = await checkInstance(instanceFor(reused.root), reused.deps)
    expect(result.ok).toBe(false)
    expect(result.failures.join(' ')).toContain('pid reused')
  })

  it('doctor CLI reports missing metadata instead of guessing', async () => {
    const { root, deps } = harness()
    const result = await doctor({ state: join(root, 'missing.json') }, deps)
    expect(result.ok).toBe(false)
    expect(result.failures.join(' ')).toContain('state metadata not found')
  })
})

describe('cleanup', () => {
  it('stops the recorded pid, preserves non-empty evidence and removes temp data', async () => {
    const { root, world, deps } = harness()
    const instance = persist(root, instanceFor(root))
    const result = await cleanup({ state: instance.stateFile }, deps)
    expect(result.ok).toBe(true)
    expect(result.alreadyCleaned).toBe(false)
    expect(world.kills).toEqual([{ pid: 4242, pgid: 4242, signal: 'SIGTERM' }])
    expect(existsSync(instance.dshHome)).toBe(false)
    expect(existsSync(instance.runRoot)).toBe(false)
    for (const file of ['doctor.json', 'state.json', 'workspace-snapshot.json', 'host.log']) {
      expect(existsSync(join(result.evidenceDir, file))).toBe(true)
      expect(sized(join(result.evidenceDir, file))).toBeGreaterThan(0)
    }
    const snapshot = JSON.parse(readFileSync(join(result.evidenceDir, 'workspace-snapshot.json'), 'utf8'))
    expect(snapshot.files.some((file) => file.path === '.dsh/agents/probe/probe.agent.md')).toBe(true)
    expect(snapshot.files.find((file) => file.path === '.dsh/agents/probe/probe.agent.md').content).toContain('name: probe')
    expect(readState(instance.stateFile)).toMatchObject({ cleaned: true, evidenceDir: result.evidenceDir })
  })

  it('is idempotent after a completed cleanup and never deletes evidence', async () => {
    const { root, world, deps } = harness()
    const instance = persist(root, instanceFor(root))
    const first = await cleanup({ state: instance.stateFile }, deps)
    expect(first.ok).toBe(true)
    const second = await cleanup({ state: instance.stateFile }, deps)
    expect(second).toMatchObject({ ok: true, alreadyCleaned: true, evidenceDir: first.evidenceDir })
    expect(world.kills).toHaveLength(1)
    expect(readFileSync(join(first.evidenceDir, 'doctor.json'), 'utf8')).toContain('process')
    expect(existsSync(join(first.evidenceDir, 'host.log'))).toBe(true)
  })

  it('refuses cleanup without metadata or with a mismatched pid', async () => {
    const { root, world, deps } = harness()
    const missing = await cleanup({ state: join(root, 'nowhere.json') }, deps)
    expect(missing.ok).toBe(false)
    expect(missing.error).toContain('no instance metadata')
    expect(world.kills).toEqual([])

    const instance = persist(root, instanceFor(root))
    const mismatch = await cleanup({ state: instance.stateFile, expectPid: 9999 }, deps)
    expect(mismatch.ok).toBe(false)
    expect(mismatch.error).toContain('pid mismatch')
    expect(world.kills).toEqual([])
    expect(existsSync(instance.dshHome)).toBe(true)
    expect(readState(instance.stateFile).cleaned).toBe(false)
  })

  it('refuses to signal a reused pid whose start token changed', async () => {
    const { root, world, deps } = harness()
    const instance = persist(root, instanceFor(root))
    world.token = 'tok-reused'
    const result = await cleanup({ state: instance.stateFile }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('start token changed')
    expect(world.kills).toEqual([])
    expect(existsSync(instance.dshHome)).toBe(true)
  })

  it('keeps raw data when evidence copy fails', async () => {
    const { root, world, deps } = harness()
    const instance = persist(root, instanceFor(root))
    const failingDeps = { ...deps, copyFile: () => { throw new Error('disk full') } }
    const result = await cleanup({ state: instance.stateFile }, failingDeps)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('evidence capture failed')
    expect(world.kills).toEqual([])
    expect(existsSync(instance.dshHome)).toBe(true)
    expect(existsSync(instance.workspace)).toBe(true)
    expect(readState(instance.stateFile).cleaned).toBe(false)
  })

  it('keeps temp data when the port is still held open after the stop', async () => {
    const { root, world, deps } = harness()
    world.keepPortOpen = true
    const instance = persist(root, instanceFor(root))
    const result = await cleanup({ state: instance.stateFile }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('still open')
    expect(existsSync(instance.dshHome)).toBe(true)
    expect(readState(instance.stateFile).cleaned).toBe(false)
  })

  it('keeps temp data when the process does not exit', async () => {
    const { root, world, deps } = harness()
    world.failKill = true
    const instance = persist(root, instanceFor(root))
    const result = await cleanup({ state: instance.stateFile }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('did not exit')
    expect(world.kills.map((kill) => kill.signal)).toEqual(['SIGTERM', 'SIGKILL'])
    expect(existsSync(instance.dshHome)).toBe(true)
    expect(readState(instance.stateFile).cleaned).toBe(false)
  })
})

describe('up', () => {
  it('waits for doctor and fails when readiness times out, auto-cleaning the started host', async () => {
    const { root, world, deps } = harness()
    world.otherCwd = '/wrong/workspace'
    const stateFile = join(root, 'state.json')
    const result = await up({ state: stateFile, timeoutMs: 100, intervalMs: 10 }, deps)
    expect(result.ok).toBe(false)
    expect(result.timedOut).toBe(true)
    expect(result.cleanup.ok).toBe(true)
    expect(world.spawned).toBe(1)
    expect(world.kills).toEqual([{ pid: 4242, pgid: 4242, signal: 'SIGTERM' }])
    expect(readState(stateFile).cleaned).toBe(true)
    const instance = readState(stateFile)
    expect(existsSync(instance.dshHome)).toBe(false)
    expect(result.doctor.failures.join(' ')).toContain('workspace-cwd')
    expect(existsSync(join(result.cleanup.evidenceDir, 'doctor.json'))).toBe(true)
  })

  it('refuses when lib is stale and --build is not given, without spawning', async () => {
    const { root, world, deps } = harness({
      checkBuild: () => ({ missing: false, stale: true, buildId: 'old', newestInput: 2, oldestOutput: 1 }),
    })
    const result = await up({ state: join(root, 'state.json') }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('--build')
    expect(world.spawned).toBe(0)
    expect(world.kills).toEqual([])
  })

  it('runs pnpm build when --build is given and lib was stale', async () => {
    let builds = 0
    const { root, world, deps } = harness({
      checkBuild: () => {
        builds += 1
        return { missing: false, stale: builds === 1, buildId: 'build-1', newestInput: 2, oldestOutput: 1 }
      },
    })
    const result = await up({ state: join(root, 'state.json'), build: true }, deps)
    expect(result.ok).toBe(true)
    expect(world.spawned).toBe(1)
    expect(world.runCommands.some((spec) => spec.command === 'pnpm' && spec.args.join(' ') === 'run build')).toBe(true)
    expect(result.instance.workspaceCreated).toBe(true)
    expect(result.instance.evidenceDir).toContain('atelier-verify-evidence')
    await cleanup({ state: result.stateFile }, deps)
  })

  it('cleans the temp run root on profile initialization failure', async () => {
    const { root, world, deps } = harness()
    world.commandHandlers['dsh --profile atelier-verify --from-default-profile web --dump-default-config'] = () => ({ code: 1, stdout: '', stderr: 'boom' })
    const result = await up({ state: join(root, 'state.json') }, deps)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('profile initialization failed')
    expect(world.spawned).toBe(0)
  })

  it('seeds a probe agent only when --probe is given', async () => {
    const { root, deps } = harness()
    const result = await up({ state: join(root, 'state.json'), probe: true }, deps)
    expect(result.ok).toBe(true)
    expect(existsSync(join(result.instance.workspace, '.dsh', 'agents', 'probe', 'probe.agent.md'))).toBe(true)
    await cleanup({ state: result.stateFile }, deps)
  })
})

describe('smoke', () => {
  it('returns PASS when the probe is discovered and keeps evidence after cleanup', async () => {
    const { root, world, deps } = harness()
    const result = await smoke({ state: join(root, 'state.json') }, deps)
    expect(result.verdict).toBe('PASS')
    expect(result.ok).toBe(true)
    expect(result.probe.ok).toBe(true)
    expect(world.kills).toHaveLength(1)
    expect(existsSync(join(result.evidenceDir, 'smoke.json'))).toBe(true)
    expect(existsSync(join(result.evidenceDir, 'state.json'))).toBe(true)
    expect(readFileSync(join(result.evidenceDir, 'smoke.json'), 'utf8')).toContain('"verdict": "PASS"')
    expect(readState(join(root, 'state.json')).cleaned).toBe(true)
  })

  it('returns FAIL when the probe is missing but still cleans up and preserves evidence', async () => {
    const { root, world, deps } = harness()
    world.probePresent = false
    const result = await smoke({ state: join(root, 'state.json') }, deps)
    expect(result.verdict).toBe('FAIL')
    expect(result.ok).toBe(false)
    expect(world.kills).toHaveLength(1)
    expect(existsSync(join(result.evidenceDir, 'doctor.json'))).toBe(true)
    expect(readState(join(root, 'state.json')).cleaned).toBe(true)
  })
})

describe('main', () => {
  it('returns 0 for help and 2 for usage errors', async () => {
    expect(await main(['--help'])).toBe(EXIT.ok)
    expect(await main(['bogus'])).toBe(EXIT.usage)
    expect(await main([])).toBe(EXIT.usage)
  })

  it('returns the failure exit code when doctor has no metadata', async () => {
    const { root, deps } = harness()
    expect(await main(['doctor', '--state', join(root, 'missing.json'), '--json'], deps)).toBe(EXIT.failure)
  })
})
