/**
 * 模型关联页（票 63 / #196 / #217）：主从双栏的列表与空间/类别切换。
 *
 * 票 #217 按职责拆分后，本文件保留既有导入路径的公共出口，定义只有一处：
 * - 状态与 props 契约：models-page-state.ts；
 * - 受控视图与交互状态：models-page-view.tsx / use-models-page.ts / model-detail-pane.tsx；
 * - chunk 入口状态与写/读管线：use-model-registry-view.ts / model-registry-view.tsx。
 *
 * 数据纪律：行、查询、计数、可用性与组事实全部来自服务端 RegistryView DTO；
 * 本地只保留选择/焦点/空态推导与展示词，不重算层合并、池、组折叠或查询。
 */
export { INITIAL_MODELS_PAGE_STATE } from './models-page-state.ts'
export type { ModelsPagePatch, ModelsPageState, ModelsPageViewProps, RegistrySortKey } from './models-page-state.ts'
export { ModelsPageView } from './models-page-view.tsx'
export { ModelRegistryView } from './model-registry-view.tsx'
