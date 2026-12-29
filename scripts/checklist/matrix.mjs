/**
 * import 矩阵检查（ticket 16 / 17）：TS AST 判定，不读 `lib/`。
 *
 * 扫描根为 `src/`；泛 UI 与三个 chunk 源码统一归 client 层。
 * 入口授权唯一真相是 ENTRY_AUTHORIZATION（#282 / #284 / W1-1）：目标文件 → 允许的
 * 运行期消费层 / 纯类型消费层；层 entries/typeEntries 与导出视图均由它派生。
 * 层归属按最长前缀；跨层运行期边只准 entries，纯类型边可落在 entries ∪ typeEntries；
 * browserSafe 层运行期边目标也必须是 browserSafe 层（闭包守卫共用同一 layerOf）。
 * `@deepseek-ai/*` 的边界按翼分（ADR-0012）：宿主翼（dsh/host）
 * 只认 cordis 且 type-only，另对 `dsh-typert-protocol` 开运行期例外（#197 / ADR-0004
 * 修订，用途 RemoteError）；浏览器翼（client / dsh/client / 三个 chunk）放开 type-only，
 * 运行期只对宿主平台模块 `ui-primitives` 开例外；node:fs 只在 providers/dsh/host。
 */
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { PRIMITIVES_EXTERNALS, PLATFORM_EXTERNALS } from '../platform-runtime.mjs'
import { listFiles } from './files.mjs'
import { parseSourceFile } from './parse-cache.mjs'
import { ROOT } from './paths.mjs'
import { dim, red } from './ui.mjs'

/**
 * 单一入口授权表（#282 / #284 / W1-1）：目标文件 → 允许的运行期消费层 / 纯类型消费层。
 * 各层 entries / typeEntries、导出视图 PUBLIC_ENTRIES / CLIENT_ENTRIES / CHUNK_ENTRIES 与
 * dsh/client、dsh/host 的 entries 全部由它派生；新增或调整入口只改这里与 self-test。
 */
