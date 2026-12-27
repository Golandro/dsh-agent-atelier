// @vitest-environment jsdom
/**
 * Relation-projection wiring seam (ticket #196): the main shell owns the
 * single ControlClient and injects a cwd-bound, abortable handler; the chunk
 * only sees the handler prop and type-only control DTOs.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { hasRegistryView, registryViewHandlerOf } from '../src/client/ui-core/registry-view-request.ts'
import { viewOfSnapshot } from './support/registry-view.ts'

import type { ControlSnapshot, RegistryView, RegistryViewQuery } from '../src/control/index.ts'

function sourceOf(relative: string): string {
  return readFileSync(join(import.meta.dirname, '..', relative), 'utf8')
}

const EMPTY_SNAPSHOT: ControlSnapshot = {
  agents: [],
  models: [],
  aliases: [],
  registryLayers: [],
  agentDiagnostics: [],
  aliasDiagnostics: [],
  findings: [],
  assemblies: {},
  scope: { cwd: '/work', projectRoot: '/work' },
}

const VIEW: RegistryView = viewOfSnapshot(EMPTY_SNAPSHOT, { space: 'merged', kind: 'alias' })

describe('registry-view handler seam', () => {
  it('treats only a callable registryView member as wired', () => {
    expect(hasRegistryView(undefined)).toBe(false)
    expect(hasRegistryView({})).toBe(false)
    expect(hasRegistryView({ registryView: 'nope' })).toBe(false)
    expect(hasRegistryView({ registryView: async () => VIEW })).toBe(true)
  })

  it('forwards the query, options and current cwd to the client capability (no etag without the token read)', async () => {
    const calls: { query: RegistryViewQuery; cwd?: string | undefined; signal?: AbortSignal | undefined }[] = []
    const client = {
      async registryView(query: RegistryViewQuery, options?: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined }) {
        calls.push({ query, cwd: options?.cwd, signal: options?.signal })
        return VIEW
      },
    }
    expect(hasRegistryView(client)).toBe(true)
    const handler = registryViewHandlerOf(client, '/work')
    expect(handler).toBeDefined()
    const controller = new AbortController()
    const query: RegistryViewQuery = { space: 'project', kind: 'model', text: 'fast', onlyIssues: true, sort: 'layer', direction: 'desc' }
    const answer = await handler!(query, { signal: controller.signal })
    expect(answer).toEqual({ kind: 'fresh', view: VIEW })
    expect(calls).toEqual([{ query, cwd: '/work', signal: controller.signal }])
  })

  it('prefers ReadTokenPort.readRegistryView and forwards ifNoneMatch when the client carries it', async () => {
    const calls: { query: RegistryViewQuery; options?: { cwd?: string; signal?: AbortSignal; ifNoneMatch?: string } }[] = []
    const client = {
      async registryView(): Promise<RegistryView> {
        throw new Error('plain registryView must not be called when the token read is available')
      },
      async readRegistryView(query: RegistryViewQuery, options?: { cwd?: string; signal?: AbortSignal; ifNoneMatch?: string }) {
        calls.push({ query, ...(options === undefined ? {} : { options }) })
        return options?.ifNoneMatch === 'tok-1'
          ? { kind: 'not-modified' as const, token: 'tok-1' }
          : { kind: 'fresh' as const, value: VIEW, token: 'tok-2' }
      },
    }
    const handler = registryViewHandlerOf(client, '/work')
    const controller = new AbortController()
    const query: RegistryViewQuery = { space: 'merged', kind: 'alias' }
    expect(await handler!(query, { signal: controller.signal })).toEqual({ kind: 'fresh', view: VIEW, etag: 'tok-2' })
    expect(await handler!(query, { signal: controller.signal, ifNoneMatch: 'tok-1' })).toEqual({ kind: 'not-modified', etag: 'tok-1' })
    expect(calls[0]).toEqual({ query, options: { cwd: '/work', signal: controller.signal } })
    expect(calls[1]).toEqual({ query, options: { cwd: '/work', signal: controller.signal, ifNoneMatch: 'tok-1' } })
  })

  it('passes undefined cwd for user-global instead of inventing a path', async () => {
    let seen: string | undefined | null = 'unset'
    const handler = registryViewHandlerOf({
      async registryView(_query: RegistryViewQuery, options?: { readonly cwd?: string | undefined }) {
        seen = options?.cwd
        return VIEW
      },
    }, undefined)
    await handler!({ space: 'merged', kind: 'alias' })
    expect(seen).toBeUndefined()
  })

  it('returns undefined when the client has no projection read face', () => {
    expect(registryViewHandlerOf(undefined, '/work')).toBeUndefined()
    expect(registryViewHandlerOf({}, '/work')).toBeUndefined()
  })
})

describe('registry-view props wiring', () => {
  it('chunk-contracts adds the handler prop from type-only control DTOs and does not re-export the DTOs', () => {
    const seam = sourceOf('src/dsh/client/chunk-contracts.ts')
    expect(seam).toMatch(/import type \{[^}]*RegistryView[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/)
    expect(seam).toContain('export type RegistryViewHandler')
    expect(seam).toContain('onRegistryView?: RegistryViewHandler')
    expect(seam).not.toMatch(/export type \{[^}]*RegistryView[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/)
  })

  it('the page only injects the handler into the models slice and every layer forwards it', () => {
    const page = sourceOf('src/client/features/page.tsx')
    const modelsSlice = page.slice(page.indexOf('models: {'), page.indexOf('prompts: {'))
    expect(modelsSlice).toContain('onRegistryView: handleRegistryView')
    const promptsSlice = page.slice(page.indexOf('prompts: {'), page.indexOf('history: {'))
    expect(promptsSlice).not.toContain('onRegistryView')
    const views = sourceOf('src/client/features/views.tsx')
    const modelsMount = views.slice(views.indexOf('view="models"'))
    expect(modelsMount.slice(0, modelsMount.indexOf('/>'))).toContain('onRegistryView={props.onRegistryView}')
    const promptsMount = views.slice(views.indexOf('view="prompts"'))
    expect(promptsMount.slice(0, promptsMount.indexOf('/>'))).not.toContain('onRegistryView')
    const mount = sourceOf('src/client/ui-react/registry-mount.tsx')
    expect(mount).toMatch(/onRegistryView[:=]\s*\{?\s*props\.onRegistryView/)
  })
})
