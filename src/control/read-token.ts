/**
 * Shared read-face invalidation token source (#199 / #209).
 *
 * The token is a weak ETag-style revision verifier (revision + normalized read
 * key, never a content hash). The control handler and the in-memory adapter
 * share this module so their revision bump and key builders cannot drift.
 */
import type { RegistryViewQuery } from './registry-view.ts'

/** Mutable revision source owned by one handler or in-memory adapter. */
export interface ReadTokenSource {
  tokenOf(...parts: readonly unknown[]): string
  bump(): void
}

/** Create one independent revision source. */
export function createReadTokenSource(): ReadTokenSource {
  let revision = 0
  return {
    tokenOf: (...parts) => `W/"${revision}:${encodeURIComponent(JSON.stringify(parts))}"`,
    bump: () => {
      revision += 1
    },
  }
}

/** Read key of `state`: operation + normalized scope. */
export function stateTokenKey(scope: string | null): readonly unknown[] {
  return ['state', scope]
}

/** Read key of `registryView`: operation + normalized scope + echoed query shape. */
export function registryViewTokenKey(scope: string | null, query: RegistryViewQuery): readonly unknown[] {
  return ['registryView', scope, query.space, query.kind, query.text, query.onlyIssues, query.sort, query.direction]
}

/** Read key of `promptLineage`: operation + normalized scope. */
export function promptLineageTokenKey(scope: string | null): readonly unknown[] {
  return ['promptLineage', scope]
}

