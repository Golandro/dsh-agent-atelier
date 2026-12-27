/**
 * The in-memory control adapter (ticket 11): the whole control core over a
 * `Map<string, string>` instead of a disk, with the *real* services wired on
 * top — the provider registry, two filesystem providers, both registries — so
 * a test that exercises compose/plan/commit runs the same scan, merge and
 * write algorithms the host runs.
 *
 * The memory filesystem implements both ports: reads and listings answer from
 * path prefixes (directories are implied by deeper keys), and the write port
 * mints unique temp names per instance. No merge, scan or serialization logic
 * is duplicated here.
 *
 * 簇 N: this module lives in `test/support/`, not `src/control/`. It is test
 * assembly — a Map-backed filesystem plus provider wiring — so shipping it in
 * the production bundle was paying for code no host path executes. It is not a
 * public entry either way: `src/control/index.ts` never re-exported it, and
 * `tsconfig.build.json` only compiles `src/`, so `lib/` no longer carries it.
 */
import { join, resolve, sep } from 'node:path'

import { createAgentRegistryService, createAliasRegistryService, findProjectRoot } from '../../src/catalog/index.ts'
import { createAgentProviders } from '../../src/providers/index.ts'
import type { AgentDirEntry, AgentFileSystem, ControlFileSystem } from '../../src/catalog/ports.ts'
import { createFileSystemAgentProvider } from '../../src/providers/fs/index.ts'
import { createControlCore, type ControlCore } from '../../src/control/core.ts'
import {
  createGenericPolicyManager,
  createPolicyManagers,
} from '../../src/control/index.ts'
import type {
  AgentDiagnostic,
  AgentModelTarget,
  AgentAssembly,
  AliasRegistryLayerSource,
  ModelSelectionPolicy,
  PolicyManagers,
  ResourceOwner,
} from '../../src/contract/index.ts'
import type { ObservationResolver } from '../../src/control/index.ts'

/** Construction options; every path is in-memory and never touched on disk. */
export interface InMemoryControlOptions {
  /** Workspace root the project-dsh roots hang off; `undefined` means user-level only. */
  readonly projectRoot?: string | undefined
  /** Harness home holding the user-dsh layer; defaults to a path under the project root. */
  readonly dshHome?: string | undefined
  /** Initial files, keyed by absolute-style path. */
  readonly files?: Record<string, string> | undefined
  /** Extra agent-scan diagnostics to surface in snapshots, as if the scan had found them. */
  readonly agentDiagnostics?: readonly AgentDiagnostic[] | undefined
  /** The DSH default pair the built-in `dsh-default` alias points at; `undefined` means no built-in. */
  readonly readDefaultPair?: (() => AgentModelTarget | undefined) | undefined
  /** The session allowlist the host setting would hand over; `undefined` means every route (ticket 19). */
  readonly selectionPolicy?: ModelSelectionPolicy | undefined
  /** The assembly service a mounted row would provide (ticket 04); absent means no plan projection. */
  readonly assembly?: AgentAssembly | undefined
  /**
   * The project-root walk the host row injects (ticket 37); absent reports the
   * requested cwd itself as the project root, like a host without a filesystem.
   */
  readonly resolveProjectRootFor?: ((cwd: string) => Promise<string | undefined>) | undefined
  /**
   * Use the production root walk (`findProjectRoot` over the in-memory
   * filesystem) as the host row does (#204); ignored when
   * `resolveProjectRootFor` is supplied explicitly. Absent keeps the legacy
   * "requested cwd is the project root" fallback.
   */
  readonly walkProjectRoot?: boolean | undefined
  /** The runtime health observation surface (ticket #194); absent means unavailable. */
  readonly resolveObservations?: ObservationResolver | undefined
  /** Policy managers service (#264); absent builds the generic manager over the in-memory filesystem. */
  readonly policyManagers?: PolicyManagers | ((fileSystem: AgentFileSystem & ControlFileSystem) => PolicyManagers) | undefined
  /** Construct the default policy managers with the registry-level ALL IN switch (#262). */
  readonly allIn?: boolean | undefined
  /** Optional owner declaration hook for model-prompt-group-selection resources (#264). */
  readonly groupSelectionOwner?: ((groupKey: string) => ResourceOwner | undefined) | undefined
  /** Injectable resource-plan base digest (#227); absent uses the catalog canonical-JSON BLAKE3 token. */
  readonly writeBaseDigest?: ((manifest: unknown) => string) | undefined
  /** Declared policy-manager layers marked read-only by the default generic manager (tests). */
  readonly readOnlyPolicyLayers?: readonly AliasRegistryLayerSource[] | undefined
}

/** The in-memory core, plus direct access to its files for test assertions. */
export interface InMemoryControlCore extends ControlCore {
  readonly files: Map<string, string>
  /** The in-memory port backing this core, exposed for write-side assertions. */
  readonly fileSystem: AgentFileSystem & ControlFileSystem
  /** Policy manager registry wired into this core (absent when explicitly disabled). */
  readonly policyManagers: PolicyManagers | undefined
}

/** The in-memory filesystem: the live key map plus the port over it. */
export interface MemoryFileSystem {
  readonly files: Map<string, string>
  readonly fileSystem: AgentFileSystem & ControlFileSystem
}

