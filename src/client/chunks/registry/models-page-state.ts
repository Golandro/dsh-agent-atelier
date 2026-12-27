/**
 * 模型关联页的 UI 状态与 props 契约（票 #63 / #196 / #217 从 model-links.tsx 拆出）。
 *
 * 纯类型与初始值，无 React / host / IO；页面状态由 use-models-page 与
 * use-model-registry-view 两个 hook 读写。
 */
import { EMPTY_ADD_MODEL_DRAFT } from './model-detail.ts'

import type { GroupAvailabilityAction, ModelRow, PromptLineageView, RegistryKind, RegistryRow, RegistrySpace, RegistryView, RegistryViewQuery } from '../../../control/index.ts'
import type { PanelFocus, RegistryDestination, RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'
import type { AliasChainState, AliasCopyStatus } from './alias-detail.ts'
import type { AddModelDraft, ModelWriteUi } from './model-detail.ts'
import type { RegistrySelection } from './model-links.ts'

/** 列表排序轴：与 RegistryViewQuery 的 sort 词表一一对应。 */
export type RegistrySortKey = NonNullable<RegistryViewQuery['sort']>

/** 页面状态；selected 由 onSelect 单独写，其余字段走 onState 补丁。 */
export interface ModelsPageState {
  readonly space: RegistrySpace
  readonly kind: RegistryKind
  readonly text: string
  readonly sort: RegistrySortKey
  readonly direction: 'asc' | 'desc'
  readonly onlyIssues: boolean
  readonly selected: RegistrySelection | null
  readonly detailOpen: boolean
  /** 重映射预览里用户选择的 target；null = 跟当前目标。票 64 只读预览。 */
  readonly remapTarget: string | null
  /** 新增模型条目的表单是否展开（票 66）。 */
  readonly addOpen: boolean
  /** 新增表单草稿；切空间 / 切类别时清空。 */
  readonly addDraft: AddModelDraft
  /** 删除条目的二次确认是否展开（票 66）。 */
  readonly deleteConfirm: boolean
}

export const INITIAL_MODELS_PAGE_STATE: ModelsPageState = {
  space: 'merged',
  kind: 'alias',
  text: '',
  sort: 'name',
  direction: 'asc',
  onlyIssues: false,
  selected: null,
  detailOpen: true,
  remapTarget: null,
  addOpen: false,
  addDraft: EMPTY_ADD_MODEL_DRAFT,
  deleteConfirm: false,
}

export type ModelsPagePatch = Partial<Pick<ModelsPageState, 'space' | 'kind' | 'text' | 'sort' | 'direction' | 'onlyIssues' | 'detailOpen' | 'remapTarget' | 'addOpen' | 'addDraft' | 'deleteConfirm'>>

export interface ModelsPageViewProps {
  /** 译者座位（票 #100）：展示词助手收它、返回译文。 */
  readonly t: RegistryTranslator
  /** 服务端关系投影回答（行、计数、可用性、组事实与观测状态）。 */
  readonly view: RegistryView
  /** 服务端提示词继承投影（详情提示词 / 新增校验 / 重映射候选）；null = 尚未就绪或未接线。 */
  readonly lineage?: PromptLineageView | null | undefined
  /** 当前空间/类别已见过的行缓存；过滤隐藏选中行时保住详情。 */
  readonly knownRows?: readonly RegistryRow[] | undefined
  readonly state: ModelsPageState
  onState(patch: ModelsPagePatch): void
  onSelect(selection: RegistrySelection): void
  /** 按需读面（POST /agent-atelier/chain）的当前别名报告；缺省 = 未读取。 */
  readonly chain?: AliasChainState | undefined
  /** 复制名称的反馈，只对当前别名有意义。 */
  readonly copied?: AliasCopyStatus | undefined
  readonly onCopyName?: (() => void) | undefined
  readonly onRetryChain?: (() => void) | undefined
  readonly onRequestFocus?: ((focus: PanelFocus, destination?: RegistryDestination) => void) | undefined
  /** 写结果反馈（票 62 的词表）；缺省 = 没有写入进行。 */
  readonly write?: ModelWriteUi | undefined
  /** 写通道在途：禁用开关 / 删除 / 新增提交。 */
  readonly writeBusy?: boolean | undefined
  readonly onToggleAvailable?: ((row: ModelRow, available: boolean) => void) | undefined
  /** 整组可用性写面（#269）；缺席时整组开关禁用并显示未接入说明。 */
  readonly onToggleGroup?: ((group: string, action: GroupAvailabilityAction) => void) | undefined
  readonly onDeleteModel?: ((row: ModelRow) => void) | undefined
  readonly onAddModel?: ((draft: AddModelDraft) => void) | undefined
}
