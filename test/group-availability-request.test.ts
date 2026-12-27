// @vitest-environment jsdom
/**
 * Group-availability write wiring seam (#269): the main shell owns the single
 * ControlClient and injects a cwd-bound, abortable handler; the chunk only
 * sees the handler prop and type-only control DTOs.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { groupAvailabilityHandlerOf, hasGroupAvailability } from '../src/client/ui-core/group-availability-request.ts'

import type { GroupAvailabilityRequest, GroupAvailabilityWriteReport } from '../src/control/index.ts'

function sourceOf(relative: string): string {
  return readFileSync(join(import.meta.dirname, '..', relative), 'utf8')
}

const REPORT: GroupAvailabilityWriteReport = {
  group: 'g',
  action: 'close',
  results: [],
  digests: [],
  skipped: [],
  unchanged: true,
}

describe('group-availability handler seam', () => {
  it('treats only a callable applyGroupAvailability member as wired', () => {
    expect(hasGroupAvailability(undefined)).toBe(false)
    expect(hasGroupAvailability({})).toBe(false)
    expect(hasGroupAvailability({ applyGroupAvailability: 'nope' })).toBe(false)
    expect(hasGroupAvailability({ applyGroupAvailability: async () => REPORT })).toBe(true)
  })

  it('forwards the request, signal and current cwd to the client capability', async () => {
    const calls: { request: GroupAvailabilityRequest; cwd?: string | undefined; signal?: AbortSignal | undefined }[] = []
    const client = {
      async applyGroupAvailability(request: GroupAvailabilityRequest, options?: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined }) {
        calls.push({ request, cwd: options?.cwd, signal: options?.signal })
        return REPORT
      },
    }
    expect(hasGroupAvailability(client)).toBe(true)
    const handler = groupAvailabilityHandlerOf(client, '/work')
    expect(handler).toBeDefined()
    const controller = new AbortController()
    const request: GroupAvailabilityRequest = { group: 'g', action: 'close' }
    const answer = await handler!(request, controller.signal)
    expect(answer).toEqual(REPORT)
    expect(calls).toEqual([{ request, cwd: '/work', signal: controller.signal }])
  })

  it('passes undefined cwd for user-global instead of inventing a path', async () => {
    let seen: string | undefined | null = 'unset'
    const handler = groupAvailabilityHandlerOf({
      async applyGroupAvailability(_request: GroupAvailabilityRequest, options?: { readonly cwd?: string | undefined }) {
        seen = options?.cwd
        return REPORT
      },
    }, undefined)
    await handler!({ group: 'g', action: 'open' })
    expect(seen).toBeUndefined()
  })

  it('returns undefined when the client has no group-availability write face', () => {
    expect(groupAvailabilityHandlerOf(undefined, '/work')).toBeUndefined()
    expect(groupAvailabilityHandlerOf({}, '/work')).toBeUndefined()
  })
})

describe('group-availability props wiring', () => {
  it('chunk-contracts adds the handler prop from type-only control DTOs and does not re-export the DTOs', () => {
    const seam = sourceOf('src/dsh/client/chunk-contracts.ts')
    expect(seam).toMatch(/import type \{[^}]*GroupAvailabilityRequest[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/s)
    expect(seam).toContain('export type GroupAvailabilityHandler')
    expect(seam).toContain('onGroupAvailability?: GroupAvailabilityHandler')
    expect(seam).not.toMatch(/export type \{[^}]*GroupAvailabilityRequest[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/)
  })

  it('the page only injects the handler into the models slice and every layer forwards it', () => {
    const page = sourceOf('src/client/features/page.tsx')
    const modelsSlice = page.slice(page.indexOf('models: {'), page.indexOf('prompts: {'))
    expect(modelsSlice).toContain('onGroupAvailability: handleGroupAvailability')
    const promptsSlice = page.slice(page.indexOf('prompts: {'), page.indexOf('history: {'))
    expect(promptsSlice).not.toContain('onGroupAvailability')
    const views = sourceOf('src/client/features/views.tsx')
    const modelsMount = views.slice(views.indexOf('view="models"'))
    expect(modelsMount.slice(0, modelsMount.indexOf('/>'))).toContain('onGroupAvailability={props.onGroupAvailability}')
    const promptsMount = views.slice(views.indexOf('view="prompts"'))
    expect(promptsMount.slice(0, promptsMount.indexOf('/>'))).not.toContain('onGroupAvailability')
    const mount = sourceOf('src/client/ui-react/registry-mount.tsx')
    expect(mount).toMatch(/onGroupAvailability[:=]\s*\{?\s*props\.onGroupAvailability/)
  })
})
