import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

import type { Plugin } from 'vite'

const ROOT = dirname(fileURLToPath(import.meta.url))
const HOST_PACKAGES = join(ROOT, 'node_modules', '@deepseek-ai')

/**
 * Resolve `@deepseek-ai/*` imports to each installed package's SOURCE plane.
 *
 * Why this is needed: the host's client packages publish two faces. The browser
 * face (`lib/client.js`) is a `window.__ModuleLoader__` factory that only
 * evaluates inside the host's own loader; the source plane (`src/*`) is ordinary
 * ESM/TSX. The published test runtime imports some siblings through the first
 * and some through the second, so a Node-side suite must make the second
 * resolvable — which is exactly what the host's own `tsconfig.base.json` `paths`
 * map does for its tests (each client package's own `src` directory).
 *
 * Without this, Vite resolves the renderer's `/client` sub-path to
 * `lib/client.js` and the suite dies on `window.__ModuleLoader__` being
 * undefined. The transform is not a copy of any behaviour under test: the bench
 * still runs the production renderer, slot registry and locale runtime.
 */
function hostSourcePlane(): Plugin {
  // ONLY the client-side packages need the source plane: they publish a browser
  // bundle as their `lib` face, and the slot bench runs their `.ts`/`.tsx`
  // source instead. Server-side host packages (`dsh-tools`, `dsh-subagent`, …)
  // must keep their published `lib` entry — rewriting them to source breaks the
  // in-process `host-*` suites.
  const packages = new Set<string>()
  for (const entry of readdirSync(HOST_PACKAGES)) {
    if (!entry.startsWith('dsh-client-') && !entry.startsWith('dsh-api-')) continue
    if (existsSync(join(HOST_PACKAGES, entry, 'src'))) packages.add(`@deepseek-ai/${entry}`)
  }

  const asUrl = (path: string): string | undefined =>
    existsSync(path) ? pathToFileURL(path).href : undefined

  return {
    name: 'atelier-host-source-plane',
    enforce: 'pre',
    resolveId(source) {
      if (!source.startsWith('@deepseek-ai/')) return undefined
      const match = /^(@deepseek-ai\/[^/]+)(\/.*)?$/.exec(source)
      if (match === null) return undefined
      const pkg = match[1]
      const rest = match[2]
      if (pkg === undefined || !packages.has(pkg)) return undefined
      const src = join(HOST_PACKAGES, pkg.slice('@deepseek-ai/'.length), 'src')
      if (rest === undefined) {
        for (const candidate of ['index.ts', 'index.tsx', 'index.js']) {
          const file = asUrl(join(src, candidate))
          if (file !== undefined) return file
        }
        return undefined
      }
      const direct = asUrl(join(src, rest.slice(1)))
      if (direct !== undefined) return direct
      for (const suffix of ['.ts', '.tsx', '/index.ts', '/index.tsx', '/index.js']) {
        const file = asUrl(join(src, rest.slice(1)) + suffix)
        if (file !== undefined) return file
      }
      return undefined
    },
  }
}

/**
 * Route both host module specifiers to the real host bundle loaded by the fixed
 * test host stub. Without this, Vite's host source plane resolves the package
 * to TSX source whose devDependencies (clsx, workspace-path) are not installed.
 */
function hostPrimitivesShim(): Plugin {
  const id = join(ROOT, 'test/support/ui-primitives-host.ts')
  return {
    name: 'atelier-host-primitives-shim',
    enforce: 'pre',
    resolveId(source) {
      if (source === '@deepseek-ai/dsh-client-ui-primitives' || source === '@deepseek-ai/dsh-client-ui-primitives/client') return id
      return undefined
    },
  }
}

export default defineConfig({
  plugins: [hostPrimitivesShim(), hostSourcePlane()],
  test: {
    // Keep test runs compact for agent contexts: no per-file success rows and no
    // optimization diagnostics; failures still print in full.
    reporters: ['minimal'],
    experimental: { diagnostics: false },
    // `.vendor/` holds a vendored DSH monorepo checkout; `.agents/`, `.codebuddy/`,
    // `.dsh/`, `.trae/` and `.qoder/` may hold git worktrees of this repo. None of their test
    // suites belongs to this package's `vitest run`. `.codebuddy` is a symlink to
    // `.agents`, so both spellings must be excluded.
    // `.pnpm/` holds the pnpm store; on pnpm 11 its `store/v11/projects/*` entries are
    // symlinks back to each worktree root, so globbing through them would rediscover
    // `.vendor/` DSH test suites and run them as part of this package's tests.
    // `test/script/` holds suites for `scripts/*.mjs`: they spawn git/node fixtures
    // and inherit the caller's Git environment, so they are opt-in via
    // `pnpm run test:script` (explicit/CI runs) and never run in pre-commit.
    exclude: [
      ...configDefaults.exclude,
      'test/script/**',
      '.pnpm/**',
      '**/.pnpm/**',
      '.vendor/**',
      '**/.vendor/**',
      '.agents/**',
      '**/.agents/**',
      '.codebuddy/**',
      '**/.codebuddy/**',
      '.dsh/**',
      '**/.dsh/**',
      '.trae/**',
      '**/.trae/**',
      '.qoder/**',
      '**/.qoder/**',
    ],
    // The source-plane resolver above returns `.ts`/`.tsx` files under
    // `node_modules`, which Vite only transforms when the owning package is
    // inlined. This is scoped to the jsdom slot-bench suite: inlining host
    // packages globally makes Vite parse the published browser-loader bundles
    // (`lib/client.js`), which breaks every server-side `host-*` suite.
    server: { deps: { inline: [/@deepseek-ai\/dsh-client-(ui-|locale|modules|connection|config|store)/] } },
  },
})
