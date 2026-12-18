/**
 * 编译探针（正向对照）：声明 locale 后组件拿到 t，键域正确，不报错。
 *
 * 这条对照是必须的：没有它，「所有探针都报错」也可能只是探针本身坏了
 * （例如 import 路径写错），负向断言就失去了意义。
 */
import type { ClientSlots } from '../../../src/dsh/client/index.ts'

declare const slots: ClientSlots

export const disposeMain = slots.register(
  { name: 'main', key: 'agent-atelier', locale: 'agentAtelier' },
  (props) => props.t('panel.title'),
)

export const disposeSidebar = slots.register(
  { name: 'sidebar.panellist', id: 'agent-atelier', order: 5, locale: 'agentAtelier', label: () => 'Agent Atelier' },
  (props) => props.t('panel.refresh.failed', { message: 'boom' }),
)
