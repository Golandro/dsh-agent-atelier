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
  // 共享展示词助手（票 #100）：层标签 / 健康字段 / 链跳过原因。
  // 这些键由 registry chunk 的三个助手消费；中文值必须与迁移前逐字一致。
  'registry.layer.projectDsh': 'project · .dsh',
  'registry.layer.userDsh': 'user · ~/.dsh',
  'registry.layer.builtIn': 'built-in',
  'registry.health.active': '正常',
  'registry.health.degraded': '降级',
  'registry.health.disabled': '已停用',
  'registry.health.unknown': '未判定',
  'registry.chainSkip.hit': '本次命中',
  'registry.chainSkip.notReached': '前序目标已命中，未到达',
  'registry.chainSkip.unknownAlias': '别名不存在',
  'registry.chainSkip.unknownModel': '目标模型条目不存在',
  'registry.chainSkip.unavailable': 'available:false，解析时跳过',
  'registry.chainSkip.notAllowed': '不在允许的路线内',
  'registry.chainSkip.unsupportedEffort': '不支持该 reasoning effort',
  // 批次一（票 #101）：ui-react 的挂载器 / 选择器、编辑器 chunk、列表 chunk、
  // 模型行组件。中文值必须与迁移前逐字一致（渲染结果逐字不变的验收口径）。
  // ── 编辑器挂载器（主 bundle）──
  'editor.mount.loading': '编辑器加载中…',
  'editor.mount.failed': '编辑器加载失败：{message}',
  // ── 编辑器 chunk（命令式 DOM，座位经 DocumentEditorOptions 线程）──
  'editor.document.ariaLabel': '{name} 定义文件',
  'editor.block.kindFrontmatter': 'front-matter',
  'editor.block.stateDirty': '未保存',
  'editor.block.stateSaved': '已保存',
  'editor.block.rangeHint': '组合文档中的全局行范围',
  'editor.block.save': '保存',
  'editor.block.saveHint': '只回写此块',
  'editor.block.revert': '回退',
  'editor.block.revertHint': '撤回此块的未保存改动',
  // ── 列表 chunk ──
  'list.title': '智能体',
  'list.view.group': 'Agent 列表视图',
  'list.view.content': '内容',
  'list.view.compact': '紧凑',
  'list.search.placeholder': '搜索名称 / 描述',
  'list.search.label': '搜索 agent',
  'list.filter.layer.label': '按层级筛选',
  'list.filter.layer.all': '全部层级',
  'list.filter.layer.workspace': 'workspace',
  'list.filter.layer.user': 'user',
  'list.filter.layer.bundled': 'bundled',
  'list.sort.label': '排序字段',
  'list.sort.field.name': '名称',
  'list.sort.field.layer': '层级',
  'list.sort.field.issues': '诊断',
  'list.sort.field.models': '模型数',
  'list.sort.option': '按{field}',
  'list.sort.ascHint': '升序（点击切降序）',
  'list.sort.descHint': '降序（点击切升序）',
  'list.sort.asc': '升序',
  'list.sort.desc': '降序',
  'list.filter.issues.only': '仅问题',
  'list.empty.noAgents': '没有发现任何 agent',
  'list.empty.noMatches': '没有匹配的 agent',
  'list.empty.clear': '清空筛选',
  'list.rows.label': 'Agent 列表',
  // 层标签（长形，title / aria-label 用）与短标签（行首 tag 文本）。短标签同时
  // 是 CSS 类名的一部分，类名仍由 layerTag() 返回原值，这里只取展示词。
  'list.layer.projectDsh': 'workspace · .dsh',
  'list.layer.projectAgents': 'workspace · .agents',
  'list.layer.userDsh': 'user · ~/.dsh',
  'list.layer.userAgents': 'user · ~/.agents',
  'list.layer.bundled': 'bundled',
  'list.layerTag.workspace': 'workspace',
  'list.layerTag.user': 'user',
  'list.layerTag.bundled': 'bundled',
  // 行组件：读屏名、状态标题、空描述与属性链前缀（属性链本身在守卫的
  // 「函数调用即停」盲区里，按 captain 的提醒一并键化）。
  'list.row.ariaLabel': '{name}，{layer}，{errors} 个错误 {hints} 个提示',
  'list.row.statusTitle': '{errors} 个错误 · {hints} 个提示',
  'list.row.noDiagnostics': '无诊断',
  'list.row.noDescription': '（无描述）',
  'list.row.noModel': '无',
  'list.row.attrs.model': '模型 {chain}',
  'list.row.attrs.tools': '工具 {tools}',
  'list.row.attrs.skills': '技能 {skills}',
  // ── registry 挂载器与模型行 ──
  'registry.mount.models.loading': '模型关联加载中…',
  'registry.mount.models.failed': '模型关联加载失败：{message}',
  'registry.mount.prompts.loading': '系统提示词加载中…',
  'registry.mount.prompts.failed': '系统提示词加载失败：{message}',
  'registry.row.route.undeclared': '未声明路线',
  // ── 工作空间选择器（含 workspaceChoiceLabel 这个守卫盲区助手）──
  'workspace.list.label': '工作空间',
  'workspace.trigger.label': '工作空间：{label}',
  'workspace.trigger.title': '工作空间：{path}',
  'workspace.scope.userOnly': '只扫用户级与随包根',
  'workspace.choice.user': '用户全局',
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