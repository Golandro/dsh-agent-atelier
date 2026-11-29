/**
 * 编译探针：不声明 locale 却在组件里解构 t。
 * 期望：TS2339（props 上没有 t）。
 */
import type { ClientSlots } from '../../../src/dsh/client/index.ts'

declare const slots: ClientSlots

export const dispose = slots.register({ name: 'main', key: 'agent-atelier' }, (props) => props.t('panel.title'))