const ENTRY_AUTHORIZATION = {
  'src/contract/index.ts': { runtime: ['yaml', 'catalog', 'resolve', 'providers', 'assembly', 'control', 'control/policy-management', 'control/model-group', 'control/client-contract', 'control/document', 'control/write-kernel', 'client', 'dsh/client', 'dsh/host', 'entry'], typeOnly: [] },
  'src/yaml/index.ts': { runtime: ['catalog', 'control', 'control/document', 'control/write-kernel', 'dsh/host', 'entry'], typeOnly: [] },
  'src/catalog/index.ts': { runtime: ['control', 'control/model-group', 'control/document', 'control/write-kernel', 'dsh/host', 'entry'], typeOnly: [] },
  'src/catalog/ports.ts': { runtime: ['providers', 'control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/resolve/index.ts': { runtime: ['control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/providers/index.ts': { runtime: ['control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/providers/fs/index.ts': { runtime: ['control', 'dsh/host', 'entry'], typeOnly: [] },
  'src/assembly/index.ts': { runtime: ['dsh/host', 'entry'], typeOnly: [] },
  // 浏览器各层只准 type-only 引 control barrel（运行期值走授权表里的浏览器安全目标）。
  'src/control/index.ts': { runtime: ['dsh/host', 'entry'], typeOnly: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'dsh/client'] },
  // 浏览器安全子层对下列父 control 文件只作纯类型引用（子层 typeEntries 精确授权）。
  // #302：调用合同 / 读契约 / 写契约 / registry 编辑契约 / 组操作与组写契约的纯类型模块。
  'src/control/client-contract/call-contract.ts': { runtime: [], typeOnly: ['control'] },
  'src/control/client-contract/capabilities.ts': { runtime: [], typeOnly: ['control'] },
  'src/control/client-contract/read-contract.ts': { runtime: [], typeOnly: ['control'] },
  'src/control/write-kernel/write-contract.ts': { runtime: [], typeOnly: ['control', 'control/client-contract', 'control/model-group'] },
  'src/control/write-kernel/registry-edit-contract.ts': { runtime: [], typeOnly: ['control', 'control/client-contract'] },
  'src/control/write-kernel/index.ts': { runtime: ['control', 'control/model-group'], typeOnly: [] },
  'src/control/limits.ts': { runtime: ['control/write-kernel'], typeOnly: [] },
  'src/control/model-group/group-operation.ts': { runtime: [], typeOnly: ['control/client-contract'] },
  'src/control/model-group/group-write-contract.ts': { runtime: [], typeOnly: ['control/client-contract'] },
  'src/control/document/types.ts': { runtime: [], typeOnly: ['control', 'control/client-contract', 'control/write-kernel'] },
  'src/control/endpoint.ts': { runtime: [], typeOnly: ['control/client-contract'] },
  'src/control/session.ts': { runtime: [], typeOnly: ['control/client-contract'] },
  'src/control/health-observation.ts': { runtime: [], typeOnly: ['control/client-contract'] },
  'src/control/registry-view.ts': { runtime: [], typeOnly: ['control/client-contract'] },
  'src/control/prompt-lineage.ts': { runtime: [], typeOnly: ['control/client-contract'] },

  // #303：可选能力端口迁入 browser-safe client-contract 子层；浏览器层经精确窄入口消费守卫。
  'src/control/client-contract/agent-read-port.ts': { runtime: ['client'], typeOnly: [] },
  'src/control/client-contract/agent-resource-read-port.ts': { runtime: [], typeOnly: [] },
  // #305：共享纯适配器 helper（cwd 优先级与 group-selection 转换）；父 control 内存适配器运行期消费。
  'src/control/client-contract/call-scope.ts': { runtime: ['control'], typeOnly: [] },
  'src/control/client-contract/group-selection-client.ts': { runtime: ['control'], typeOnly: [] },
  'src/control/client-contract/diagnostic-read-port.ts': { runtime: ['client'], typeOnly: [] },
  'src/control/client-contract/group-availability-port.ts': { runtime: ['client'], typeOnly: [] },
  'src/control/client-contract/group-selection-port.ts': { runtime: [], typeOnly: [] },
  'src/control/client-contract/prompt-lineage-port.ts': { runtime: ['client'], typeOnly: [] },
  'src/control/client-contract/read-token-port.ts': { runtime: [], typeOnly: [] },
  'src/control/client-contract/registry-view-port.ts': { runtime: ['client'], typeOnly: [] },
  'src/control/client-contract/structural-slice.ts': { runtime: ['client'], typeOnly: [] },
  'src/control/client-contract/group-selection-frames.ts': { runtime: [], typeOnly: ['control'] },
  // control/client-contract 子层公共入口：父 control 聚合入口消费它，浏览器层不拿 barrel。
  'src/control/client-contract/index.ts': { runtime: ['control'], typeOnly: [] },
  // control/document 子层公共入口：父 control 运行期委托，浏览器安全子层仅纯类型消费（不进入运行期闭包）。
  'src/control/document/index.ts': { runtime: ['control', 'control/write-kernel'], typeOnly: ['control/client-contract'] },
  'src/control/client-contract/client-errors.ts': { runtime: ['control', 'control/policy-management', 'control/model-group', 'control/document', 'control/write-kernel', 'client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'entry'], typeOnly: [] },
  'src/control/client-contract/diagnostic-text.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'entry'], typeOnly: [] },
  'src/control/client-contract/endpoint-operations.ts': { runtime: ['dsh/client', 'dsh/host', 'entry'], typeOnly: [] },
  'src/control/client-contract/http-client.ts': { runtime: ['client', 'dsh/client', 'entry'], typeOnly: [] },
  'src/control/client-contract/preview.ts': { runtime: [], typeOnly: ['control'] },
  'src/control/client-contract/query.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry', 'entry'], typeOnly: [] },
  'src/control/client-contract/read-resources.ts': { runtime: ['control'], typeOnly: ['control/document', 'control/write-kernel'] },
  'src/control/client-contract/resource-write-port.ts': { runtime: ['control'], typeOnly: [] },
  'src/control/client-contract/resource-write-outcome.ts': { runtime: ['control'], typeOnly: [] },
  'src/control/client-contract/result-validation.ts': { runtime: ['control', 'control/client-contract', 'dsh/host'], typeOnly: [] },
  'src/control/client-contract/rpc-client.ts': { runtime: ['client', 'dsh/client', 'entry'], typeOnly: [] },
  'src/control/client-contract/surface.ts': { runtime: ['client', 'dsh/client', 'entry'], typeOnly: [] },
  // #308：策略管理 / 模型组子包公共入口与模型组纯读窄入口。
  'src/control/policy-management/index.ts': { runtime: ['control', 'control/model-group'], typeOnly: [] },
  'src/control/model-group/index.ts': { runtime: ['control'], typeOnly: [] },
  'src/control/model-group/read.ts': { runtime: ['control'], typeOnly: ['control/client-contract'] },
  'src/dsh/host/index.ts': { runtime: ['entry'], typeOnly: [] },
  'src/dsh/client/chunk-contracts.ts': { runtime: ['client', 'client/chunk-editor', 'client/chunk-list', 'client/chunk-registry'], typeOnly: [] },
  'src/dsh/client/chunk-loader.ts': { runtime: ['client'], typeOnly: [] },
  'src/dsh/client/slot-contracts.ts': { runtime: ['client'], typeOnly: [] },
  'src/client/index.ts': { runtime: ['dsh/client'], typeOnly: [] },
}

const CHUNK_LAYER_NAMES = ['client/chunk-editor', 'client/chunk-list', 'client/chunk-registry']

// #302 / #288：control 源码的运行期 + 纯类型导入图必须零强连通分量；
// 调用合同叶子只准 type-import 下列领域类型模块，反向禁止领域模块导入叶子与端口定义。
const CONTROL_SOURCE_PREFIX = 'src/control/'
const CALL_CONTRACT_FILE = 'src/control/client-contract/call-contract.ts'
const CAPABILITIES_FILE = 'src/control/client-contract/capabilities.ts'
const STRUCTURAL_SLICE_FILE = 'src/control/client-contract/structural-slice.ts'
const LEGACY_SNAPSHOT_FILE = 'src/control/client-contract/legacy-snapshot.ts'
// #305：legacy 快照组合只准 HTTP / RPC legacy 兼容外层导入，新能力模块与后续 W3/W4 子包禁止依赖。
const LEGACY_SNAPSHOT_IMPORTERS = new Set([
  LEGACY_SNAPSHOT_FILE,
  'src/control/client-contract/http-legacy.ts',
  'src/control/client-contract/rpc-legacy.ts',
])
// #306：写内核子包隔离。内核只准依赖所列窄入口 / 子包公共入口；父层与模型组
// 只准经内核 public entry（index.ts）消费；model-group 子层不得被内核引用。
const WRITE_KERNEL_DIR = 'src/control/write-kernel/'
const WRITE_KERNEL_ENTRY = 'src/control/write-kernel/index.ts'
const WRITE_KERNEL_ALLOWED_TARGETS = new Set([
  'src/control/limits.ts',
  'src/control/document/index.ts',
  'src/control/client-contract/client-errors.ts',
])
// #308：模型组 / 策略管理子包与纯读窄入口边界。
const MODEL_GROUP_DIR = 'src/control/model-group/'
const MODEL_GROUP_INDEX = 'src/control/model-group/index.ts'
const MODEL_GROUP_READ_ENTRY = 'src/control/model-group/read.ts'
const POLICY_MANAGEMENT_DIR = 'src/control/policy-management/'
const POLICY_MANAGEMENT_ENTRY = 'src/control/policy-management/index.ts'
// #296 / #308 / #310：父层纯关系与投影文件只消费同代输入 / catalog 纯叶子 /
// 模型组纯读窄入口，不得反向引写内核、策略管理、模型组公共入口或父层写面。
const RELATION_PROJECTION_FILES = new Set([
  'src/control/registry-relation.ts',
  'src/control/registry-view.ts',
  'src/control/prompt-lineage.ts',
  'src/control/read-manifest.ts',
  'src/control/agent-diagnostics.ts',
])
// 父层写面 / 写编排文件；纯投影只能读取同代输入，不能反向依赖写面实现。
const PARENT_WRITE_FACE_FILES = new Set([
  'src/control/core.ts',
  'src/control/legacy-writes.ts',
  'src/control/resource-projection.ts',
  'src/control/limits.ts',
  'src/control/client.ts',
  'src/control/endpoint.ts',
])
// 写内核禁止引用的父层运行期模块（白名单 limits.ts 是唯一允许的父层窄入口）。
const WRITE_KERNEL_FORBIDDEN_NAMES = new Set([
  'src/control/index.ts',
  'src/control/core.ts',
  'src/control/endpoint.ts',
  'src/control/client.ts',
  'src/control/legacy-writes.ts',
  'src/control/resource-projection.ts',
  'src/control/registry-relation.ts',
  'src/control/registry-view.ts',
  'src/control/prompt-lineage.ts',
  'src/control/read-manifest.ts',
  'src/control/agent-diagnostics.ts',
  'src/control/health-observation.ts',
  'src/control/resolve.ts',
  'src/control/session.ts',
  'src/control/session-agent.ts',
  'src/control/summon.ts',
  'src/control/failures.ts',
])
// #310：control 根目录责任制（#297）：根层只允许 18 个明确责任文件，直属
// 子包目录与文档不在扫描面；新能力一律进 src/control/<domain>/ 子包目录。
export const CONTROL_ROOT_ALLOWED_FILES = new Set([
  'src/control/index.ts',
  'src/control/core.ts',
  'src/control/endpoint.ts',
  'src/control/client.ts',
  'src/control/legacy-writes.ts',
  'src/control/resource-projection.ts',
  'src/control/limits.ts',
  'src/control/registry-relation.ts',
  'src/control/registry-view.ts',
  'src/control/prompt-lineage.ts',
  'src/control/read-manifest.ts',
  'src/control/agent-diagnostics.ts',
  'src/control/health-observation.ts',
  'src/control/resolve.ts',
  'src/control/session.ts',
  'src/control/session-agent.ts',
  'src/control/summon.ts',
  'src/control/failures.ts',
])
const CALL_CONTRACT_ALLOWED_TARGETS = new Set([
  'src/control/document/types.ts',
  'src/control/write-kernel/write-contract.ts',
  'src/control/write-kernel/registry-edit-contract.ts',
  'src/control/client-contract/read-contract.ts',
  'src/control/session.ts',
])
const CONTROL_PORT_FILES = new Set([
  'src/control/client-contract/agent-read-port.ts',
  'src/control/client-contract/agent-resource-read-port.ts',
  'src/control/client-contract/diagnostic-read-port.ts',
  'src/control/client-contract/group-availability-port.ts',
  'src/control/client-contract/group-selection-port.ts',
  'src/control/client-contract/prompt-lineage-port.ts',
  'src/control/client-contract/read-token-port.ts',
  'src/control/client-contract/registry-view-port.ts',
  'src/control/client-contract/preview.ts',
  'src/control/client-contract/resource-write-port.ts',
])
// 端口运行期只可导入共享切片 helper；其余出边必须是对领域类型模块的 pure type import。
const PORT_ALLOWED_RUNTIME_TARGETS = new Set([STRUCTURAL_SLICE_FILE])
const PORT_ALLOWED_TYPE_TARGETS = new Set([
  'src/contract/index.ts',
  'src/control/client-contract/call-contract.ts',
  'src/control/client-contract/read-contract.ts',
  'src/control/client-contract/read-resources.ts',
  'src/control/document/types.ts',
  'src/control/write-kernel/write-contract.ts',
  'src/control/write-kernel/registry-edit-contract.ts',
  'src/control/model-group/group-write-contract.ts',
  'src/control/client-contract/group-selection-frames.ts',
  'src/control/session.ts',
  'src/control/prompt-lineage.ts',
  'src/control/registry-view.ts',
])
// 只有端口定义自身、能力聚合、共享切片、三适配器与聚合入口可以导入调用合同叶子、端口定义或聚合/切片。
const CONTRACT_IMPORTERS = new Set([
  ...CONTROL_PORT_FILES,
  'src/control/client-contract/resource-write-outcome.ts',
  CAPABILITIES_FILE,
  'src/control/client.ts',
  'src/control/client-contract/http-client.ts',
  'src/control/client-contract/http-legacy.ts',
  'src/control/client-contract/rpc-client.ts',
  'src/control/client-contract/rpc-legacy.ts',
  'src/control/index.ts',
  'src/control/client-contract/index.ts',
])

function targetsForLayer(layerName, kind) {
  return Object.entries(ENTRY_AUTHORIZATION)
    .filter(([, auth]) => auth[kind].includes(layerName))
    .map(([target]) => target)
}

function surfaceForLayers(layerNames) {
  return Object.entries(ENTRY_AUTHORIZATION)
    .filter(([, auth]) => layerNames.some((name) => auth.runtime.includes(name) || auth.typeOnly.includes(name)))
    .map(([target]) => target)
}

function surfaceForLayer(layerName) {
  return surfaceForLayers([layerName])
}

/** 公共入口视图：入口层完整接触面（由 ENTRY_AUTHORIZATION 派生）。 */
export const PUBLIC_ENTRIES = surfaceForLayer('entry')

/** client 主壳的跨包接触面（entries ∪ typeEntries，由授权表派生）。 */
export const CLIENT_ENTRIES = surfaceForLayer('client')

/** 三个发布 chunk 的跨包接触面（entries ∪ typeEntries，由授权表派生）。 */
export const CHUNK_ENTRIES = surfaceForLayers(CHUNK_LAYER_NAMES)

/**
 * 平台注入的运行时模块白名单：`react` 本体，以及 automatic JSX 转换合成的
 * `react/jsx-runtime`。后者不出现在源码 AST 里（转译期才合成），所以必须写进
 * 白名单，否则它是一条未被守卫覆盖的运行时依赖。
 *
 * **单一真相**（票 #110 → #151 Q19-2）：整份平台 external 清单取
 * `scripts/platform-runtime.mjs`，不在这里抄第二份。「矩阵放行哪些 external」与
 * 「构建把哪些标成 external」是同一个决定，抄两份就会漂移成「守卫说允许、产物却没这个
 * external」或反过来。
 */
export const PLATFORM_RUNTIME = PLATFORM_EXTERNALS

/**
 * 浏览器翼允许运行期 import 的宿主包（#151 Q4 / Q9）：只有宿主平台模块
 * `ui-primitives`（bare 与 `/client` 子路径）。
 */
export const HOST_RUNTIME = PRIMITIVES_EXTERNALS

/**
 * 宿主翼（dsh/host）运行期例外（#197 / ADR-0004 修订）：只有 Typert protocol，
 * 用途是 `RemoteError`（失败沿用 Typert 形状，ADR-0013 §3）。服务仍按可选读取，
 * 包进 `peerDependencies`；其余宿主包照旧拒绝，浏览器翼不获得此例外。
 */
export const DSH_HOST_RUNTIME = ['@deepseek-ai/dsh-typert-protocol']

/** #254: the one server-only digest dependency and its only allowed file. */
export const DIGEST_DEPENDENCY = '@napi-rs/blake-hash'
export const DIGEST_HELPER_FILE = 'src/catalog/digest.ts'

/**
 * 每层的依赖面：`dir` 内部深引用随便（与最长前缀归属一致）；跨层运行期只准 `entries`，
 * 跨层纯类型边可落在 `entries ∪ typeEntries`；`entries` / `typeEntries` 由
 * ENTRY_AUTHORIZATION 派生；`browserSafe` 缺省 false，为 true 时 node 必须为空、
 * cordis 必须 false、不得允许摘要依赖，且运行期相对边目标层也必须 browserSafe；
 * `node` 列出允许的 `node:` 模块（true = 全部）；`cordis` = 允许 `@deepseek-ai/cordis`
 * 且仅 type-only（Q5 的运行期 `Service` 例外在 P2 生效）；`external` = 由宿主
 * 平台注入的运行时模块白名单（client 层的 `react` 与 automatic JSX 合成的
 * `react/jsx-runtime` 都由模块加载器提供，打包时保持 external）；
 * `thirdParty` = 浏览器 chunk：第三方库随 chunk 打包（自带 vendor）；
 * 摘要依赖 `@napi-rs/blake-hash` 只允许进入 catalog 私有摘要 helper（#254），
 * 其余层与文件一律禁止，客户端/浏览器运行期不可达；
 * `hostTypeOnly` = 浏览器翼（client / dsh/client / 三个 chunk）：`@deepseek-ai/*` 放开
 * type-only import（#151 Q6，编译期拿到宿主真实声明）；`hostRuntime` 列出该层允许运行期
 * import 的宿主包——只有宿主平台模块 `ui-primitives`，且只在主 bundle 源与 list / registry chunk；
 * 缺省即「只准 type-only」。宿主翼（dsh/host）仍只认 cordis 且 type-only；
 * 运行期上再开 `DSH_HOST_RUNTIME` 的 protocol 例外（#197 / ADR-0004 修订）。
 */
const IMPORT_MATRIX = [
  { name: 'contract', dir: 'src/contract/', node: [], cordis: false, browserSafe: true },
  // Shared raw-YAML text surgery: browser-safe, no host, used by both wings.
  { name: 'yaml', dir: 'src/yaml/', node: [], cordis: false, browserSafe: true },
  // Domain package: discovery, document/registry readers, roots, and the fs ports.
  { name: 'catalog', dir: 'src/catalog/', node: ['node:path', 'node:os'], cordis: false },
  // Pure model-chain resolution and failure-ledger projection; injected data only.
  { name: 'resolve', dir: 'src/resolve/', node: [], cordis: false },
  { name: 'providers', dir: 'src/providers/', node: true, cordis: false },
  { name: 'assembly', dir: 'src/assembly/', node: [], cordis: false },
  // Browser-safe control subpackage: the browser runtime closure lands here; this
  // sublayer references the parent control layer type-only, while the parent
  // runtime consumes this sublayer's authorized entries.
  { name: 'control/client-contract', dir: 'src/control/client-contract/', node: [], cordis: false, browserSafe: true },
  // Server-side document deep module: block composition, detail same-source checks
  // and v1 single-slot chunk helpers; runtime dependencies are catalog and the
  // contract slot constant.
  { name: 'control/document', dir: 'src/control/document/', node: [], cordis: false },
  // Server-side write kernel subpackage: per-core lock/invalidation, resource
  // apply and shared baseline/leaf helpers; parent control consumes only index.ts.
  { name: 'control/write-kernel', dir: 'src/control/write-kernel/', node: ['node:path'], cordis: false },
  // #308: policy-manager registry / ownership / capability routing (contract-only).
  { name: 'control/policy-management', dir: 'src/control/policy-management/', node: [], cordis: false },
  // #308: model-group pure core, group reads, managed route and generic manager.
  { name: 'control/model-group', dir: 'src/control/model-group/', node: ['node:path'], cordis: false },
  { name: 'control', dir: 'src/control/', node: ['node:path'], cordis: false },
  // 发布 chunk 是 client 包的子层而非独立包：源码层保留各自的封口，防止互相或向主壳回流；
  // 产物层允许 Vite 拆出共享 chunk。
  { name: 'client/chunk-editor', dir: 'src/client/chunks/editor/', node: [], cordis: false, thirdParty: true, hostTypeOnly: true, browserSafe: true },
  { name: 'client/chunk-list', dir: 'src/client/chunks/list/', node: [], cordis: false, thirdParty: true, hostTypeOnly: true, hostRuntime: HOST_RUNTIME, browserSafe: true },
  { name: 'client/chunk-registry', dir: 'src/client/chunks/registry/', node: [], cordis: false, thirdParty: true, hostTypeOnly: true, hostRuntime: HOST_RUNTIME, browserSafe: true },
  { name: 'client', dir: 'src/client/', node: [], cordis: false, external: PLATFORM_RUNTIME, hostTypeOnly: true, hostRuntime: HOST_RUNTIME, browserSafe: true },
  { name: 'dsh/client', dir: 'src/dsh/client/', node: [], cordis: false, external: PLATFORM_RUNTIME, hostTypeOnly: true, browserSafe: true },
  { name: 'dsh/host', dir: 'src/dsh/host/', node: true, cordis: true, hostRuntime: DSH_HOST_RUNTIME },
  { name: 'entry', dir: null, node: [], cordis: false },
].map((layer) => ({
  ...layer,
  browserSafe: layer.browserSafe === true,
  entries: targetsForLayer(layer.name, 'runtime'),
  typeEntries: targetsForLayer(layer.name, 'typeOnly'),
}))

/** 矩阵扫描根：所有运行时代码（含发布 chunk 源码）都在 src/ 的领域包内。 */
const MATRIX_ROOTS = ['src']

function readTextIfPresent(root, file) {
  try {
    return readFileSync(join(root, file), 'utf8')
  } catch {
    return undefined
  }
}

/** 相对 import/export 的仓库内目标（POSIX 形式），矩阵与新闭包守卫共用。 */
function resolveRelativeTarget(root, importer, source) {
  return relative(root, resolve(root, dirname(importer), source)).split('\\').join('/')
}

/** browserSafe 判定单一入口：矩阵、配置自检与闭包守卫共用。 */
function isBrowserSafe(layer) {
  return layer?.browserSafe === true
}

/**
 * browserSafe 层运行期闭包守卫（#284 / W1-1）：与矩阵共用 layerOf 与同一判定，
 * 从 browserSafe 层全部文件（不再只从手写窄入口）出发沿 runtime 边遍历；
 * type-only 边跳过，错误带传递链。
 */
function browserSafeClosureProblems(root, layers, sourceFiles) {
  const problems = []
  const safeStarts = sourceFiles.filter((file) => isBrowserSafe(layerOf(file, layers)))
  const textCache = new Map()
  const textOf = (file) => {
    if (!textCache.has(file)) textCache.set(file, readTextIfPresent(root, file))
    return textCache.get(file)
  }
  for (const entry of safeStarts) {
    const entryText = textOf(entry)
    if (entryText === undefined) continue
    const visited = new Set([entry])
    const walk = (file, text, chain) => {
      for (const imp of scanImports(file, text)) {
        if (!imp.runtime) continue
        if (imp.source.startsWith('node:')) {
          problems.push(`浏览器安全闭包：${[...chain, imp.source].join(' -> ')}（browserSafe 层运行期闭包引入 node 模块）`)
          continue
        }
        if (imp.source === DIGEST_DEPENDENCY) {
          problems.push(`浏览器安全闭包：${[...chain, imp.source].join(' -> ')}（browserSafe 层运行期闭包引入摘要依赖）`)
          continue
        }
        if (!imp.source.startsWith('.')) continue
        const target = resolveRelativeTarget(root, file, imp.source)
        const targetLayer = layerOf(target, layers)
        if (!isBrowserSafe(targetLayer)) {
          const reason = targetLayer === undefined ? '目标不在任何层' : `运行期进入非 browserSafe 层 ${targetLayer.name}`
          problems.push(`浏览器安全闭包：${[...chain, target].join(' -> ')}（${reason}）`)
          continue
        }
        const targetText = textOf(target)
        if (targetText === undefined) continue
        if (visited.has(target)) continue
        visited.add(target)
        walk(target, targetText, [...chain, target])
      }
    }
    walk(entry, entryText, [entry])
  }
  return [...new Set(problems)]
}

/**
 * #302 / #288：control 源码的运行期 + 纯类型导入图必须零强连通分量。
 * edges 是文件 → 相对导入目标集合（含类型边与运行期边）；只保留 control 目录内的节点。
 */
function controlImportCycleProblems(edges, sourceFiles) {
  const controlFiles = sourceFiles.filter((file) => file.startsWith(CONTROL_SOURCE_PREFIX))
  const controlSet = new Set(controlFiles)
  const graph = new Map(controlFiles.map((file) => [file, [...(edges.get(file) ?? [])].filter((target) => controlSet.has(target) && target !== file)]))
  let nextIndex = 0
  const indexes = new Map()
  const low = new Map()
  const onStack = new Set()
  const stack = []
  const problems = []
  const strong = (node) => {
    indexes.set(node, nextIndex)
    low.set(node, nextIndex)
    nextIndex += 1
    stack.push(node)
    onStack.add(node)
    for (const next of graph.get(node) ?? []) {
      if (!indexes.has(next)) {
        strong(next)
        low.set(node, Math.min(low.get(node), low.get(next)))
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node), indexes.get(next)))
      }
    }
    if (low.get(node) !== indexes.get(node)) return
    const component = []
    while (true) {
      const member = stack.pop()
      onStack.delete(member)
      component.push(member)
      if (member === node) break
    }
    if (component.length > 1) {
      const members = [...component].sort()
      problems.push('控制类型环：' + members.join(' -> ') + '（control 运行期 + 纯类型导入图必须零强连通分量）')
    }
  }
  for (const file of controlFiles) if (!indexes.has(file)) strong(file)
  for (const file of controlFiles) {
    if ([...(edges.get(file) ?? [])].includes(file)) {
      problems.push('控制类型环：' + file + ' -> ' + file + '（文件不得导入自身）')
    }
  }
  return problems
}

/** 节点带 export 修饰符且不是 declare 时算运行期导出（interface / type 不列入）。 */
function runtimeExportLines(fileName, text) {
  const sourceFile = parseSourceFile(fileName, text)
  const lineOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  const hasExport = (node) => {
    const modifiers = (typeof ts.canHaveModifiers === 'function' && ts.canHaveModifiers(node) ? ts.getModifiers(node) : node.modifiers) ?? []
    return modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) && !modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)
  }
  const lines = []
  const visit = (node) => {
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier !== undefined) return // export-from 由 scanImports 判运行期
      if (node.isTypeOnly) return
      const clause = node.exportClause
      if (clause !== undefined && ts.isNamedExports(clause) && (clause.elements.length === 0 || clause.elements.every((element) => element.isTypeOnly))) return
      lines.push(lineOf(node))
      return
    }
    if (ts.isExportAssignment(node)) {
      lines.push(lineOf(node))
      return
    }
    if ((ts.isVariableStatement(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) && hasExport(node)) {
      lines.push(lineOf(node))
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return lines
}

/**
 * #302 / #288：调用合同叶子出边与反向依赖守卫。
 * - 叶子（若存在；真实仓库必须存在且非空）只能 type-import 领域类型模块、零运行期导出；
 * - 只有端口定义、三适配器与聚合入口可导入调用合同叶子或端口定义文件。
 */
function callContractProblems(root, sourceFiles, scannedImports) {
  const problems = []
  const fileSet = new Set(sourceFiles)
  const realRepo = root === ROOT
  if (!fileSet.has(CALL_CONTRACT_FILE)) {
    if (realRepo) problems.push('调用合同叶子：缺少 ' + CALL_CONTRACT_FILE + '（真实仓库必须存在该纯类型叶子）')
  } else {
    const text = readFileSync(join(root, CALL_CONTRACT_FILE), 'utf8')
    const imports = scannedImports.get(CALL_CONTRACT_FILE) ?? scanImports(CALL_CONTRACT_FILE, text)
    for (const imp of imports) {
      const where = CALL_CONTRACT_FILE + ':' + imp.line
      const target = imp.source.startsWith('.')
        ? resolveRelativeTarget(root, CALL_CONTRACT_FILE, imp.source)
        : imp.source
      if (imp.runtime) {
        problems.push('调用合同叶子：' + where + ' 运行期出边 "' + imp.source + '"（叶子只准 import type，零运行期导出/导入）')
      }
      if (!CALL_CONTRACT_ALLOWED_TARGETS.has(target)) {
        problems.push('调用合同叶子：' + where + ' 出边 "' + imp.source + '" 不是领域类型模块（只准 ' + [...CALL_CONTRACT_ALLOWED_TARGETS].join(' / ') + '）')
      }
    }
    for (const line of runtimeExportLines(CALL_CONTRACT_FILE, text)) {
      problems.push('调用合同叶子：' + CALL_CONTRACT_FILE + ':' + line + ' 必须零运行期导出（叶子只放 interface / type）')
    }
    if (realRepo && imports.length === 0) {
      problems.push('调用合同叶子：' + CALL_CONTRACT_FILE + ' 没有指向领域类型的出边（发现面空转）')
    }
  }
  for (const rel of sourceFiles) {
    if (!rel.startsWith(CONTROL_SOURCE_PREFIX)) continue
    for (const imp of scannedImports.get(rel) ?? []) {
      if (!imp.source.startsWith('.')) continue
      const target = resolveRelativeTarget(root, rel, imp.source)
      if (
        target !== CALL_CONTRACT_FILE
        && target !== CAPABILITIES_FILE
        && target !== STRUCTURAL_SLICE_FILE
        && !CONTROL_PORT_FILES.has(target)
      ) continue
      if (CONTRACT_IMPORTERS.has(rel)) continue
      problems.push('控制合同反向依赖：' + rel + ':' + imp.line + ' 导入 "' + imp.source + '"（只有端口定义、能力聚合、共享切片、三适配器与聚合入口可导入合同/端口/聚合/切片文件）')
    }
  }
  return problems
}

/**
 * #303 / #289：端口归属与方向守卫。
 * - 10 个能力端口全部位于 browser-safe client-contract 子层并登记窄入口；
 * - 端口零运行期父层/适配器出边（运行期只可导入共享切片 helper），
 *   纯类型出边只能是领域类型模块；
 * - 共享切片 helper 位于 browser-safe 层且无外部依赖；
 * - ControlClientWithCapabilities 是唯一全能力聚合：纯类型、包含冻结
 *   ControlClient 与全部 10 个端口。
 */
function controlPortProblems(root, layers, sourceFiles, scannedImports) {
  const problems = []
  const fileSet = new Set(sourceFiles)
  const realRepo = root === ROOT
  for (const portFile of CONTROL_PORT_FILES) {
    if (!fileSet.has(portFile)) {
      if (realRepo) problems.push('控制端口：缺少 ' + portFile + '（端口必须在 browser-safe client-contract 子层）')
      continue
    }
    const portLayer = layerOf(portFile, layers)
    if (!isBrowserSafe(portLayer)) {
      problems.push('控制端口：' + portFile + ' 必须在 browserSafe 层（当前为 ' + (portLayer?.name ?? '不在任何层') + '）')
    }
    if (realRepo && ENTRY_AUTHORIZATION[portFile] === undefined) {
      problems.push('控制端口：' + portFile + ' 缺少 ENTRY_AUTHORIZATION 窄入口登记')
    }
    const text = readFileSync(join(root, portFile), 'utf8')
    const imports = scannedImports.get(portFile) ?? scanImports(portFile, text)
    for (const imp of imports) {
      const where = portFile + ':' + imp.line
      const target = imp.source.startsWith('.')
        ? resolveRelativeTarget(root, portFile, imp.source)
        : imp.source
      if (imp.runtime) {
        if (!PORT_ALLOWED_RUNTIME_TARGETS.has(target)) {
          problems.push('控制端口：' + where + ' 运行期出边 "' + imp.source + '"（端口运行期只可导入共享切片 helper，禁止父 control / 适配器 / 其他运行期模块）')
        }
      } else if (!PORT_ALLOWED_TYPE_TARGETS.has(target)) {
        problems.push('控制端口：' + where + ' 纯类型出边 "' + imp.source + '" 不是领域类型模块')
      }
    }
  }

  if (realRepo && !fileSet.has(STRUCTURAL_SLICE_FILE)) {
    problems.push('控制切片：缺少 ' + STRUCTURAL_SLICE_FILE + '（共享结构切片 helper 必须存在）')
  }
  if (fileSet.has(STRUCTURAL_SLICE_FILE)) {
    const sliceLayer = layerOf(STRUCTURAL_SLICE_FILE, layers)
    if (!isBrowserSafe(sliceLayer)) {
      problems.push('控制切片：' + STRUCTURAL_SLICE_FILE + ' 必须在 browserSafe 层（当前为 ' + (sliceLayer?.name ?? '不在任何层') + '）')
    }
    if (realRepo && ENTRY_AUTHORIZATION[STRUCTURAL_SLICE_FILE] === undefined) {
      problems.push('控制切片：' + STRUCTURAL_SLICE_FILE + ' 缺少 ENTRY_AUTHORIZATION 窄入口登记')
    }
    const text = readFileSync(join(root, STRUCTURAL_SLICE_FILE), 'utf8')
    const imports = scannedImports.get(STRUCTURAL_SLICE_FILE) ?? scanImports(STRUCTURAL_SLICE_FILE, text)
    for (const imp of imports) {
      problems.push('控制切片：' + STRUCTURAL_SLICE_FILE + ':' + imp.line + ' 不得有外部导入（共享切片 helper 必须零依赖）')
    }
  }

  if (realRepo && !fileSet.has(CAPABILITIES_FILE)) {
    problems.push('控制能力聚合：缺少 ' + CAPABILITIES_FILE + '（唯一全能力聚合必须存在）')
  }
  if (fileSet.has(CAPABILITIES_FILE)) {
    const aggregateLayer = layerOf(CAPABILITIES_FILE, layers)
    if (!isBrowserSafe(aggregateLayer)) {
      problems.push('控制能力聚合：' + CAPABILITIES_FILE + ' 必须在 browserSafe 层（当前为 ' + (aggregateLayer?.name ?? '不在任何层') + '）')
    }
    if (realRepo && ENTRY_AUTHORIZATION[CAPABILITIES_FILE] === undefined) {
      problems.push('控制能力聚合：' + CAPABILITIES_FILE + ' 缺少 ENTRY_AUTHORIZATION 窄入口登记')
    }
    const text = readFileSync(join(root, CAPABILITIES_FILE), 'utf8')
    const imports = scannedImports.get(CAPABILITIES_FILE) ?? scanImports(CAPABILITIES_FILE, text)
    const targets = new Set()
    for (const imp of imports) {
      const where = CAPABILITIES_FILE + ':' + imp.line
      const target = imp.source.startsWith('.')
        ? resolveRelativeTarget(root, CAPABILITIES_FILE, imp.source)
        : imp.source
      if (imp.runtime) {
        problems.push('控制能力聚合：' + where + ' 运行期出边 "' + imp.source + '"（全能力聚合只准 import type）')
      }
      if (target !== CALL_CONTRACT_FILE && !CONTROL_PORT_FILES.has(target)) {
        problems.push('控制能力聚合：' + where + ' 出边 "' + imp.source + '" 不是调用合同叶子或能力端口')
      }
      targets.add(target)
    }
    for (const line of runtimeExportLines(CAPABILITIES_FILE, text)) {
      problems.push('控制能力聚合：' + CAPABILITIES_FILE + ':' + line + ' 必须零运行期导出（聚合只放 type）')
    }
    if (!targets.has(CALL_CONTRACT_FILE)) {
      problems.push('控制能力聚合：未包含冻结的 ControlClient 调用合同叶子')
    }
    for (const port of CONTROL_PORT_FILES) {
      if (!targets.has(port)) problems.push('控制能力聚合：未包含能力端口 ' + port)
    }
    if (!text.includes('ControlClientWithCapabilities')) {
      problems.push('控制能力聚合：缺少 ControlClientWithCapabilities')
    }
  }
  return problems
}

/**
 * #305：legacy 快照兼容隔离。`legacy-snapshot.ts` 只准位于 browser-safe 层，
 * 只准被 HTTP / RPC legacy snapshot 外层模块导入；新能力模块与后续 W3/W4 子包禁止依赖。
 * `read-resources.ts` 不再导出 `composeControlSnapshot` / `SnapshotReadInput`。
 */
/**
 * #306：写内核子包隔离守卫。
 * - 内核只准依赖同层、授权窄入口（limits / document public entry / client-errors）与
 *   其它层已授权入口；绝不 import 父层运行期业务、策略管理子层或任何 model-group 子层。
 * - 父层模型组组写模块只准经 `src/control/write-kernel/index.ts` 公共入口消费内核
 *   （`model-group/group-write-contract.ts` 仅允许纯类型引用内核契约叶子）。
 */
function writeKernelProblems(root, layers, sourceFiles, scannedImports) {
  const problems = []
  const fileSet = new Set(sourceFiles)
  const realRepo = root === ROOT
  if (realRepo && !fileSet.has(WRITE_KERNEL_ENTRY)) {
    problems.push('写内核隔离：缺少 ' + WRITE_KERNEL_ENTRY + '（写内核公共入口必须存在）')
  }
  if (fileSet.has(WRITE_KERNEL_ENTRY)) {
    const layer = layerOf(WRITE_KERNEL_ENTRY, layers)
    if (layer === undefined || layer.browserSafe) {
      problems.push('写内核隔离：' + WRITE_KERNEL_ENTRY + ' 必须在非 browserSafe 的 control/write-kernel 层（当前为 ' + (layer?.name ?? '不在任何层') + '）')
    }
  }
  for (const rel of sourceFiles) {
    if (!rel.startsWith(CONTROL_SOURCE_PREFIX)) continue
    const imports = scannedImports.get(rel) ?? []
    if (rel.startsWith(WRITE_KERNEL_DIR)) {
      const relLayer = layerOf(rel, layers)
      const relEntries = new Set(Array.isArray(relLayer?.entries) ? relLayer.entries : [])
      const relTypeEntries = new Set(Array.isArray(relLayer?.typeEntries) ? relLayer.typeEntries : [])
      for (const imp of imports) {
        if (!imp.source.startsWith('.')) continue
        const target = resolveRelativeTarget(root, rel, imp.source)
        if (target.startsWith(WRITE_KERNEL_DIR)) continue
        const where = rel + ':' + imp.line
        if (target === 'src/control/model-group' || target.startsWith(MODEL_GROUP_DIR)) {
          problems.push('写内核隔离：' + where + ' 不得引用模型组子层 "' + imp.source + '"（model-group 子层只能单向依赖内核）')
          continue
        }
        if (target.startsWith(POLICY_MANAGEMENT_DIR)) {
          problems.push('写内核隔离：' + where + ' 不得引用策略管理子层 "' + imp.source + '"')
          continue
        }
        if (!imp.runtime && target === 'src/control/document/types.ts') continue
        if (!imp.runtime && target === 'src/control/client-contract/read-resources.ts') continue
        if (WRITE_KERNEL_ALLOWED_TARGETS.has(target) || relEntries.has(target) || (!imp.runtime && relTypeEntries.has(target))) continue
        if (WRITE_KERNEL_FORBIDDEN_NAMES.has(target)) {
          problems.push('写内核隔离：' + where + ' 不得引用父层业务/组/策略管理器模块 "' + imp.source + '"')
          continue
        }
        if (target.startsWith('src/control/') && !target.slice('src/control/'.length).includes('/')) {
          problems.push('写内核隔离：' + where + ' 不得引用父层运行期文件 "' + imp.source + '"')
          continue
        }
        if (target.startsWith('src/control/document/') || target.startsWith('src/control/client-contract/')) {
          problems.push('写内核隔离：' + where + ' 只准经授权公共入口引用子层，不得深引 "' + imp.source + '"')
          continue
        }
        problems.push('写内核隔离：' + where + ' 引用了未授权目标 "' + imp.source + '"')
      }
    }
    if (rel.startsWith(MODEL_GROUP_DIR)) {
      for (const imp of imports) {
        if (!imp.source.startsWith('.')) continue
        const target = resolveRelativeTarget(root, rel, imp.source)
        if (!target.startsWith(WRITE_KERNEL_DIR) || target === WRITE_KERNEL_ENTRY) continue
        const pureContractLeaf = rel === 'src/control/model-group/group-write-contract.ts'
          && !imp.runtime
          && target === 'src/control/write-kernel/write-contract.ts'
        if (pureContractLeaf) continue
        problems.push('写内核隔离：' + rel + ':' + imp.line + ' 模型组组写只准经内核公共入口 "' + imp.source + '" 消费内核')
      }
    }
  }
  return problems
}

/**
 * #308：model-group / policy-management 子包边界守卫。
 * - 真实仓库必须存在两子包公共入口与模型组纯读窄入口；
 * - 策略管理子包不得引模型组、不得反向引父层；
 * - 模型组子包不得反向引父层；
 * - 关系 / 投影层（registry-relation / registry-view / prompt-lineage / read-manifest /
 *   agent-diagnostics）只可消费模型组纯读窄入口，不得引用 write-kernel /
 *   policy-management 子层或父层写面；
 * - 写内核不得引用策略管理子层（已在 writeKernelProblems 拒绝）。
 */
function modelGroupProblems(root, layers, sourceFiles, scannedImports) {
  const problems = []
  const fileSet = new Set(sourceFiles)
  const realRepo = root === ROOT
  if (realRepo) {
    for (const entry of [POLICY_MANAGEMENT_ENTRY, MODEL_GROUP_INDEX, MODEL_GROUP_READ_ENTRY]) {
      if (!fileSet.has(entry)) problems.push('模型组隔离：缺少 ' + entry + '（#308 子包公共入口必须存在）')
    }
  }
  const isParentControl = (target) => target.startsWith(CONTROL_SOURCE_PREFIX)
    && !target.startsWith(MODEL_GROUP_DIR)
    && !target.startsWith(POLICY_MANAGEMENT_DIR)
    && layerOf(target, layers)?.name === 'control'
  for (const rel of sourceFiles) {
    if (!rel.startsWith(CONTROL_SOURCE_PREFIX)) continue
    const imports = scannedImports.get(rel) ?? []
    for (const imp of imports) {
      if (!imp.source.startsWith('.')) continue
      const target = resolveRelativeTarget(root, rel, imp.source)
      const where = rel + ':' + imp.line
      if (RELATION_PROJECTION_FILES.has(rel)) {
        if (target.startsWith(MODEL_GROUP_DIR) && target !== MODEL_GROUP_READ_ENTRY) {
          problems.push('模型组隔离：' + where + ' 关系/投影层只可消费模型组纯读窄入口 "' + imp.source + '"')
          continue
        }
        if (target.startsWith(WRITE_KERNEL_DIR) || target.startsWith(POLICY_MANAGEMENT_DIR)) {
          problems.push('模型组隔离：' + where + ' 关系/投影层不得引用写内核/策略管理子层 "' + imp.source + '"')
          continue
        }
        if (PARENT_WRITE_FACE_FILES.has(target)) {
          problems.push('模型组隔离：' + where + ' 关系/投影层不得运行期引用父层写面 "' + imp.source + '"')
          continue
        }
      }
      if (rel.startsWith(POLICY_MANAGEMENT_DIR)) {
        if (target.startsWith(MODEL_GROUP_DIR)) {
          problems.push('策略管理隔离：' + where + ' 不得引用模型组子层 "' + imp.source + '"')
          continue
        }
        if (isParentControl(target)) {
          problems.push('策略管理隔离：' + where + ' 不得反向引用父层 "' + imp.source + '"')
          continue
        }
      }
      if (rel.startsWith(MODEL_GROUP_DIR) && isParentControl(target)) {
        problems.push('模型组隔离：' + where + ' 不得反向引用父层 "' + imp.source + '"')
        continue
      }
    }
  }
  return problems
}

/**
 * #310 / #297：control 根目录责任制守卫。
 * 扫描 src/control/*.ts 直属文件（不含子包与文档）；白名单外直接报错并提示
 * 新能力进子包目录；真实仓库缺少白名单文件同样报错（只认 18 个责任文件）。
 */
function controlRootProblems(root, sourceFiles) {
  const problems = []
  const directFiles = sourceFiles.filter((file) => /^src\/control\/[^/]+\.tsx?$/.test(file))
  for (const file of directFiles) {
    if (CONTROL_ROOT_ALLOWED_FILES.has(file)) continue
    problems.push('control 根目录责任制：' + file + ' 不在 CONTROL_ROOT_ALLOWED_FILES 白名单（新能力请进子包目录 src/control/<domain>/，不要散落回根层）')
  }
  if (root === ROOT) {
    for (const file of CONTROL_ROOT_ALLOWED_FILES) {
      if (!sourceFiles.includes(file)) {
        problems.push('control 根目录责任制：缺少白名单责任文件 ' + file)
      }
    }
  }
  return problems
}

function legacySnapshotProblems(root, layers, sourceFiles, scannedImports) {
  const problems = []
  const fileSet = new Set(sourceFiles)
  const realRepo = root === ROOT
  if (realRepo && !fileSet.has(LEGACY_SNAPSHOT_FILE)) {
    problems.push('legacy snapshot 隔离：缺少 ' + LEGACY_SNAPSHOT_FILE + '（legacy 快照组合必须独立成模块）')
  }
  if (fileSet.has(LEGACY_SNAPSHOT_FILE)) {
    const layer = layerOf(LEGACY_SNAPSHOT_FILE, layers)
    if (!isBrowserSafe(layer)) {
      problems.push('legacy snapshot 隔离：' + LEGACY_SNAPSHOT_FILE + ' 必须在 browserSafe 层（当前为 ' + (layer?.name ?? '不在任何层') + '）')
    }
  }
  for (const rel of sourceFiles) {
    if (!rel.startsWith(CONTROL_SOURCE_PREFIX)) continue
    for (const imp of scannedImports.get(rel) ?? []) {
      if (!imp.source.startsWith('.')) continue
      const target = resolveRelativeTarget(root, rel, imp.source)
      if (target !== LEGACY_SNAPSHOT_FILE) continue
      if (LEGACY_SNAPSHOT_IMPORTERS.has(rel)) continue
      problems.push('legacy snapshot 隔离：' + rel + ':' + imp.line + ' 导入 "' + imp.source + '"（legacy-snapshot 只准 HTTP / RPC legacy snapshot 外层模块导入，新能力模块与后续 W3/W4 子包禁止依赖）')
    }
  }
  if (fileSet.has('src/control/client-contract/read-resources.ts')) {
    const text = readFileSync(join(root, 'src/control/client-contract/read-resources.ts'), 'utf8')
    if (/export\s+(?:function\s+composeControlSnapshot|interface\s+SnapshotReadInput)/.test(text)) {
      problems.push('legacy snapshot 隔离：src/control/client-contract/read-resources.ts 不得再导出 composeControlSnapshot / SnapshotReadInput')
    }
  }
  return problems
}

/**
 * 用 TypeScript AST 扫一个模块的 import/export-from：静态、副作用、动态，
 * 以及类型查询 `import('…')`（`ImportTypeNode`，含 `typeof import('…')`）。
 * 不依赖 `lib/`，也不做类型检查——`pnpm run typecheck` 负责那一层。
 *
 * type-only 判定看语法节点而不是文本：`import type`、`import { type A }`、
 * `export type` 都会被正确识别（后者在 `verbatimModuleSyntax` 下不产生运行时加载）。
 * 类型查询只出现在类型位置、编译期整条擦除，因此一律记 `runtime: false`：
 * dsh 层的 cordis type-only 例外照样放行，但跨层/宿主包/node: 的依赖方向仍受管辖
 * （否则 `type LEAK = import('../../catalog/index').X` 是静默越层通道）。
 *
 * @param {string} fileName 用于 AST 推断脚本类型（`.ts`/`.tsx`）
 * @returns {{line: number, source: string, runtime: boolean}[]}
 */
export function scanImports(fileName, text) {
  const sourceFile = parseSourceFile(fileName, text)
  const lineOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  const imports = []
  const add = (node, source, runtime) => imports.push({ line: lineOf(node), source, runtime })

  const importIsTypeOnly = (node) => {
    const clause = node.importClause
    if (clause === undefined) return false
    if (clause.isTypeOnly) return true
    // `import A, { type B } from 'x'` still needs A at runtime.
    if (clause.name !== undefined) return false
    const bindings = clause.namedBindings
    if (bindings === undefined || ts.isNamespaceImport(bindings)) return false
    return bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly)
  }

  const exportIsTypeOnly = (node) => {
    if (node.isTypeOnly) return true
    const clause = node.exportClause
    if (clause === undefined || !ts.isNamedExports(clause)) return false
    return clause.elements.length > 0 && clause.elements.every((element) => element.isTypeOnly)
  }

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text, !importIsTypeOnly(node))
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node, node.moduleSpecifier.text, !exportIsTypeOnly(node))
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      add(node, node.moduleReference.expression.text, !node.isTypeOnly)
    } else if (ts.isImportTypeNode(node)) {
      // 类型查询 `import('…')` / `typeof import('…')`：编译期擦除，故 runtime=false；
      // 但依赖方向照样受管，否则它是绕过矩阵的静默通道。
      const literal = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined
      if (literal !== undefined && ts.isStringLiteralLike(literal)) add(node, literal.text, false)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments
      if (argument !== undefined && ts.isStringLiteralLike(argument)) add(node, argument.text, true)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return imports.sort((a, b) => a.line - b.line)
}

