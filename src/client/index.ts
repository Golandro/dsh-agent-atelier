/** client 界面翼公共入口；dsh/client 的 slots 适配只消费这一份。 */
export { AgentControlPage } from './features/agent-control-page.tsx'
export type { AgentControlPageProps } from './features/agent-control-page.tsx'
export { AgentControlIcon } from './ui-react/agent-control-icon.tsx'
export { ATELIER_VIEW_COMPONENTS } from './features/view-entries.tsx'
export type { AtelierMainInjected } from '../dsh/client/slot-contracts.ts'
export type {
  SessionListLike,
  WorkspaceListLike,
} from './ui-core/workspace-scope.ts'

/**
 * 字典与译者座位（票 #95）。dsh/client 的注册面只准读 client 公共入口，所以
 * 命名空间常量、注册函数与座位类型必须从这里出去。
 */
export { ATELIER_NS, atelierTranslator, registerAtelierLocales } from './locales/index.ts'
export { en, zh } from './locales/index.ts'
export type { AtelierDict, AtelierKey, AtelierLocaleFace } from './locales/index.ts'
export type { AtelierT, Placeholders, PropsLocale } from '../contract/index.ts'
export { installTranslatorRuntime } from './ui-react/translator-runtime.tsx'
