/**
 * 编译探针：未声明 locale 却在组件里解构 t（宿主真实注册面不再为本仓条目合成 t）。
 * 期望：TS2339（props 上没有 t）。
 */
import type { ClientContext } from '../../../src/dsh/client/index.ts'

declare const slots: ClientContext['slots']

export const dispose = slots.register({ name: 'main', key: 'agent-atelier' }, (props) => props.t('panel.title'))
