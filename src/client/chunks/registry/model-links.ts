/**
 * 模型关联页的 UI 状态与展示词（票 #63 / #196）——纯函数，无 React、无 IO。
 *
 * 行投影、层关系、池状态、组事实、计数与查询结果都由服务端的
 * RegistryView DTO 给出；这里只保留空间/类别展示词、选中规则、空态推导、
 * 聚焦落点与行展示助手，不重跑层合并、不再在客户端过滤或排序行。
 */
import type { PanelFocus, RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type {
  AliasRegistryLayerSource,
  AliasRegistrySource,
  AliasRow,
  RegistryKind,
  RegistryRow,
  RegistrySpace,
  RegistryView,
  RegistryViewDirection,
  RegistryViewQuery,
} from '../../../control/index.ts'
import {
  formatRoute,
  layerRelationLabel,
  registryLayerLabel,
  rowKey,
} from './registry-model.ts'

/** 选中的条目身份：空间不属于身份（切空间时同一名字才是同一条目）。 */
export interface RegistrySelection {
  readonly kind: RegistryKind
  readonly name: string
}

export function selectionOfRow(row: RegistryRow): RegistrySelection {
  return { kind: row.kind, name: row.name }
}

export function selectionKey(selection: RegistrySelection, space: RegistrySpace): string {
  return rowKey(selection.kind, space, selection.name)
}

/**
 * 当前列表上真正选中的行——选中规则写死在这里，并由测试固定：
 * 1. 上一选中在本空间同类别的行里仍存在 ⇒ 保留（切空间 / 写后回读不丢选中）；
 * 2. 目标不在新空间 ⇒ 跟到第一条（空间为空才没有选中，由调用方处理）；
 * 3. 切类别 ⇒ 类别不同，按第一条。
 * 关键词与「仅异常」不参与：详情不随筛选消失（隐藏的已见行从缓存传入）。
 */
export function effectiveSelection(
  previous: RegistrySelection | null,
  allRows: readonly RegistryRow[],
  visibleRows: readonly RegistryRow[],
  kind: RegistryKind,
): RegistrySelection | null {
  if (allRows.length === 0) return null
  if (previous !== null && previous.kind === kind) {
    const hit = allRows.find((row) => row.kind === kind && row.name === previous.name)
    if (hit !== undefined) return previous
  }
  // 跟第一条按「当前可见列表」的头一行：排序/筛选后的第一行才是用户看到的第一条。
  if (visibleRows.length > 0) return selectionOfRow(visibleRows[0] as RegistryRow)
  // 筛选无命中时详情不随之消失：仍指向已知行的第一条。
  return selectionOfRow(allRows[0] as RegistryRow)
}

export interface RegistrySelectionState {
  /** 当前空间/类别的已知行：可见行 + 之前见过的行（按 key 去重）。 */
  readonly allRows: readonly RegistryRow[]
  readonly selection: RegistrySelection | null
  readonly selectedRow: RegistryRow | null
}

function mergeKnownRows(view: RegistryView, knownRows: readonly RegistryRow[]): readonly RegistryRow[] {
  if (view.counts.total === 0) return []
  const byKey = new Map<string, RegistryRow>()
  for (const row of knownRows) byKey.set(row.key, row)
  for (const row of view.rows) byKey.set(row.key, row)
  return [...byKey.values()]
}

/** 一次求值：全量已知行（选中按这一面解析）+ 可见行 + 选中行。 */
export function selectionStateOf(
  view: RegistryView,
  knownRows: readonly RegistryRow[],
  previous: RegistrySelection | null,
): RegistrySelectionState {
  const allRows = mergeKnownRows(view, knownRows)
  const selection = effectiveSelection(previous, allRows, view.rows, view.query.kind)
  const selectedRow = selection === null
    ? null
    : allRows.find((row) => row.key === selectionKey(selection, view.query.space)) ?? null
  return { allRows, selection, selectedRow }
}

/** 上下键步进：当前项不在可见行里时，向下从第一条、向上从最后一条开始。 */
export function stepSelection(
  rows: readonly RegistryRow[],
  currentKey: string | null,
  delta: 1 | -1,
): RegistrySelection | null {
  if (rows.length === 0) return null
  const index = currentKey === null ? -1 : rows.findIndex((row) => row.key === currentKey)
  const next = index < 0
    ? (delta > 0 ? 0 : rows.length - 1)
    : Math.min(rows.length - 1, Math.max(0, index + delta))
  return selectionOfRow(rows[next] as RegistryRow)
}

/**
 * 页面的三档空间展示词（票 #103：收座位、返回译文）。
 *
 * 这一组是守卫的已知盲区助手（简报 §11 / 票 #107）：调用方把它当 `h()` 子节点，
 * 守卫在函数调用处就停了。形状与 #100 的三个展示词助手一致：`t` 放第一个参数、
 * 返回译文（返回键再由调用方 `t(helper(x))` 是动态键，提取器解不出值）。
 */
export function spaceLabel(t: RegistryTranslator, space: RegistrySpace): string {
  switch (space) {
    case 'project':
      return t('registry.space.project')
    case 'user':
      return t('registry.space.user')
    case 'merged':
      return t('registry.space.merged')
  }
}

/** 空间的完整说明（分段控件的 title）。 */
export function spaceTitle(t: RegistryTranslator, space: RegistrySpace): string {
  switch (space) {
    case 'project':
      return t('registry.space.projectTitle')
    case 'user':
      return t('registry.space.userTitle')
    case 'merged':
      return t('registry.space.mergedTitle')
  }
}

/** 类别展示词（盲区助手，形状同上）。 */
export function kindNoun(t: RegistryTranslator, kind: RegistryKind): string {
  switch (kind) {
    case 'alias':
      return t('registry.kind.alias')
    case 'model':
      return t('registry.kind.model')
  }
}

/**
 * 跨页聚焦落点：目标先在当前空间找；当前空间找不到、合并空间找得到时切合并；
 * 哪里都没有 ⇒ null（目标可能还没进投影，页面等下一份响应 / 快照再消费，不丢弃）。
 * 查询由调用方经服务端投影读取；这里只保留「当前空间 → 合并」的落点规则。
 */
export interface FocusTarget {
  readonly space: RegistrySpace
  readonly kind: RegistryKind
  readonly name: string
}

export async function resolveFocusTarget(
  focus: PanelFocus,
  space: RegistrySpace,
  loadRows: (space: RegistrySpace, kind: RegistryKind) => Promise<readonly RegistryRow[]>,
): Promise<FocusTarget | null> {
  if (focus.kind !== 'alias' && focus.kind !== 'model') return null
  const kind = focus.kind
  const inSpace = await loadRows(space, kind)
  if (inSpace.some((row) => row.name === focus.name)) return { space, kind, name: focus.name }
  if (space !== 'merged') {
    const merged = await loadRows('merged', kind)
    if (merged.some((row) => row.name === focus.name)) return { space: 'merged', kind, name: focus.name }
  }
  return null
}

/** 空列表的五种原因；null = 有可见行。全部从服务端 counts / availability 事实推导。 */
export type RegistryEmptyReason =
  | 'filtered'
  | 'space-unavailable'
  | 'layer-missing'
  | 'layer-empty'
  | 'registry-empty'

/** 展示空间对应的文件层来源；`merged` 不对应单一层。 */
function layerOfSpace(space: Exclude<RegistrySpace, 'merged'>): AliasRegistryLayerSource {
  return space === 'project' ? 'project-dsh' : 'user-dsh'
}

function kindCountOf(counts: { readonly models: number; readonly aliases: number }, kind: RegistryKind): number {
  return kind === 'alias' ? counts.aliases : counts.models
}

export function emptyReasonOf(view: RegistryView, visibleRows: readonly RegistryRow[] = view.rows): RegistryEmptyReason | null {
  if (visibleRows.length > 0) return null
  if (view.counts.total > 0) return 'filtered'
  const space = view.query.space
  const kind = view.query.kind
  if (space === 'project' && !view.availability.spaces.project) return 'space-unavailable'
  if (space !== 'merged') {
    const layer = view.availability.layers[layerOfSpace(space)]
    if (!layer.present) return 'layer-missing'
  }
  if (kindCountOf(view.counts.spaces.merged, kind) === 0) return 'registry-empty'
  if (space !== 'merged') {
    const layer = view.availability.layers[layerOfSpace(space)]
    if (kindCountOf(layer, kind) === 0) return 'layer-empty'
  }
  return 'registry-empty'
}

/** 右侧空态与页脚用的分层计数；数字全部来自服务端 counts / availability。 */
export interface LayerCounts {
  readonly mergedModels: number
  readonly mergedAliases: number
  readonly projectModels: number
  readonly projectAliases: number
  readonly userModels: number
  readonly userAliases: number
  readonly projectAvailable: boolean
}

export function layerCountsOf(view: RegistryView): LayerCounts {
  return {
    mergedModels: view.counts.spaces.merged.models,
    mergedAliases: view.counts.spaces.merged.aliases,
    projectModels: view.counts.spaces.project.models,
    projectAliases: view.counts.spaces.project.aliases,
    userModels: view.counts.spaces.user.models,
    userAliases: view.counts.spaces.user.aliases,
    projectAvailable: view.availability.spaces.project,
  }
}

/** 列表查询的组装：UI 状态 → 服务端查询参数（文本按服务端口径 trim）。 */
export function registryQueryOf(input: {
  readonly space: RegistrySpace
  readonly kind: RegistryKind
  readonly text: string
  readonly sort: NonNullable<RegistryViewQuery['sort']>
  readonly direction: RegistryViewDirection
  readonly onlyIssues: boolean
}): RegistryViewQuery {
  return {
    space: input.space,
    kind: input.kind,
    text: input.text.trim(),
    sort: input.sort,
    direction: input.direction,
    onlyIssues: input.onlyIssues,
  }
}

/* ── 行展示词 ───────────────────────────────────────────────────── */

/** 层标签的 CSS 类（样式表里的 .tag-workspace / .tag-user / .tag-bundled）。 */
export function sourceTagClass(source: AliasRegistrySource): string {
  if (source === 'project-dsh') return 'tag-workspace'
  if (source === 'user-dsh') return 'tag-user'
  return 'tag-bundled'
}

/** 遮蔽关系的颜色：覆盖低层用 ok，遮蔽 / 被覆盖用 warn。 */
export function relationTagClass(kind: RegistryRow['layer']['kind']): string | null {
  if (kind === 'covers') return 'tag-ok'
  if (kind === 'shadows' || kind === 'covered') return 'tag-warn'
  return null
}

/** 别名行第一行的目标名：优先当前选中的池条目，其次声明的首目标（生效池）。 */
export function aliasTargetLabel(t: RegistryTranslator, row: AliasRow): string {
  return row.selectedTarget?.name ?? row.targets[0] ?? t('registry.row.noTarget')
}

/** 行的 provider/model 路线：模型行取声明路线；别名行取生效目标的路线。 */
export function rowRoute(row: RegistryRow): string | undefined {
  if (row.kind === 'model') return formatRoute(row.route)
  const selected = row.selectedTarget
  if (selected?.route !== undefined) return formatRoute(selected.route)
  const firstTarget = row.targets[0]
  if (firstTarget === undefined) return undefined
  const entry = row.pool.find((candidate) => candidate.name === firstTarget)
  return entry?.route === undefined ? undefined : formatRoute(entry.route)
}

/** 引用计数：别名看使用者 agent，模型条目看指向它的别名。 */
export function rowRefCount(row: RegistryRow): number {
  return row.kind === 'alias' ? row.users.length : row.aliases.length
}

export function rowRefLabel(t: RegistryTranslator, row: RegistryRow): string {
  if (row.kind === 'alias') {
    return row.users.length === 0
      ? t('registry.row.refs.unused')
      : t('registry.row.refs.agents', { count: String(row.users.length) })
  }
  return row.aliases.length === 0
    ? t('registry.row.refs.none')
    : t('registry.row.refs.aliases', { count: String(row.aliases.length) })
}

/** 行上的状态 tag（悬空 / 停用 / 只读 / 合成），顺序固定。 */
export interface RowTag {
  readonly text: string
  readonly className: string
}

export function rowIssueTags(t: RegistryTranslator, row: RegistryRow): readonly RowTag[] {
  const tags: RowTag[] = []
  if (row.kind === 'alias') {
    if (row.dangling) tags.push({ text: t('registry.tag.dangling'), className: 'tag-err' })
    if (row.disabled) tags.push({ text: t('registry.tag.targetDisabled'), className: 'tag-warn' })
    if (row.readOnly) tags.push({ text: t('registry.tag.builtInReadOnly'), className: 'tag-bundled' })
    return tags
  }
  if (row.folded) tags.push({ text: t('registry.tag.groupDisabled'), className: 'tag-warn' })
  else if (!row.available) tags.push({ text: t('registry.tag.disabled'), className: 'tag-warn' })
  if (row.synthesized) tags.push({ text: t('registry.tag.synthesized'), className: 'tag-bundled' })
  else if (row.readOnly) tags.push({ text: t('registry.tag.builtInReadOnly'), className: 'tag-bundled' })
  return tags
}

/** 行第二行的 path 文案：内置与合成条目没有文件。 */
export function rowPathLabel(t: RegistryTranslator, row: RegistryRow): string {
  if (row.path !== undefined) return row.path
  return row.kind === 'model' && row.synthesized
    ? t('registry.row.path.synthesized')
    : t('registry.row.path.builtIn')
}

/**
 * 行按钮的读屏名：名称、类别、目标/路线、计数与层信息一次读完。
 *
 * 票 #100：读屏名是**输出**，不是数据路径，所以层标签走译者座位；搜索用的
 * haystack 由服务端持有，使用层原值（见 control 关系投影）。
 */
export function rowAriaLabel(t: RegistryTranslator, row: RegistryRow): string {
  const target = row.kind === 'alias' ? aliasTargetLabel(t, row) : rowRoute(row) ?? t('registry.row.route.undeclared')
  const relation = layerRelationLabel(t, row.layer)
  return relation === ''
    ? t('registry.row.ariaLabel', {
        name: row.name,
        kind: kindNoun(t, row.kind),
        target,
        refs: rowRefLabel(t, row),
        layer: registryLayerLabel(t, row.source),
      })
    : t('registry.row.ariaLabelRelation', {
        name: row.name,
        kind: kindNoun(t, row.kind),
        target,
        refs: rowRefLabel(t, row),
        layer: registryLayerLabel(t, row.source),
        relation,
      })
}
