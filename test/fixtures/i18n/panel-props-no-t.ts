/**
 * 编译探针：AgentControlPageProps 不再有由 locale 座位合成的 t。
 * 期望：TS2339。
 */
import type { AgentControlPageProps } from '../../../src/client/index.ts'

declare const props: AgentControlPageProps

export const title = props.t('panel.title')
