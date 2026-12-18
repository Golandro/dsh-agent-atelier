/**
 * 工具掩码的**行级健康记录**（#136 第 4/5 项的返修，R2 F1）。
 *
 * ## 为什么需要它
 *
 * 第 4/5 项要求「掩码施加不了就别让 Agent 跑」。对**本次召唤出来的子 Agent**
 * 这能成立：失败就抛错，创建失败，那个不受限的 Agent 从来不存在。
 *
 * 但对**已经活着的 Agent**（宿主行热重载时 `agents.list()` 里那些）做不到：
 * 它们已经创建了，把行加载失败并不能把它们变回去，只会连带拿掉 `summon_agent`
 * 与 `agent/created` 监听器——那正是 R2 评审实测到的「更糟的静默 fail-open」：
 * 子 fiber 失败回滚，工具没了、监听器没挂上、循环里先施加成功的掩码被撤销，
 * 而整行看起来仍是 ACTIVE。
 *
 * 所以这条路径**不抛错**，而是把失败记在这里：一个可读的状态，由读面
 * （`prompt-preview` 的 `notes`）呈现给用户。只写 logger.error 不算「可见」——
 * 那正是返修前的行为。
 *
 * ## 为什么是独立模块
 *
 * 与 {@link ./live-agents.ts} 同一形状：本 bundle 两个宿主行之间的交接（summon
 * 写、prompt-preview 读），刻意不进 `src/contract/service-keys.ts`——契约层不该
 * 知道宿主 Agent 的存在。
 */

/** 宿主内部服务键：`agentId` → 「这个 Agent 的掩码为什么没施加上」。 */
export const AGENT_SUMMON_HEALTH_SERVICE = 'agentSummonHealth'

/** 一次掩码失败：宿主 Agent 自己的 id 与原因原文。 */
export interface SummonMaskFailure {
  /** 宿主 Agent 的 `id`（不是 atelier 的 agentName：失败发生在拿到名字之前）。 */
  readonly agentId: string
  /** 失败原因原文，未改写。 */
  readonly reason: string
}

/** 掩码失败表：写侧只有 summon 行，读侧是提示词预览。 */
export interface SummonHealth {
  /** 记下这个 Agent 的掩码没能施加；同一 Agent 重复记录保留第一次的原因。 */
  record(agentId: string, reason: string): void
  /** 忘掉这个 Agent 的记录（Agent 释放时）。 */
  forget(agentId: string): void
  /** 这个 Agent 的掩码失败原因；没失败过就是 `undefined`。 */
  of(agentId: string): string | undefined
  /** 全部失败记录（诊断面 / 测试用）。 */
  all(): readonly SummonMaskFailure[]
}

/** 建一张空表。 */
export function createSummonHealth(): SummonHealth {
  const table = new Map<string, string>()
  return {
    record(agentId, reason) {
      // 第一次的原因最接近根因：后续重试往往是同一个形状漂移的连锁反应。
      if (!table.has(agentId)) table.set(agentId, reason)
    },
    forget(agentId) {
      table.delete(agentId)
    },
    of(agentId) {
      return table.get(agentId)
    },
    all() {
      return [...table].map(([agentId, reason]) => ({ agentId, reason }))
    },
  }
}
