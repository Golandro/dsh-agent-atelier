/**
 * Chinese dictionary — the source language and the **single key truth**.
 *
 * `AtelierKey = keyof typeof zh`: no generated file, no second key list.
 * Only the keys this ticket's surface uses; later batches append their own.
 * Keys must pass the host's `LOCALE_KEY` shape
 * (`/^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$/`) and follow
 * `<area>.<subject>.<role>` (#87).
 */
export const zh = {
  'panel.title': '智能体工坊',
  'panel.tabs.label': '智能体工坊视图',
  'panel.tab.agents': '智能体',
  'panel.tab.models': '模型关联',
  'panel.tab.prompts': '系统提示词',
  'panel.tab.history': '操作历史',
  'panel.refresh.label': '刷新目录',
  'panel.refresh.hint': '刷新目录（invalidate）',
  'panel.refresh.busy': '刷新中…',
  'panel.refresh.failed': '刷新失败：{message}',
  'panel.placeholder.title': '从左侧选择一个智能体开始编辑。',
  'panel.placeholder.hint': '草稿按 agent 保留；关闭编辑器不会丢弃未保存改动。',
  'panel.advisor.open': '顾问面板',
  'panel.advisor.close': '收起顾问面板',
  'shell.loading': '正在加载智能体…',
  'shell.retry': '重试',
  'shell.snapshot.failed': '快照加载失败：{message}',
} as const

/** Every UI key the atelier ships (derived, never hand-maintained). */
export type AtelierKey = keyof typeof zh

/**
 * The dictionary type handed to the translator seat: the `as const` literal
 * object, **not** `Record<AtelierKey, string>`.
 *
 * The widening matters: placeholder extraction (`Placeholders`) reads the
 * template literal type of each value, and `string` has none — a widened
 * dictionary would silently collapse every key into the no-parameter family
 * and make the parameter overload unreachable.
 */
export type AtelierDict = typeof zh