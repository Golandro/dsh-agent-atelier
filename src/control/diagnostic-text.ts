/**
 * 诊断文案的渲染点翻译（票 #105）。
 *
 * 服务端在 wire 上并行给 `messageKey` + `params`，`message` 原样保留（ADR-0010）。
 * 本模块是**两翼共用的那一份翻译**：拿得到键就翻，拿不到（或键不在这份闭集里）
 * 就退回调用方给的原文。翻译必须发生在渲染点——进 store 前拿不到 `ctx`，切语言
 * 也不重取快照；而在错误通道里统一翻译会被 import 矩阵挡住。
 *
 * ## 为什么住在控制层
 *
 * 两个界面翼（`src/client/features/` 主壳与 `src/client/chunks/registry/` 发布
 * chunk）**没有任何别的共同运行期入口**：chunk 源码层只准引 `src/control/index.ts`
 * 的公共面、`chunk-contracts.ts` 与浏览器安全窄子入口（`diagnostic-text.ts` 等），
 * 主壳又引不到 chunk。所以这份纯函数（零 I/O、只依赖 contract 的形状）落在控制层，
 * 作为一条窄公共子入口被两翼共用——与 `client-errors.ts` 已有的做法同构。
 *
 * ## 为什么是 `switch` + 字面量键
 *
 * 键提取器只认字面量实参（`docs/reference/i18n.md` 的动态键禁令）：写成
 * `t(DIAGNOSTIC_KEYS[key])` 会让守卫读不到键值。逐条 `case` 既满足提取器，
 * 又顺手给出**闭集成员判定**——不在 `DiagnosticKey` 闭集里的值落进 `default`
 * 退回原文，所以键名永远不会上屏。
 *
 * 本模块有**两个**这样的 switch，各守一个闭集：{@link diagnosticText} 管 wire 上的
 * 诊断键（`DiagnosticKey`），{@link scopeNoticeText} 管界面自己产生的状态提示键
 * （`ScopeNoticeKey`，票 #108）。两个闭集不合并——合并需要把入参类型放宽成并集，
 * 那会让 `diagnosticText` 无法回答「哪些键是 wire 可能出现的」。
 */
import type { DiagnosticParams, DiagnosticWire } from '../contract/index.ts'

/** 渲染点拿到的译者座位：两翼的 `t` 都满足这个形状。 */
type DiagnosticSeat = (key: string, params?: DiagnosticParams) => string

/**
 * 一条诊断在渲染点的文案。
 *
 * @param seat - props 里的译者座位（`t`）；内部按 `(key, params) => string` 读。
 * @param wire - 带可选 `messageKey` / `params` 的 wire 载荷。
 * @param fallback - 键缺席、或键不在这份闭集里时上屏的原文（`message` / `reason`）。
 * @returns 译文；永不返回键名。
 */
