// @vitest-environment jsdom
/**
 * Agent-list request wiring (#268): the main shell owns the ControlClient and
 * injects a cwd-bound, abortable handler; the prompts chunk only sees the
 * handler prop and never derives the preview list from a snapshot.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { agentListHandlerOf, hasAgentRead } from '../src/client/ui-core/agent-list-request.ts'

import type { AgentCollectionPayload } from '../src/control/index.ts'

function sourceOf(relative: string): string {
  return readFileSync(join(import.meta.dirname, '..', relative), 'utf8')
}

const PAYLOAD: AgentCollectionPayload = {
  cwd: '/work',
  scope: { cwd: '/work', projectRoot: '/work' },
  agents: [],
}

describe('agent-list handler seam', () => {
  it('treats only a callable listAgents member as wired', () => {
    expect(hasAgentRead(undefined)).toBe(false)
    expect(hasAgentRead({})).toBe(false)
    expect(hasAgentRead({ listAgents: 'nope' })).toBe(false)
    expect(hasAgentRead({ listAgents: async () => PAYLOAD })).toBe(true)
  })

  it('forwards the signal and current cwd to the client capability', async () => {
    const calls: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined }[] = []
    const client = {
      async listAgents(options?: { readonly cwd?: string | undefined; readonly signal?: AbortSignal | undefined }) {
        calls.push({ cwd: options?.cwd, signal: options?.signal })
        return PAYLOAD
      },
    }
    expect(hasAgentRead(client)).toBe(true)
    const handler = agentListHandlerOf(client, '/work')
    expect(handler).toBeDefined()
    const controller = new AbortController()
    const answer = await handler!(controller.signal)
    expect(answer).toBe(PAYLOAD)
    expect(calls).toEqual([{ cwd: '/work', signal: controller.signal }])
  })

  it('passes undefined cwd for user-global instead of inventing a path', async () => {
    let seen: string | undefined | null = 'unset'
    const handler = agentListHandlerOf({
      async listAgents(options?: { readonly cwd?: string | undefined }) {
        seen = options?.cwd
        return PAYLOAD
      },
    }, undefined)
    await handler!()
    expect(seen).toBeUndefined()
  })

  it('returns undefined when the client has no agent-read port', () => {
    expect(agentListHandlerOf(undefined, '/work')).toBeUndefined()
    expect(agentListHandlerOf({}, '/work')).toBeUndefined()
  })
})

describe('agent-list props wiring (#268)', () => {
  it('chunk-contracts adds the handler and refreshKey from type-only control DTOs, removing snapshot props', () => {
    const seam = sourceOf('src/dsh/client/chunk-contracts.ts')
    expect(seam).toMatch(/import type \{[^}]*AgentCollectionPayload[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/)
    expect(seam).toContain('export type AgentListHandler')
    expect(seam).toContain('onAgentList?: AgentListHandler')
    expect(seam).toContain('readonly refreshKey: number')
    const interfaceBlock = (name: string): string => {
      const start = seam.indexOf('export interface ' + name)
      expect(start).toBeGreaterThan(-1)
      return seam.slice(start, seam.indexOf('\n}\n', start) + 3)
    }
    expect(interfaceBlock('RegistryViewProps')).not.toMatch(/readonly snapshot\??:/)
    expect(interfaceBlock('RegistryWriteOutcome')).not.toMatch(/readonly snapshot\??:/)
    expect(seam).not.toMatch(/export type \{[^}]*AgentCollectionPayload[^}]*\} from '\.\.\/\.\.\/control\/index\.ts'/)
  })

  it('the page injects the handler into the prompts slice only and every layer forwards it', () => {
    const page = sourceOf('src/client/features/page.tsx')
    const modelsSlice = page.slice(page.indexOf('models: {'), page.indexOf('prompts: {'))
    expect(modelsSlice).not.toContain('onAgentList')
    expect(modelsSlice).toContain('refreshKey,')
    const promptsSlice = page.slice(page.indexOf('prompts: {'), page.indexOf('history: {'))
    expect(promptsSlice).toContain('onAgentList: handleAgentList')
    expect(promptsSlice).toContain('refreshKey,')

    const hook = sourceOf('src/client/features/use-agents-workspace.ts')
    expect(hook).toContain('agentListHandlerOf(props.client, cwd)')

    const views = sourceOf('src/client/features/views.tsx')
    const promptsMount = views.slice(views.indexOf('view="prompts"'))
    expect(promptsMount.slice(0, promptsMount.indexOf('/>'))).toContain('onAgentList={props.onAgentList}')
    expect(views).not.toMatch(/snapshot=\{props\.snapshot\}/)

    const mount = sourceOf('src/client/ui-react/registry-mount.tsx')
    expect(mount).toMatch(/onAgentList[:=]\s*\{?\s*props\.onAgentList/)
    expect(mount).not.toContain('snapshot={props.snapshot}')

    const prompts = sourceOf('src/client/chunks/registry/prompts.tsx')
    expect(prompts).toContain('usePreviewAgentList(props.onAgentList, props.refreshKey, agentRetryTick)')
    expect(prompts).not.toContain('props.snapshot')
    expect(prompts).not.toContain('snapshot.agents')
  })
})
