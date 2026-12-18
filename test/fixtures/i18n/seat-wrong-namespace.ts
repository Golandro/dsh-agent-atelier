/**
 * 编译探针：本仓不再合并 LocaleNamespaceMap，声明 agentAtelier locale 座位必须报错。
 * 期望：locale 不是宿主 LocaleNamespaceMap 的键。
 */
import type { ClientContext } from '../../../src/dsh/client/index.ts'

declare const slots: ClientContext['slots']

export const dispose = slots.register({ name: 'main', key: 'agent-atelier', locale: 'agentAtelier' }, () => null)
