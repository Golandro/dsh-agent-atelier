/**
 * Registry 展示词与 UI 身份助手（票 #196）。
 *
 * 关系行、层关系、池、组事实、计数与查询求值都由服务端 RegistryView 投影
 * 给出；本模块只保留展示/翻译助手与稳定 UI key，不再从快照推导行或求值查询。
 * 路线展示用 `formatRoute`，路线身份比较用 `sameRoute`（结构化对比，不做拼接键）。
 */
import type {
  AliasRegistryLayerSource,
  AliasRegistrySource,
  ModelRow,
  RegistryKind,
  RegistryRow,
  RegistrySpace,
} from '../../../control/index.ts'
import type { RegistryTranslator } from '../../../dsh/client/chunk-contracts.ts'

/** 稳定行身份；名称与空间一起决定 key（与服务端 DTO 的 key 同形）。 */
export function rowKey(kind: RegistryKind, space: RegistrySpace, name: string): string {
  return `${kind}:${space}:${name}`
}

/** 空间对应的文件层来源：用户空间落 user-dsh，项目与合并写入面落工作区层（project-dsh）；merged 读取本身没有单一层。 */
export function layerSourceOfSpace(space: RegistrySpace): AliasRegistryLayerSource {
  return space === 'user' ? 'user-dsh' : 'project-dsh'
}

/**
 * 层标签（展示词与原型 model.ts 一致）。
 *
 * 票 #100：助手收译者座位、返回**译文**，键字面量留在助手内部。返回键再由调用方
 * `t(helper(x))` 是动态键（提取器看不到值，#87 Q8 明令禁止），所以译者座位走参数。
 */
export function registryLayerLabel(t: RegistryTranslator, source: AliasRegistrySource): string {
  if (source === 'project-dsh') return t('registry.layer.projectDsh')
  if (source === 'user-dsh') return t('registry.layer.userDsh')
  return t('registry.layer.builtIn')
}

/**
 * 层关系的展示词（票 #103）：**switch + 字面量键**，不用常量表 + `t(TABLE[k])`。
 */
export function layerRelationLabel(t: RegistryTranslator, relation: RegistryRow['layer']): string {
  switch (relation.kind) {
    case 'shadows':
      return t('registry.relation.shadows', { count: String(relation.count) })
    case 'covers':
      return t('registry.relation.covers', { count: String(relation.count) })
    case 'covered':
      return t('registry.relation.covered')
    case 'none':
      return ''
  }
}

/** 健康字段的展示词；缺省固定为「未判定」，不是按 available 猜测。 */
export function healthLabel(t: RegistryTranslator, health: RegistryRow['health'] | undefined): string {
  switch (health) {
    case 'active':
      return t('registry.health.active')
    case 'degraded':
      return t('registry.health.degraded')
    case 'disabled':
      return t('registry.health.disabled')
    case undefined:
      return t('registry.health.unknown')
  }
}

/** 展示用的路线文本；只用于显示，不作为路线身份键。 */
export function formatRoute(route: ModelRow['route']): string {
  return `${route.provider}/${route.model}`
}

/** 结构化的路线相等判定：provider 与 model 分字段比较，避免拼接键碰撞。 */
export function sameRoute(
  left: ModelRow['route'] | undefined,
  right: ModelRow['route'] | undefined,
): boolean {
  return left !== undefined && right !== undefined && left.provider === right.provider && left.model === right.model
}
