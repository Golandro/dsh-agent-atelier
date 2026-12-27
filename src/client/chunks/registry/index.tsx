/**
 * Registry chunk entry (ticket 59) — `lib/client.registry.js`.
 *
 * 两个 registry 页（模型关联 / 系统提示词）共用这一份 chunk：模型关联页由
 * model-links.tsx 提供（票 63 列表 + 空间/类别切换 + 详情），系统提示词页由
 * prompts.tsx 提供（票 68 生效层卡片 + 草稿 / 保存 / 回退 + 跨页高亮）。
 * chunk 源码层自包含（产物层可由 Vite 拆出共享 chunk 并在注册头带 `deps`），平台
 * 注入的外部依赖只有 React 运行时面（`react`；源码若用 JSX，automatic 转换还会
 * 合成 `react/jsx-runtime`，同一份平台面）与宿主平台模块 `ui-primitives`（控件经
 * 宿主加载器解析）；源码不能 import 主 bundle，也不能 import 另一个发布 chunk
 * （chunks/list / chunks/editor）。
 *
 * 样式归属：页面样式仍由主 bundle 的 styles.css 注入（宿主按 data-plugin
 * 标记认领），本 chunk 只挂既有类名，不建 style 元素。props 只收纯数据与回调：
 * 模型关联消费 onRegistryView 返回的 RegistryView DTO，两页的详情 / 卡片消费
 * onPromptLineage 返回的 PromptLineageView DTO（提示词预览的 agent 名单仍过渡读
 * ControlSnapshot），不拿 client / service 对象。
 */
export { ModelRegistryView } from './model-links.tsx'
export { PromptRegistryView } from './prompts.tsx'