export function diagnosticText(
  seat: (key: never, params?: never) => string,
  wire: DiagnosticWire,
  fallback: string,
): string {
  const key = wire.messageKey
  if (key === undefined) return fallback
  const t = seat as unknown as DiagnosticSeat
  switch (key) {
    // agent
    case 'diagnostic.agent.invalidAgentName':
      return t('diagnostic.agent.invalidAgentName', wire.params)
    case 'diagnostic.agent.reservedId':
      return t('diagnostic.agent.reservedId', wire.params)
    case 'diagnostic.agent.missingDocument':
      return t('diagnostic.agent.missingDocument', wire.params)
    case 'diagnostic.agent.misplacedFile':
      return t('diagnostic.agent.misplacedFile', wire.params)
    case 'diagnostic.agent.unexpectedId':
      return t('diagnostic.agent.unexpectedId', wire.params)
    case 'diagnostic.agent.noModelOrder':
      return t('diagnostic.agent.noModelOrder', wire.params)

    // alias
    case 'diagnostic.alias.invalidRegistry.unknownKey':
      return t('diagnostic.alias.invalidRegistry.unknownKey', wire.params)
    case 'diagnostic.alias.invalidRegistry.keyDeclaredTwice':
      return t('diagnostic.alias.invalidRegistry.keyDeclaredTwice', wire.params)
    case 'diagnostic.alias.invalidRegistry.notAMapping':
      return t('diagnostic.alias.invalidRegistry.notAMapping', wire.params)
    case 'diagnostic.alias.invalidRegistry.modelDeclaredTwice':
      return t('diagnostic.alias.invalidRegistry.modelDeclaredTwice', wire.params)
    case 'diagnostic.alias.invalidRegistry.modelNameReserved':
      return t('diagnostic.alias.invalidRegistry.modelNameReserved', wire.params)
    case 'diagnostic.alias.invalidRegistry.modelMustBeMapping':
      return t('diagnostic.alias.invalidRegistry.modelMustBeMapping', wire.params)
    case 'diagnostic.alias.invalidRegistry.modelUnknownField':
      return t('diagnostic.alias.invalidRegistry.modelUnknownField', wire.params)
    case 'diagnostic.alias.invalidRegistry.modelRequiresProvider':
      return t('diagnostic.alias.invalidRegistry.modelRequiresProvider', wire.params)
    case 'diagnostic.alias.invalidRegistry.modelRequiresModel':
      return t('diagnostic.alias.invalidRegistry.modelRequiresModel', wire.params)
    case 'diagnostic.alias.invalidRegistry.aliasDeclaredTwice':
      return t('diagnostic.alias.invalidRegistry.aliasDeclaredTwice', wire.params)
    case 'diagnostic.alias.invalidRegistry.aliasNameReserved':
      return t('diagnostic.alias.invalidRegistry.aliasNameReserved', wire.params)
    case 'diagnostic.alias.invalidRegistry.aliasMustBeList':
      return t('diagnostic.alias.invalidRegistry.aliasMustBeList', wire.params)
    case 'diagnostic.alias.invalidRegistry.aliasMustNameOneModel':
      return t('diagnostic.alias.invalidRegistry.aliasMustNameOneModel', wire.params)
    case 'diagnostic.alias.invalidRegistry.aliasDuplicateTarget':
      return t('diagnostic.alias.invalidRegistry.aliasDuplicateTarget', wire.params)
    case 'diagnostic.alias.invalidRegistry.modelAvailableMustBeBoolean':
      return t('diagnostic.alias.invalidRegistry.modelAvailableMustBeBoolean', wire.params)

    // finding
    case 'diagnostic.finding.unknownAlias.builtInAliasNeedsDefaultPair':
      return t('diagnostic.finding.unknownAlias.builtInAliasNeedsDefaultPair', wire.params)
    case 'diagnostic.finding.unknownAlias.notInRegistry':
      return t('diagnostic.finding.unknownAlias.notInRegistry', wire.params)
    case 'diagnostic.finding.unknownModelTarget':
      return t('diagnostic.finding.unknownModelTarget', wire.params)
    case 'diagnostic.finding.rawModelEscape':
      return t('diagnostic.finding.rawModelEscape', wire.params)
    case 'diagnostic.finding.aliasFanIn':
      return t('diagnostic.finding.aliasFanIn', wire.params)
    case 'diagnostic.finding.poolMixedModels':
      return t('diagnostic.finding.poolMixedModels', wire.params)
    case 'diagnostic.finding.poolMixedGroups':
      return t('diagnostic.finding.poolMixedGroups', wire.params)

    // write
    case 'diagnostic.write.unknownAgent.agentMismatch':
      return t('diagnostic.write.unknownAgent.agentMismatch', wire.params)
    case 'diagnostic.write.unknownBlock.noFrontmatterBlock':
      return t('diagnostic.write.unknownBlock.noFrontmatterBlock', wire.params)
    case 'diagnostic.write.invalidField.unknownField':
      return t('diagnostic.write.invalidField.unknownField', wire.params)
    case 'diagnostic.write.invalidField.mustBeString':
      return t('diagnostic.write.invalidField.mustBeString', wire.params)
    case 'diagnostic.write.invalidField.spawnMustBeSpawnOrFork':
      return t('diagnostic.write.invalidField.spawnMustBeSpawnOrFork', wire.params)
    case 'diagnostic.write.invalidField.mustBeArrayOfStrings':
      return t('diagnostic.write.invalidField.mustBeArrayOfStrings', wire.params)
    case 'diagnostic.write.invalidEdit.aliasTargetEmpty':
      return t('diagnostic.write.invalidEdit.aliasTargetEmpty', wire.params)
    case 'diagnostic.write.invalidEdit.aliasTargetUnknown':
      return t('diagnostic.write.invalidEdit.aliasTargetUnknown', wire.params)
    case 'diagnostic.write.invalidEdit.modelRequiresProviderAndModel':
      return t('diagnostic.write.invalidEdit.modelRequiresProviderAndModel', wire.params)
    case 'diagnostic.write.invalidEdit.layerUnavailable':
      return t('diagnostic.write.invalidEdit.layerUnavailable', wire.params)
    case 'diagnostic.write.invalidEdit.aliasReservedName':
      return t('diagnostic.write.invalidEdit.aliasReservedName', wire.params)
    case 'diagnostic.write.invalidEdit.invalidEntryName':
      return t('diagnostic.write.invalidEdit.invalidEntryName', wire.params)
    case 'diagnostic.write.invalidEdit.aliasesSectionMissing':
      return t('diagnostic.write.invalidEdit.aliasesSectionMissing', wire.params)
    case 'diagnostic.write.invalidEdit.aliasNotInFile':
      return t('diagnostic.write.invalidEdit.aliasNotInFile', wire.params)
    case 'diagnostic.write.invalidEdit.modelsSectionMissing':
      return t('diagnostic.write.invalidEdit.modelsSectionMissing', wire.params)
    case 'diagnostic.write.invalidEdit.modelNotInFile':
      return t('diagnostic.write.invalidEdit.modelNotInFile', wire.params)
    case 'diagnostic.write.invalidEdit.aliasAlreadyExists':
      return t('diagnostic.write.invalidEdit.aliasAlreadyExists', wire.params)
    case 'diagnostic.write.invalidEdit.modelAlreadyExists':
      return t('diagnostic.write.invalidEdit.modelAlreadyExists', wire.params)
    case 'diagnostic.write.conflict.changedOnDisk':
      return t('diagnostic.write.conflict.changedOnDisk', wire.params)
    case 'diagnostic.write.notFound.fileDisappeared':
      return t('diagnostic.write.notFound.fileDisappeared', wire.params)
    case 'diagnostic.write.notFound.entryMissing':
      return t('diagnostic.write.notFound.entryMissing', wire.params)
    case 'diagnostic.write.readOnly.notUserEditable':
      return t('diagnostic.write.readOnly.notUserEditable', wire.params)

    // segment
    case 'diagnostic.segment.aliasMismatch':
      return t('diagnostic.segment.aliasMismatch', wire.params)
    case 'diagnostic.segment.missingFromAssembly':
      return t('diagnostic.segment.missingFromAssembly', wire.params)

    // lint
    case 'diagnostic.lint.volatileBeforeStable':
      return t('diagnostic.lint.volatileBeforeStable', wire.params)

    // preview
    case 'diagnostic.preview.missing.noControlService':
      return t('diagnostic.preview.missing.noControlService', wire.params)
    case 'diagnostic.preview.missing.noLiveSession':
      return t('diagnostic.preview.missing.noLiveSession', wire.params)
    case 'diagnostic.preview.missing.noScopedContext':
      return t('diagnostic.preview.missing.noScopedContext', wire.params)
    case 'diagnostic.preview.missing.noModelSelection':
      return t('diagnostic.preview.missing.noModelSelection', wire.params)
    case 'diagnostic.preview.missing.noToolsService':
      return t('diagnostic.preview.missing.noToolsService', wire.params)
    case 'diagnostic.preview.missing.noSystemPromptService':
      return t('diagnostic.preview.missing.noSystemPromptService', wire.params)
    case 'diagnostic.preview.missing.chainExhausted':
      return t('diagnostic.preview.missing.chainExhausted', wire.params)
    case 'diagnostic.preview.missing.registryUnreadable':
      return t('diagnostic.preview.missing.registryUnreadable', wire.params)
    case 'diagnostic.preview.missing.noEffectiveConfig':
      return t('diagnostic.preview.missing.noEffectiveConfig', wire.params)
    case 'diagnostic.preview.notes.freshness':
      return t('diagnostic.preview.notes.freshness', wire.params)
    case 'diagnostic.preview.notes.noAtelierSections':
      return t('diagnostic.preview.notes.noAtelierSections', wire.params)
    case 'diagnostic.preview.notes.noPromptLedger':
      return t('diagnostic.preview.notes.noPromptLedger', wire.params)
    case 'diagnostic.preview.notes.summonMaskUnapplied':
      return t('diagnostic.preview.notes.summonMaskUnapplied', wire.params)
    case 'diagnostic.preview.notes.tierChainExhausted':
      return t('diagnostic.preview.notes.tierChainExhausted', wire.params)
    case 'diagnostic.preview.notes.tierEmpty':
      return t('diagnostic.preview.notes.tierEmpty', wire.params)
    case 'diagnostic.preview.notes.tierStatic':
      return t('diagnostic.preview.notes.tierStatic', wire.params)
    case 'diagnostic.preview.notes.staticConfigSource':
      return t('diagnostic.preview.notes.staticConfigSource', wire.params)
    case 'diagnostic.preview.sideEffects.executesWaterfall':
      return t('diagnostic.preview.sideEffects.executesWaterfall', wire.params)
    case 'diagnostic.preview.sideEffects.notSideEffectFree':
      return t('diagnostic.preview.sideEffects.notSideEffectFree', wire.params)
    case 'diagnostic.preview.sideEffects.pointInTime':
      return t('diagnostic.preview.sideEffects.pointInTime', wire.params)


    default:
      // 宿主比本包新：键不认识。上屏原文，绝不把键名漏出去。
      return fallback
  }
}

