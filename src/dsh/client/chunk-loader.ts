/**
 * Seam to the package-local dynamic chunks (ticket 05).
 *
 * At build time, the chunk-loader plugin (`scripts/client-build/plugins.ts`,
 * assembled by `scripts/vite-client.config.ts`) reads the `CLIENT_CHUNKS`
 * metadata in `scripts/client-build/chunks.ts` and replaces this module with
 * dynamic imports of the three chunk source entries (`src/client/chunks/editor/index.ts`,
 * `list/index.tsx`, `registry/index.tsx`). Vite emits them as package-local
 * chunks (and may extract package-local shared chunks) and the async-chunk-require
 * plugin rewrites the generated CJS dynamic requires to the module loader's
 * on-demand channel (`require.async('./client.<name>.js')`), which loads
 * `lib/client.<name>.js` from the package's own resource URL and resolves it to
 * the chunk's exports; registration headers carry `deps` for synchronous shared
 * chunks.
 * The source-level bodies below are therefore never executed — they only give
 * `pnpm run typecheck` a concrete shape to check against.
 */
import type { EditorChunk, ListChunk, RegistryChunk } from './chunk-contracts.ts'

/** Load the lazy CodeMirror editor chunk (lib/client.editor.js). */
export function loadEditorChunk(): Promise<EditorChunk> {
  throw new Error('chunk loading is only available inside the built client bundle')
}

/** Load the lazy TanStack list chunk (lib/client.list.js). */
export function loadListChunk(): Promise<ListChunk> {
  throw new Error('chunk loading is only available inside the built client bundle')
}

/** Load the lazy registry pages chunk (lib/client.registry.js). */
export function loadRegistryChunk(): Promise<RegistryChunk> {
  throw new Error('chunk loading is only available inside the built client bundle')
}