/**
 * src/ 文件属于哪一层（最长前缀匹配，与声明顺序无关；dir === null 的入口层只精确匹配
 * src/index.ts）；不在任何层返回 undefined（本身就是要报的问题）。
 */
function layerOf(file, layers = IMPORT_MATRIX) {
  let match
  for (const layer of layers) {
    if (layer.dir === null) {
      if (file === 'src/index.ts' && match === undefined) match = layer
      continue
    }
    if (typeof layer.dir === 'string' && file.startsWith(layer.dir)) {
      if (match === undefined || match.dir === null || layer.dir.length > match.dir.length) match = layer
    }
  }
  return match
}

function normalizeLayers(layers) {
  return layers.map((layer) => ({
    ...layer,
    browserSafe: layer.browserSafe === true,
    entries: Array.isArray(layer.entries) ? layer.entries : [],
    typeEntries: Array.isArray(layer.typeEntries) ? layer.typeEntries : [],
  }))
}

/** 层配置自检：name / dir 唯一、非 null dir 以 / 结尾、browserSafe 约束；坏配置作为矩阵问题上报。 */
function layerConfigProblems(layers) {
  const problems = []
  const seenNames = new Set()
  const seenDirs = new Set()
  for (const layer of layers) {
    if (seenNames.has(layer.name)) problems.push(`矩阵配置：层名重复 "${layer.name}"`)
    seenNames.add(layer.name)
    const dirKey = layer.dir === null ? '<null>' : String(layer.dir)
    if (seenDirs.has(dirKey)) problems.push(`矩阵配置：层 dir 重复 "${layer.dir === null ? 'null' : layer.dir}"`)
    seenDirs.add(dirKey)
    if (layer.dir !== null && (typeof layer.dir !== 'string' || !layer.dir.endsWith('/'))) {
      problems.push(`矩阵配置：层 "${layer.name}" 的 dir 必须以 "/" 结尾（实际为 "${String(layer.dir)}"）`)
    }
  }
  for (const layer of layers) {
    if (!isBrowserSafe(layer)) continue
    if (!Array.isArray(layer.node) || layer.node.length !== 0) {
      problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 的 node 必须为 []`)
    }
    if (layer.cordis !== false) {
      problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 的 cordis 必须为 false`)
    }
    if (typeof layer.dir === 'string' && DIGEST_HELPER_FILE.startsWith(layer.dir)) {
      problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 不得允许摘要依赖`)
    }
    for (const entry of layer.entries) {
      const targetLayer = layerOf(entry, layers)
      if (!isBrowserSafe(targetLayer)) {
        problems.push(`矩阵配置：browserSafe 层 "${layer.name}" 的运行期 entries 指向非 browserSafe 层（${entry}）`)
      }
    }
  }
  return problems
}

/**
 * import 矩阵判定（ticket 16 / 17），AST 版。
 * 扫描根：`src/`。
 * @returns {{problems: string[], files: number, imports: number, byLayer: Record<string, number>}}
 */
export function analyzeImportMatrix(root = ROOT, options = {}) {
  const injected = options.layers !== undefined
  const layers = normalizeLayers(injected ? options.layers : IMPORT_MATRIX)
  const problems = layerConfigProblems(layers)
  const byLayer = Object.fromEntries(layers.map((layer) => [layer.name, 0]))
  let files = 0
  let imports = 0
  const sourceFiles = MATRIX_ROOTS
    .flatMap((base) => listFiles(join(root, base), join(root, base)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${base}/${f}`))
    .sort()
  const scannedImports = new Map()
  const relativeEdges = new Map()
  for (const rel of sourceFiles) {
    const layer = layerOf(rel, layers)
    if (layer === undefined) {
      problems.push(`矩阵：${rel} 不在任何层（${layers.map((item) => item.name).join('/')}，或入口 src/index.ts）`)
      continue
    }
    files += 1
    byLayer[layer.name] += 1
    const fileImports = scanImports(rel, readFileSync(join(root, rel), 'utf8'))
    scannedImports.set(rel, fileImports)
    const relativeTargets = new Set()
    for (const imp of fileImports) {
      imports += 1
      const where = `${rel}:${imp.line}`
      const source = imp.source
      if (source.startsWith('.')) {
        const target = resolveRelativeTarget(root, rel, source)
        relativeTargets.add(target)
        const targetLayer = layerOf(target, layers)
        const within = targetLayer === layer
        if (within) continue
        if (imp.runtime) {
          if (!layer.entries.includes(target)) {
            problems.push(`矩阵：${where} 相对引用 "${source}" 越层（${layer.name} 层运行期跨层只准 ${layer.entries.join(', ') || '无'}）`)
            continue
          }
          if (isBrowserSafe(layer) && !isBrowserSafe(targetLayer)) {
            problems.push(`矩阵：${where} 运行期相对引用 "${source}" 目标层 ${targetLayer?.name ?? '(不在任何层)'} 不是 browserSafe（${layer.name} 层运行期边只准落在 browserSafe 层）`)
          }
        } else if (!layer.entries.includes(target) && !layer.typeEntries.includes(target)) {
          const allowed = [...layer.entries, ...layer.typeEntries]
          problems.push(`矩阵：${where} 相对引用 "${source}" 越层（${layer.name} 层纯类型跨层只准 ${allowed.join(', ') || '无'}）`)
        }
      } else if (source.startsWith('node:')) {
        if (layer.node !== true && !layer.node.includes(source)) {
          problems.push(`矩阵：${where} 引用 "${source}"（${layer.name} 层只准 ${Array.isArray(layer.node) && layer.node.length > 0 ? layer.node.join('/') : '无 node:'}）`)
        }
      } else if (source === DIGEST_DEPENDENCY) {
        if (isBrowserSafe(layer)) {
          problems.push(`矩阵：${where} 引用外部包 "${source}"（${layer.name} 层为 browserSafe，不得允许摘要依赖）`)
        } else if (rel !== DIGEST_HELPER_FILE) {
          problems.push(`矩阵：${where} 引用外部包 "${source}"（仅 ${DIGEST_HELPER_FILE} 允许摘要依赖）`)
        }
      } else if (layer.cordis && source === '@deepseek-ai/cordis') {
        if (imp.runtime) problems.push(`矩阵：${where} 运行期引用 "${source}"（dsh 层本票只准 type-only，Q5 的运行期例外在 P2）`)
      } else if (layer.cordis && layer.hostRuntime?.includes(source) === true) {
        // 宿主翼运行期例外（#197 / ADR-0004 修订）：仅 DSH_HOST_RUNTIME 列出的包。
      } else if (layer.hostTypeOnly === true && source.startsWith('@deepseek-ai/')) {
        // 浏览器翼：type-only 放开；运行期只对宿主平台模块开例外（#151 Q4 / Q9）。
        if (imp.runtime && layer.hostRuntime?.includes(source) !== true) {
          const allowed = layer.hostRuntime === undefined
            ? '运行期一律禁止'
            : `运行期只准 ${layer.hostRuntime.join('、')}`
          problems.push(`矩阵：${where} 运行期引用宿主包 "${source}"（${layer.name} 层宿主包只准 type-only，${allowed}）`)
        }
      } else if (layer.thirdParty === true) {
        // 浏览器 chunk 自带 vendor：第三方库随包打进 chunk（宿主包已在上一分支判定）。
      } else if (Array.isArray(layer.external) && layer.external.includes(source)) {
        // 平台注入的运行时模块（react 运行时面），打包时保持 external。
      } else {
        problems.push(`矩阵：${where} 引用外部包 "${source}"（${layer.name} 层不准依赖任何包）`)
      }
    }
    relativeEdges.set(rel, relativeTargets)
  }
  problems.push(...browserSafeClosureProblems(root, layers, sourceFiles))
  problems.push(...controlImportCycleProblems(relativeEdges, sourceFiles))
  problems.push(...callContractProblems(root, sourceFiles, scannedImports))
  problems.push(...controlPortProblems(root, layers, sourceFiles, scannedImports))
  problems.push(...legacySnapshotProblems(root, layers, sourceFiles, scannedImports))
  problems.push(...writeKernelProblems(root, layers, sourceFiles, scannedImports))
  problems.push(...modelGroupProblems(root, layers, sourceFiles, scannedImports))
  problems.push(...controlRootProblems(root, sourceFiles))
  return { problems, files, imports, byLayer }
}

/** 兼容旧调用：只取违规清单。@returns {string[]} 每条 `矩阵：<file>:<line> …` */
export function checkImportMatrix(root = ROOT, options = {}) {
  return analyzeImportMatrix(root, options).problems
}

export function runMatrix({ root = ROOT, verbose = false } = {}) {
  const matrix = analyzeImportMatrix(root)
  const ok = matrix.problems.length === 0
  const notes = []
  const errors = []
  if (verbose) {
    const layers = Object.entries(matrix.byLayer).map(([name, count]) => `${name} ${count}`).join(' · ')
    notes.push(dim(`层文件数：${layers}`))
    for (const problem of matrix.problems) errors.push(`${red('✗')} ${problem}`)
  }
  return {
    kind: 'matrix',
    status: ok ? 'ok' : 'fail',
    detail: ok
      ? `依赖方向零违规（扫描 ${matrix.files} 文件 / ${matrix.imports} 条 import，含 client 三个 chunk 子层）`
      : `${matrix.problems.length} 处违规（扫描 ${matrix.files} 文件 / ${matrix.imports} 条 import）`,
    problems: matrix.problems.map((text) => ({ kind: 'matrix', text })),
    notes,
    errors,
  }
}
