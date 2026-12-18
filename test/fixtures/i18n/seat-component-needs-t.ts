/**
 * 编译探针：组件要求 t，但注册没声明 locale —— 注册点报错。
 * 期望：TS2345 / TS2769（组件签名与合成 props 不兼容）。
 */
import type { ClientContext } from '../../../src/dsh/client/index.ts'

declare const slots: ClientContext['slots']

const NeedsT = (props: { readonly t: (key: 'panel.title') => string }): unknown => props.t('panel.title')

export const dispose = slots.register({ name: 'main', key: 'agent-atelier' }, NeedsT)
