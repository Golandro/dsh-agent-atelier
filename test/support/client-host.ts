/**
 * The jsdom slot bench for the `T` seat integration test (#115).
 *
 * ## Why this file exists
 *
 * `@deepseek-ai/dsh-client-test-runtime` ships two faces: a **browser** build
 * (`lib/client.js`, a `window.__ModuleLoader__` factory) and a **source plane**
 * (`src/*`). The published `lib/index.js` is plain ESM, but it imports sibling
 * client packages through their `lib/client.js` bundles, which only evaluate
 * once `window.__ModuleLoader__` exists. Their source planes, in turn, drag in
 * the host's whole UI dependency tree (shiki, katex, micromark, …) — far more
 * than a slot bench needs.
 *
 * So this helper does what a browser does: it installs the module-loader shim,
 * pre-registers the client bundles the bench mounts, and only then lets the
 * suite import the test runtime. Nothing here copies renderer/slot/locale
 * machinery — the bench still runs the production `SlotRegistry`,
 * `createSlotRenderer` and `LocaleRuntime`; only the module *transport* is
 * faked, exactly as the host's own browser does it.
 *
 * ## The loader shape the shim copies
 *
 * The host's module table (`packages/client/modules/src/client/system.ts`) keys a
 * package-local chunk as `<module id>/<chunk file name>`: a `load()` carrying a
 * `chunk` registers under that composite key, and a factory's `require('./x.js')`
 * resolves against its own package id. `dsh-client-ui-primitives` registers five
 * modules from one file that way (the entry plus four inline chunks), so a shim
 * keyed by `id` alone makes them overwrite each other. The shim below follows the
 * host key, so the package materializes for real — no stand-in is needed.
 *
 * ## The seat contract under test
 *
 * `createTransText(t)` caches its bound component by the **`t` reference**. The
 * host mints a NEW `t` on every locale revision, so the cache misses, a new
 * component type appears, and the leaf text re-renders. That contract was
 * previously backed only by a stub-seat unit test (`testT` / `testTEn` swapping
 * the reference by hand). The integration test drives the real renderer so the
 * revision path — `setLocale` → host mints `t` → `T` re-binds — is executable.
 */
import { createRequire } from 'node:module'

/** One `window.__ModuleLoader__` registration: an id and its factory. */
type ModuleFactory = (require: (id: string) => unknown) => unknown

const requireHere = createRequire(import.meta.url)

/**
 * The client bundles the slot bench mounts.
 *
 * Each entry is a package `SlotTestRuntime.create()` (or the renderer it
 * installs) actually reaches — the bench's real dependency set, not a guess.
 * Packages that publish no browser face (`dsh-client-store`, `dsh-api-*`) are
 * absent: the page resolves those as plain ESM, which `PLAIN_ESM` covers.
 *
 * `dsh-client-ui-primitives` is a host platform module (`PLATFORM_MODULES`); it
 * materializes through the same channel as every other bundle here.
 */
const SLOT_BENCH_CLIENT_BUNDLES: readonly string[] = [
  'dsh-client-modules',
  'dsh-client-ui-slots',
  'dsh-client-ui-renderer',
  'dsh-client-ui-theme',
  'dsh-client-ui-session',
  'dsh-client-ui-session-status',
  'dsh-client-ui-layout',
  'dsh-client-ui-responsive',
  'dsh-client-ui-workspace',
  'dsh-client-ui-context-menu',
  'dsh-client-connection',
  'dsh-client-config',
  'dsh-api-gateway',
  'dsh-api-session-controller',
  'dsh-api-workspace-controller',
  'dsh-api-remote-access',
  'dsh-client-locale',
  'dsh-client-ui-primitives',
]

/**
 * Packages the page resolves as plain ESM because they publish no browser face.
 * `dsh-client-store` is a plain service package (no `dsh.client` marker).
 */
const PLAIN_ESM = new Set(['@deepseek-ai/dsh-client-store'])

/**
 * Installed module factories, keyed the way the host keys them: a bundle id,
 * or `<bundle id>/<chunk file name>` for a package-local chunk.
 */
const factories = new Map<string, ModuleFactory>()
/** The bundle a chunk key belongs to; a factory's `./x.js` resolves against it. */
const owners = new Map<string, string>()
/** Evaluated module exports, by module-table key (one instance per key, as in a page). */
const evaluated = new Map<string, unknown>()

/**
 * Resolve a specifier to its module-table key the way the host does: an exact
 * registration wins, otherwise a `/client` sub-path means the bundle's entry.
 */
function resolveModuleId(specifier: string): string {
  if (factories.has(specifier)) return specifier
  return specifier.endsWith('/client') ? specifier.slice(0, -'/client'.length) : specifier
}

/** Whether an import failure is just "this package has no browser bundle". */
function isMissingModule(error: unknown): boolean {
  const code = (error as { readonly code?: unknown } | null)?.code
  return code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND'
}

/**
 * Resolve one id the way the page's loader does: platform modules first, then
 * any bundle the page registered. A missing id is a loud failure — a silently
 * undefined module would surface later as an unrelated `reading 'x'` error.
 *
 * Inside a factory, `./<file>` is a package-local chunk of that factory's own
 * bundle, so it resolves to the composite key (`<bundle id>/<file>`), never to a
 * sibling package's chunk.
 */
function loadModule(specifier: string): unknown {
  const id = resolveModuleId(specifier)
  if (evaluated.has(id)) return evaluated.get(id)
  if (id === 'react' || id.startsWith('react/') || id === 'react-dom' || id.startsWith('react-dom/') || PLAIN_ESM.has(id)) {
    const module = requireHere(id)
    evaluated.set(id, module)
    return module
  }
  const factory = factories.get(id)
  if (factory !== undefined) {
    const owner = owners.get(id) ?? id
    const module = factory((request) => loadModule(request.startsWith('./') ? `${owner}/${request.slice(2)}` : request))
    evaluated.set(id, module)
    return module
  }
  throw new Error(`client-host: no registered module for "${id}"`)
}

/** Whether the global loader shim is already installed by this module. */
let installed = false

/**
 * Install `window.__ModuleLoader__` and load every slot-bench client bundle.
 *
 * Idempotent: a second call is a no-op, so a suite may call it from `beforeAll`
 * and a helper may call it defensively.
 */
export async function installSlotBenchRuntime(): Promise<void> {
  if (installed) return
  installed = true

  // jsdom provides `window`, but the loader is a bare global in the page; make
  // both spellings resolve to the same object.
  const globals = globalThis as unknown as Record<string, unknown>
  globals.window = globals.window ?? globals
  globals.__ModuleLoader__ = {
    load({ id, chunk, factory }: { readonly id: string; readonly chunk?: string | undefined; readonly factory: ModuleFactory }): void {
      // 与宿主同键：带 chunk 的注册记 `<id>/<chunk>`，否则五个同包模块会互相覆盖。
      const key = chunk === undefined ? id : `${id}/${chunk}`
      factories.set(key, factory)
      if (chunk !== undefined) owners.set(key, id)
    },
  }

  for (const name of SLOT_BENCH_CLIENT_BUNDLES) {
    const packageJson = requireHere.resolve(`@deepseek-ai/${name}/package.json`)
    const directory = packageJson.slice(0, packageJson.lastIndexOf('/'))
    try {
      await import(`${directory}/lib/client.js`)
    } catch (error) {
      if (!isMissingModule(error)) throw error
    }
  }
}

/** The page's loader, exposed for suites that need a client bundle directly. */
export function hostRequire(id: string): unknown {
  return loadModule(id)
}
