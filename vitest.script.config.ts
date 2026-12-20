import { defineConfig } from 'vitest/config'

/**
 * Config for `pnpm run test:script`.
 *
 * Script suites under `test/script/` spawn git/node fixtures and are sensitive to
 * the caller's Git environment (`GIT_DIR` / `GIT_INDEX_FILE` in hooks and linked
 * worktrees). The default `vitest.config.ts` excludes that directory so
 * `pnpm test`, `test:hook`, `test:summary`, and `pnpm run check` skip it. Run it
 * explicitly here (CI or a normal shell), never from a git hook.
 */
export default defineConfig({
  test: {
    include: ['test/script/**/*.test.ts', 'test/script/**/*.test.tsx'],
    reporters: ['minimal'],
    experimental: { diagnostics: false },
  },
})
