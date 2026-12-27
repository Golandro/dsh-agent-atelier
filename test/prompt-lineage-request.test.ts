// @vitest-environment jsdom
/**
 * Prompt-lineage wiring seam (#216): the main shell owns the single
 * ControlClient and injects a cwd-bound, abortable handler; the registry chunk
 * only sees the handler prop and type-only control DTOs.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { hasPromptLineage, promptLineageHandlerOf } from '../src/client/ui-core/prompt-lineage-request.ts'
import { lineageOfSnapshot } from './support/prompt-lineage.ts'

import type { ControlSnapshot, PromptLineageView } from '../src/control/index.ts'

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

const VIEW: PromptLineageView = lineageOfSnapshot(EMPTY_SNAPSHOT)

describe('prompt-lineage handler seam', () => {
  it('treats only a callable promptLineage member as wired', () => {
    expect(hasPromptLineage(undefined)).toBe(false)
    expect(hasPromptLineage({})).toBe(false)
    expect(hasPromptLineage({ promptLineage: 'nope' })).toBe(false)
    expect(hasPromptLineage({ promptLineage: async () => VIEW })).toBe(true)
  })

  it('forwards the signal and current cwd to the client capability', async () => {
    const calls: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined }[] = []
    const client = {
      async promptLineage(options?: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined }) {
        calls.push({ cwd: options?.cwd, signal: options?.signal })
        return VIEW
      },
    }
    expect(hasPromptLineage(client)).toBe(true)
    const handler = promptLineageHandlerOf(client, '/work')
    expect(handler).toBeDefined()
    const controller = new AbortController()
    const answer = await handler!(controller.signal)
    expect(answer).toBe(VIEW)
    expect(calls).toEqual([{ cwd: '/work', signal: controller.signal }])
  })

  it('passes undefined cwd for user-global instead of inventing a path', async () => {
    let seen: string | undefined | null = 'unset'
    const handler = promptLineageHandlerOf({
      async promptLineage(options?: { readonly cwd?: string | undefined }) {
        seen = options?.cwd
        return VIEW
      },
    }, undefined)
    await handler!()
    expect(seen).toBeUndefined()
  })

  it('returns undefined when the client has no inheritance read face', () => {
    expect(promptLineageHandlerOf(undefined, '/work')).toBeUndefined()
    expect(promptLineageHandlerOf({}, '/work')).toBeUndefined()
  })
})

describe('prompt-lineage props wiring', () => {
  it('chunk-contracts adds the handler prop from type-only control DTOs and does not re-export the DTOs', () => {
    const seam = sourceOf('src/dsh/client/chunk-contracts.ts')
    expect(seam).toMatch(/import type \{[^}]*PromptLineageView[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/)
    expect(seam).toContain('export type PromptLineageHandler')
    expect(seam).toContain('onPromptLineage?: PromptLineageHandler')
    expect(seam).not.toMatch(/export type \{[^}]*PromptLineageView[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/)
  })

  it('the page injects the handler into both registry slices and every layer forwards it', () => {
    const page = sourceOf('src/client/features/page.tsx')
    const modelsSlice = page.slice(page.indexOf('models: {'), page.indexOf('prompts: {'))
    expect(modelsSlice).toContain('onPromptLineage: handlePromptLineage')
    const promptsSlice = page.slice(page.indexOf('prompts: {'), page.indexOf('history: {'))
    expect(promptsSlice).toContain('onPromptLineage: handlePromptLineage')

    const hook = sourceOf('src/client/features/use-agents-workspace.ts')
    expect(hook).toContain('promptLineageHandlerOf(props.client, cwd)')

    const views = sourceOf('src/client/features/views.tsx')
    const modelsMount = views.slice(views.indexOf('view="models"'))
    expect(modelsMount.slice(0, modelsMount.indexOf('/>'))).toContain('onPromptLineage={props.onPromptLineage}')
    const promptsMount = views.slice(views.indexOf('view="prompts"'))
    expect(promptsMount.slice(0, promptsMount.indexOf('/>'))).toContain('onPromptLineage={props.onPromptLineage}')

    const mount = sourceOf('src/client/ui-react/registry-mount.tsx')
    expect(mount).toMatch(/onPromptLineage[:=]\s*\{?\s*props\.onPromptLineage/)
  })
})