/* ── 界面状态提示（票 #108）───────────────────────────────────────────
 *
 * `ScopeNotice` 不是诊断：它没有 wire、没有 `code`，是界面自己算出来的状态提示。
 * 但它照抄了 `DiagnosticWire` 的形状（`{text, textKey?, params?}`），所以翻译
 * 与诊断走同一条路——**渲染点翻**，数据层只带键与参数。
 *
 * 为什么数据层不带座位：`STALE_SCOPE_NOTICE` 是模块级 `Object.freeze` 字面量，
 * 在模块加载期就算出来了，那时没有 `t`；而且 `ui-core` 是纯函数层（只 import
 * 一个类型），给它塞座位等于让纯函数层依赖 UI 层的字典，方向反了。
 */

/**
 * 一条界面状态提示在渲染点的文案。
 *
 * **⚠️ 别把下面这个 switch 合并进 `diagnosticText`（#108 的裁定，captain 已复核）。**
 *
 * 两个函数看起来几乎一样，但守的是**两个不同的闭集**：`diagnosticText` 守
 * `DiagnosticKey`（wire 上的诊断键），这里守 `ScopeNoticeKey`（界面自己产生的
 * 状态提示键）。合并必须把入参类型放宽成 `DiagnosticKey | ScopeNoticeKey`，那样
 * `diagnosticText` 就不再能回答「哪些键是 wire 可能出现的」——**那条不变式是
 * #98 的全部价值**（`ScopeNoticeKey ⊆ AtelierKey` 的子集断言也依赖它）。
 *
 * 同样的理由让 `ScopeNoticeKey` 独立成表，没有塞进 `DiagnosticKeyTable`：那张表
 * 每行对应一个 wire 上的 `code`，这些提示没有 code。
 *
 * 与 `diagnosticText` 相同的两条性质仍然成立，且由同一处代码保证：
 *
 * 1. **不出现 `t(变量)`**：每条键一个 `case`，提取器看得见字面量；
 * 2. **键不认识就退回原文**：`default` 返回 `notice.text`，键名永不上屏。
 *
 * @param seat - props 里的译者座位（`t`）。
 * @param notice - `{text, textKey?, params?}` 的提示载荷。
 * @returns 译文；`textKey` 缺席或不在闭集里时退回 `notice.text`。
 */
export function scopeNoticeText(
  seat: (key: never, params?: never) => string,
  notice: {
    readonly text: string
    readonly textKey?: string | undefined
    readonly params?: DiagnosticParams | undefined
  },
): string {
  const key = notice.textKey
  if (key === undefined) return notice.text
  const t = seat as unknown as DiagnosticSeat
  switch (key) {
    case 'scopeNotice.listUnavailable':
      return t('scopeNotice.listUnavailable', notice.params)
    case 'scopeNotice.fellBackToUser':
      return t('scopeNotice.fellBackToUser', notice.params)
    case 'scopeNotice.projectRoot.path':
      return t('scopeNotice.projectRoot.path', notice.params)
    case 'scopeNotice.staleRemembered':
      return t('scopeNotice.staleRemembered', notice.params)
    default:
      // 键不在闭集里（第三方构造的 notice）：上屏原文，绝不把键名漏出去。
      return notice.text
  }
}