/**
 * Create the in-memory port. The invariant: keys are platform-native absolute
 * paths — resolved at ingestion, with listings split on `path.sep`.
 */
export function createMemoryFileSystem(initial: Readonly<Record<string, string>> = {}): MemoryFileSystem {
  const files = new Map(
    Object.entries(initial).map(([key, value]): [string, string] => [resolve(key), value]),
  )
  let tempCounter = 0

  const fileSystem: AgentFileSystem & ControlFileSystem = {
    async listDirectory(path) {
      const directory = resolve(path)
      const prefix = directory.endsWith(sep) ? directory : `${directory}${sep}`
      const children = new Map<string, 'file' | 'directory'>()
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue
        const rest = key.slice(prefix.length)
        const name = rest.split(sep, 1)[0] ?? ''
        if (name === '') continue
        children.set(name, rest.includes(sep) ? 'directory' : 'file')
      }
      if (children.size === 0) return undefined
      const entries: AgentDirEntry[] = [...children].map(([name, kind]) => ({ name, kind }))
      return entries.sort((left, right) => left.name.localeCompare(right.name))
    },

    async readTextFile(path) {
      return files.get(resolve(path))
    },

    async pathExists(path) {
      const target = resolve(path)
      if (files.has(target)) return true
      const prefix = target.endsWith(sep) ? target : `${target}${sep}`
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) return true
      }
      return false
    },

    async ensureDirectory() {
      // Directories are implied by the keys beneath them.
    },

    async writeNewFile(directory, text) {
      // Dot-prefixed, so an in-flight temp file never looks like an agent entry.
      const tempPath = join(resolve(directory), `.commit-${Date.now().toString(36)}-${(tempCounter += 1)}`)
      if (files.has(tempPath)) throw new Error(`temp file name collision: ${tempPath}`)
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

    async removeFile(path) {
      files.delete(resolve(path))
    },
  }

  return { files, fileSystem }
}

/** Create the in-memory control core. */
export function createInMemoryControlCore(options: InMemoryControlOptions = {}): InMemoryControlCore {
  const projectRoot = options.projectRoot
  const dshHome = options.dshHome ?? join(projectRoot ?? '/dsh-in-memory', 'dsh-home')
  const { files, fileSystem: memoryFileSystem } = createMemoryFileSystem(options.files ?? {})
  const resolveProjectRootFor = options.resolveProjectRootFor
    ?? (options.walkProjectRoot === true
      ? async (cwd: string) => await findProjectRoot(resolve(cwd), memoryFileSystem)
      : undefined)
  const policyManagers = 'policyManagers' in options
    ? (typeof options.policyManagers === 'function'
      ? options.policyManagers(memoryFileSystem)
      : options.policyManagers)
    : createPolicyManagers(
      createGenericPolicyManager({
        fileSystem: memoryFileSystem,
        ...(options.readOnlyPolicyLayers === undefined ? {} : { readOnlyLayers: options.readOnlyPolicyLayers }),
      }),
      options.allIn === true ? { allIn: true } : {},
    )

  const providers = createAgentProviders()
  providers.registerAgentProvider(() =>
    createFileSystemAgentProvider({
      id: 'project-dsh',
      source: 'project-dsh',
      rank: 0,
      trust: 'untrusted',
      origin: 'user',
      resolveRoot: (root) => (root === undefined ? undefined : join(root, '.dsh', 'agents')),
      selectFileSystem: () => memoryFileSystem,
    }),
  )
  providers.registerAgentProvider(() =>
    createFileSystemAgentProvider({
      id: 'user-dsh',
      source: 'user-dsh',
      rank: 1,
      trust: 'untrusted',
      origin: 'user',
      resolveRoot: () => join(dshHome, 'agents'),
      selectFileSystem: () => memoryFileSystem,
    }),
  )

  const core = createControlCore({
    agentRegistry: createAgentRegistryService({ providers, nodeFileSystem: memoryFileSystem }),
    aliasRegistry: createAliasRegistryService({ nodeFileSystem: memoryFileSystem, readDefaultPair: options.readDefaultPair }, { dshHome }),
    fileSystem: memoryFileSystem,
    resolveProjectRoot: () => projectRoot,
    resolveProjectRootFor,
    resolveDshHome: () => dshHome,
    resolveSelectionPolicy: () => options.selectionPolicy,
    resolveAssembly: () => options.assembly,
    resolveObservations: options.resolveObservations,
    resolvePolicyManagers: () => policyManagers,
    resolveGroupSelectionOwner: options.groupSelectionOwner,
    writeBaseDigest: options.writeBaseDigest,
    ...(policyManagers === undefined ? {} : { policyManagers }),
  })

  const injected = options.agentDiagnostics ?? []
  return {
    ...core,
    fileSystem: memoryFileSystem,
    policyManagers,
    async snapshot(snapshotOptions) {
      const snapshot = await core.snapshot(snapshotOptions)
      if (injected.length === 0) return snapshot
      return {
        ...snapshot,
        agentDiagnostics: [...snapshot.agentDiagnostics, ...injected],
        findings: [...snapshot.findings, ...injected.map((diagnostic) => ({ origin: 'agent-scan' as const, diagnostic }))],
      }
    },
    files,
  }
}
