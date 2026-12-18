/**
 * 编译探针（正向对照）：两座注册走宿主真实 SlotRegistry 类型，不声明 locale
 * 座位也能通过；组件只声明自己消费的 owner / 空 props。
 */
import type { ClientContext } from '../../../src/dsh/client/index.ts'

declare const slots: ClientContext['slots']

export const disposeMain = slots.register(
  { name: 'main', key: 'agent-atelier' },
  () => null,
)

export const disposeSidebar = slots.register(
  { name: 'sidebar.panellist', id: 'agent-atelier', order: 5, label: () => 'Agent Atelier' },
  (props: { readonly size: number; readonly active: boolean }) => props.size,
)
