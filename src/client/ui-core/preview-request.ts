/**
 * 预览读面的页面侧接线（票 85 / #257 前端切换）。
 *
 * chunk 只认 `onPreviewRequest(agentName, signal?)`，返回已投影好的分段视图；
 * 主壳把可选 `AgentResourceReadPort` 的 `readAgentPromptPreview` 绑定为处理器，
 * 由当前 agent 行进严格 `providerId / origin / agentName` 身份后调用规范资源路由
 * `POST /agent-atelier/agents/<provider>/<origin>/<name>/prompt-previews`（RPC 面为
 * 既有规范方法 `promptPreview`）。不再调用旧 `/prompt-preview` 动作路由。
 *
 * 能力缺席时如实返回 `undefined`（面板禁用按钮并说明未接入）；不改写宿主投影，
 * 不重跑装配、不重跑层合并。
 */
import { ControlClientError } from '../../control/client-contract/client-errors.ts'
import { agentIdentityOf, agentPromptPreviewReaderOf } from './agent-identity.ts'

import type { PromptPreviewHandler, PromptPreviewView } from '../../dsh/client/chunk-contracts.ts'
import type { AgentIdentitySource } from './agent-identity.ts'

/** 预览读面的结构切片由 `src/control/client-contract/preview.ts` 拥有；这里只 re-export 类型。 */
export type { PromptPreviewPort } from '../../control/index.ts'

/** 页面侧的预览回调：从当前 agent 行解析严格身份后再走规范资源读面。 */
export function previewHandlerOf(
  client: unknown,
  cwd: string | undefined,
  agents: readonly AgentIdentitySource[] | (() => readonly AgentIdentitySource[]),
): PromptPreviewHandler | undefined {
  const reader = agentPromptPreviewReaderOf(client)
  if (reader === undefined) return undefined
  return async (agentName: string, signal?: AbortSignal): Promise<PromptPreviewView> => {
    const list = typeof agents === 'function' ? agents() : agents
    const identity = agentIdentityOf(list, agentName)
    if (identity === undefined) {
      throw new ControlClientError(404, 'not-found', `unknown agent: "${agentName}"`)
    }
    return await reader.readAgentPromptPreview(identity, { cwd, signal })
  }
}
