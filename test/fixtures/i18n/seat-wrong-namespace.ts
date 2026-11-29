/**
 * 编译探针：locale 写成未注册的命名空间。
 * 期望：TS2322。
 */
import type { ClientSlots } from '../../../src/dsh/client/index.ts'

declare const slots: ClientSlots

export const dispose = slots.register({ name: 'main', key: 'agent-atelier', locale: 'agentAtelierX' }, () => null)
