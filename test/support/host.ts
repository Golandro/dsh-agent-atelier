/** Shared real-host fixtures for the in-process acceptance tests. */

import { afterEach } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { createScope, scopeOf } from '@deepseek-ai/dsh-scope'

import type { Scope } from '@deepseek-ai/dsh-scope'

const contexts = new Set<Context>()

afterEach(async () => {
  for (const ctx of contexts) await ctx.fiber.dispose()
  contexts.clear()
})

/** Register a context for awaited teardown. */
export function ownContext(ctx: Context): Context {
  contexts.add(ctx)
  return ctx
}

/**
 * Mount the real prompt registry over the deployment persona used by the fixtures.
 *
 * DSH 0.3.0 gave `SystemPrompt` a `sessionProjections` dependency, which itself
 * injects `sessionData`. A plugin whose injections are unmet SUSPENDS silently
 * (the fiber never activates and `ctx.get('systemPrompt')` stays undefined), so
 * the prerequisite chain is mounted first — the same order the host's own
 * testkit uses.
 */
export async function mountPrompt(ctx: Context, personaPrefix = 'You are the deployment persona.'): Promise<void> {
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix })
}

/** Mint a scope keyed by the given object (in production that key is the Agent). */
export async function mintScope(ctx: Context, key: object, inject: readonly string[] = ['systemPrompt']): Promise<Scope> {
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => { scope = createScope(inner, key) }, { inject: [...inject] }))
  return scope
}

/** The key a minted scope was addressed by. */
export function keyOf(scope: Scope): object {
  const key = scopeOf(scope.ctx)
  if (key === undefined) throw new Error('scope is not tagged')
  return key
}

/**
 * Register a throwaway adapter for one route.
 *
 * DSH 0.3.0 resolves the child's model through `ctx.llm` when a continuable
 * subagent actually starts, so a test that drives the real subagent manager
 * needs SOME adapter registered for the composed route — otherwise the start
 * fails with `no adapter registered for provider "…"` before this bundle's own
 * behaviour is ever reached. The adapter never streams: these suites assert the
 * activation spec and the composition, not model output.
 */
export async function mountStubAdapter(
  ctx: Context,
  provider = 'deepseek',
  model = 'deepseek-chat',
): Promise<void> {
  const { LlmAdapter } = await import('@deepseek-ai/dsh-llm')
  class StubAdapter extends LlmAdapter {
    // eslint-disable-next-line require-yield -- the fixture must never stream.
    async *stream(): AsyncIterable<never> {
      throw new Error('the stub adapter does not stream')
    }

    /**
     * Advertise the composed route's reasoning effort.
     *
     * The summon row composes `reasoningEffort: 'high'`, and 0.3.0 validates it
     * against the adapter's declared efforts before starting the child; an
     * adapter that declares none rejects the start with "does not support
     * reasoning effort".
     */
    override async resolveModel(provider: string, id: string) {
      return {
        provider,
        id,
        name: id,
        reasoning: { efforts: [{ id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] },
      }
    }
  }
  const llm = ctx.get('llm') as { registerAdapter(providers: readonly string[], adapter: unknown): unknown }
  llm.registerAdapter([provider], new StubAdapter())
  void model
}
