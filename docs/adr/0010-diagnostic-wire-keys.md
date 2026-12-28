# 0010 — 诊断跨 wire 键化：并行字段，`message` 永久保留

地图 #86 裁决（#89 / #87 / #91）。本仓的服务端诊断要在中文与英文界面下都读得通，而**宿主 Node 半边没有 i18n**（`dsh-client-locale` 的 node 侧只注册设置命名空间）。

## 背景

- 诊断从 `src/control` / `src/catalog` / `src/resolve` / `src/assembly` / `src/dsh/host` 产生，经 wire 到 UI 渲染。
- 服务端目录的 CJK 字面量实测为 **0**（含汉字的行全在注释里）——诊断本来就是英文。**但「服务端诊断」不等于这几个目录**：wire 上另有 23 条中文，分布在 `dsh/host` 15 / `assembly` 4 / `contract` 3 / `dsh/client` 1，其中 **20 条今天就在中文用户眼前**。
- 按「输出位、中英文一视同仁」的判据（#91），服务端翼在输出位的是 **142 条**（中文 23 + 纯 ASCII 119）。
- `code` 已经是稳定的机器键（8 个诊断族里 6 个自带闭集），但**不能当文案键**：`invalid-registry` 一码覆盖 20 条语法诊断，`io-error` 覆盖任意 OS 错误串。

## 决策

**wire 上并行加 `messageKey` + `params`，`message` 原样保留。**

1. **两个正交的轴**：`code` 是机器分支（闭集联合类型，UI 用它做徽标与分支），`messageKey` 是文案键。不合并、不互相推导。
2. **`message` 永久保留**：日志面、测试面继续读它；它同时是**键缺失时的兜底**——永不把键名上屏。
3. **翻译发生在 UI 渲染点**：不在进入 store 前（那里拿不到 `ctx`，且切换语言不会重取快照），不在 `client-errors.ts` 统一翻译（那里被 import 矩阵挡住，chunk 只准引 control 公共入口）。**修订（#173，2026-12-20）**：chunk 运行期现可引 control 的浏览器安全窄子入口（含 `diagnostic-text.ts`），但翻译仍只在渲染点发生，结论不变。
4. **参数原样透传**：模型名、路径、文件名、行号、上限数字直接进 `params`。枚举词（`ChainSkipReason` / `RouteHealth` / 层名）不进 wire 参数，继续由 UI 侧的 `healthLabel` / `registryLayerLabel` 翻。
5. **服务端做到 tier A**：用户可达的 100 条（删 `promptShadowLabel` 后 98）。协议面 42 条（`wire.ts` 37 + `ui-host.ts` 5）是首方客户端构造不出来的请求，按**函数形状**豁免（`fail()` 第 3 参），不按文件路径放行。

## 后果

- **`message` 与 `messageKey` 会漂移**。这是接受的代价：两者服务于不同的消费者，漂移的表现是「日志读到的英文与界面读到的译文措辞不同」，不是错误。
- **frontmatter 那 19 条暂不键化**：它们被 `problems.join('; ')` 拼进 `AgentDiagnostic.message` 与 `WriteRejection.message`，键化会迫使契约从「拼好的串」改成「数组」，代价最大。
- **`ChainResolutionFailure.message` 与 `AssemblyLint.message` 不键化**：前者是整链报告，后者已有 `code` / `channel` / `section` 够 UI 自行组装。
- **ADR-0005 的红线**：诊断从不进写面。写面的 `push()` 有 4 处在拼文档原文（`registry-edit.ts:236/238/279/280`）+ 1 处拼装配（`src/control/document/compose.ts:74`）。任何「扫全部 `push` 字面量」的批量替换会当场破坏逐字节往返。诊断里**引用**文档片段的地方必须作为参数原样透传。
- **字典增量**：tier A 100 键，zh+en gzip **6 240 B**，相对 #93 已定的字典体量是 +31%，相对 `lib/client.js` 现 53 475 B gzip 是 +11.7%。

## Considered Options

- **替换 `message` 为 `{key, params}`**：撞 ADR-0006「只增不改」，且同批断 19 处测试断言。拒绝。
- **用 `code` 直接当文案键**：被 1:N 证伪——`invalid-registry` 一码 20 条文案、`io-error` 是任意 OS 串。拒绝。
- **`LocalizedText` 式映射**：要求服务端持有字典，而宿主 Node 半边没有 `ctx.locale`。拒绝。
- **在 `client-errors.ts` 统一翻译**：被 import 矩阵挡住（chunk 只准引 `control/index.ts` 与 `chunk-contracts.ts`）。**修订（#173，2026-12-20）**：矩阵现放行 control 浏览器安全窄子入口，但统一翻译仍违反「渲染点才能读当前 locale」的边界。拒绝。
- **只做 23 条中文**：与「输出位、中英文一视同仁」的判据自相矛盾。拒绝。