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
]

/**
 * Packages the page resolves as plain ESM because they publish no browser face.
 * `dsh-client-store` is a plain service package (no `dsh.client` marker).
 */
const PLAIN_ESM = new Set(['@deepseek-ai/dsh-client-store'])

/** Installed module factories, by bundle id. */
const factories = new Map<string, ModuleFactory>()
/** Evaluated module exports, by bundle id (one instance per id, as in a page). */
const evaluated = new Map<string, unknown>()

/**
 * Bundles that exist only as a browser face whose lazy chunks are not shipped
 * in the package.
 *
 * `dsh-client-ui-primitives` splits its heavy renderers (shiki, katex, …) into
 * `lib/client.<lang>.js` chunks the HOST's bundler emits; the published package
 * carries `lib/client.js` alone, so evaluating it dies on `./client.json.js`.
 * The slot bench never renders those primitives, so a minimal stand-in answers
 * for them. This is a transport stub, not a copy of any behaviour under test.
 */
const PRIMITIVE_STUBS: readonly string[] = ['IconChevronDownOutlineRegular', 'Menu']

/** Whether an import failure is just "this package has no browser bundle". */
function isMissingModule(error: unknown): boolean {
  const code = (error as { readonly code?: unknown } | null)?.code
  return code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND'
}

/** The stand-in for a browser face whose lazy chunks the package does not ship. */
function primitiveStub(id: string): unknown | undefined {
  if (!id.includes('dsh-client-ui-primitives')) return undefined
  const module: Record<string, unknown> = {}
  for (const name of PRIMITIVE_STUBS) module[name] = () => null
  return module
}

/**
 * Resolve one id the way the page's loader does: platform modules first, then
 * any bundle the page registered, then the primitives stand-in. A missing id is
 * a loud failure — a silently undefined module would surface later as an
 * unrelated `reading 'x'` error.
 */
function loadModule(id: string): unknown {
  if (evaluated.has(id)) return evaluated.get(id)
  if (id === 'react' || id.startsWith('react/') || id === 'react-dom' || id.startsWith('react-dom/') || PLAIN_ESM.has(id)) {
    const module = requireHere(id)
    evaluated.set(id, module)
    return module
  }
  const factory = factories.get(id)
  if (factory !== undefined) {
    const module = factory(loadModule)
    evaluated.set(id, module)
    return module
  }
  const stub = primitiveStub(id)
  if (stub !== undefined) {
    evaluated.set(id, stub)
    return stub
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
    load({ id, factory }: { readonly id: string; readonly factory: ModuleFactory }): void {
      factories.set(id, factory)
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
