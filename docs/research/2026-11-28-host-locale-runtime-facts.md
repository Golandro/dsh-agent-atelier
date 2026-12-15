# 宿主 `ctx.locale` 契约的真机实测记录（#90）

> 日期：2026-11-28。执行：lead（父会话）。
> 一手源：**本机 3808 上的本地构建版 DSH `0.2.3-alpha.2-4b399c3`**（`DSH_HOME=~/.dsh-dev`）＋ **pin 树** `.vendor/deepseek-harness`（`4b399c39a6`，与 3808 运行的是同一棵）。
> 边界：只测不改。未动 `src/` 生产代码、未注册任何字典、未改 `inject`、未装 bundle 进 profile、未 patch 宿主。探针全部落在 `.probe/`（gitignore + `scripts/checklist/scratch.mjs` 探测，票 #112 起该探测默认不跑、需 `--scratch` 显式启用），跑完删除。

## 0. 结论摘要

| # | 问题 | 结论 | 证据来自 |
| --- | --- | --- | --- |
| 1 | 能否 `inject: ['locale']` | **成立**。与到达顺序无关：cordis 按**服务**等待，consumer 先注册、provider 后到仍正确激活 | 3808 真机 + cordis 单元探针 |
| 2 | 惰性 chunk 怎么拿 `t` | **成立**（props 收 `t`），且**类型层不需要 import 宿主包**：裸 `declare module` 在 import 矩阵下**零违规**（`import()` 类型查询**不再**零违规——#97 已补该通道，见 §2.3 更正） | chunk 构建脚本 + tsc + 矩阵扫描 |
| 3 | `register` 是否强制 zh+en | **成立**，且是**编译期**强制。缺任一基线是 `TS2345`；缺键是 `TS2741`（两类错误可区分） | tsc 探针 |
| 4 | 语言切换是否自动重渲染 | **成立**，无需自己订阅 `locale/change`。切换后整站实时重渲染 | 3808 真机 + 渲染器源码 |
| 5 | 能否照抄宿主 i18n 守卫 | **函数可照抄、判定边界不可照抄**。直接跑本仓源码：117 文件 **209 处命中 / 23 文件**，含明显误报 | 宿主守卫函数实跑 |

**对 #90 工单前提的修正（重要）**：工单与 agent brief 都写「已安装宿主是 0.2.2-rc.5，alpha.2 未装进 profile」，据此要求运行时探针用 rc.5。**该前提已被证伪**：本机 3808 跑的就是 `0.2.3-alpha.2-4b399c3`（页面标题栏 `0.2.3-alpha.2-4b399c3`、`window.__DSH_BOOT__.release.version = "0.2.3-alpha.2"`、启动日志 `dshVersion: '0.2.3-alpha.2'`）。因此**五条探针全部在同一棵 alpha.2 树上取得**，不存在「两棵树别混用」的口径问题。rc.5 只是 npm `next` 标签指向的版本，与本机实际运行的宿主无关。

---

## 1. 探针一 — 能否 `inject: ['locale']`

**结论：成立。而且真正的保证不是 `immediately`，是 cordis 的服务等待。**

### 1.1 真机事实（3808）

`window.__DSH_BOOT__.entries` 里 locale 那一行：

```json
{
  "id": "@deepseek-ai/dsh-client-locale",
  "immediately": true,
  "inject": ["@deepseek-ai/dsh-client-connection", "@deepseek-ai/dsh-client-ui-renderer",
             "@deepseek-ai/dsh-client-ui-settings", "@deepseek-ai/dsh-api-remotes"]
}
```

`immediately: true` 的语义是**第一阶段预取**（先把 script 拉下来注册 factory），定义在 `packages/client/modules/src/client/manifest.ts:52`。它**不排序插件激活**——同一份 manifest 注释明确写着「Cordis activation order is unrelated and remains owned by fiber service waiting」。

### 1.2 关键实验：把顺序搞反

光看 `immediately` 无法区分「先到所以能用」与「服务等待所以能用」。所以直接测最坏情况：**consumer 先注册、provider 后提供**。

```ts
const consumer = { name: 'consumer', inject: ['locale'], apply(ctx) { log.push('consumer.apply locale=' + typeof ctx.locale) } }
const provider = { name: 'provider', apply(ctx) { ctx.provide('locale', { tag: 'real-locale' }); log.push('provider.provide') } }

const ctx = new Context()
ctx.plugin(consumer)
await sleep(50)
console.log('before provider:', JSON.stringify(log))   // []
ctx.plugin(provider)
await sleep(50)
console.log('after provider :', JSON.stringify(log))   // ["provider.provide","consumer.apply locale=object"]
```

实测输出：

```
before provider: []
after provider : ["provider.provide","consumer.apply locale=object"]
missing service: [] (empty = stays PENDING)
```

consumer 先注册时**没有报错、没有跳过、没有拿到 undefined**，而是**挂起等**；provider 一到立刻激活，且 `ctx.locale` 是真实对象。第三行是负向对照：声明一个没人提供的服务，consumer **永久 PENDING 且不执行**。

### 1.3 对本仓的含义

- 加 `inject: ['locale']` **不会**因加载顺序失败。宿主 `dsh-client-locale` 在 web-app bundle 里，是必备件（`packages/bundle/web-app/cordis.patch.yml`），本仓面板一定等得到它。
- 本仓当前 `inject = ['slots']`（`src/dsh/client/index.ts:41`）改成 `['slots', 'locale']` 是安全的。
- **不要**依赖 `immediately` 来做顺序假设。那是预取优化，不是排序契约。

---

## 2. 探针二 — 惰性 chunk 怎么拿 `t`

**结论：成立。chunk 通过 props 收 `t`；且类型层可以做到不 import 任何宿主包。**

### 2.1 硬约束：factory 只收到 `require`

本仓 chunk 的注册形状由 `scripts/build-chunks.mjs` 生成：

```js
window.__ModuleLoader__.load({ id: "<pkg>", chunk: "client.list.js", factory: (require) => { ... } })
```

（`scripts/build-chunks.mjs:67`）主包的 factory 同样只收 `require`（`scripts/build-client.mjs:154`）。**chunk 里拿不到 cordis ctx**，这是模块加载器的形状决定的，不是配置问题。宿主自己的 chunk 一样受限。

### 2.2 宿主的解法：字典在主包，`t` 走 props

宿主 PDF / 终端 chunk 都是「主包 `ctx.locale.register`，chunk 用 `PropsLocale<ns>` 从 props 拿 `t`」，chunk 内部从不碰 `ctx.locale`。本仓三个 chunk 的结构与之一致——它们本来就是从 props 收 `AgentListViewProps` / `RegistryViewProps` 的（`src/dsh/client/chunk-contracts.ts:102`），加一个 `t` 字段是同一个通道。

### 2.3 类型层的真问题：`PropsLocale` 要 import 宿主包吗

这是 #92 记下的阻塞点。宿主把 `t` 的键类型放在 `@deepseek-ai/dsh-client-ui-slots` 的 `LocaleNamespaceMap` 里（`packages/client/ui-slots/src/client/index.ts:39`），而本仓 import 矩阵**禁止任何层 import `@deepseek-ai/*`**（`scripts/checklist/matrix.mjs:183-188`，chunk 子层 `thirdParty: true` 时明拒）。

**实测：不需要 import 也能声明合并。** 两个变体：

```ts
// A. 裸 declare module —— 一条 import 都没有
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap { 'atelier.list': 'title' | 'search' }
}
type Keys = import('@deepseek-ai/dsh-client-ui-slots').LocaleKeysOf<'atelier.list'>
const k: Keys = 'title'

// B. import type 变体
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
```

用矩阵自己的 `scanImports()` 扫这两个文件：

```
p2-augment.ts      []                                                              ← 零 import，零违规
p2-import-type.ts  [{"line":1,"source":"@deepseek-ai/dsh-client-ui-slots","runtime":false}]  ← 一条 type-only
```

**A 变体完全不产生 import 声明**，因为 `declare module 'x'` 在无 import 的 .ts 里是**模块增强**语法，不是 import；`import('x').T` 是类型查询，也归 TS 擦除。

> **更正（#97，2026-11-29）**：上面「A 零违规」成立的前提是**当时的矩阵不看 `ImportTypeNode`**。那是缺口不是许可：`scanImports` 现在也认类型查询（`runtime: false`），所以 `type Keys = import('@deepseek-ai/dsh-client-ui-slots').LocaleKeysOf<'atelier.list'>` 在禁止宿主包的层（chunk / client 主壳 / contract 等）会被判「引用宿主包 / 引用外部包」。**仍然成立的是**「声明合并不需要 import」——`declare module` 那段本身零 import；**不再成立的是**「类型查询能白拿 `LocaleKeysOf`」：要用 `LocaleKeysOf` 就得在该层引宿主包，矩阵会拦。dsh 层的 `typeof import('@deepseek-ai/cordis')` 例外不受影响（type-only 仍放行）。

> 这条修正了 #92 的部分前提：#92 说「参数级类型安全必须引 ui-slots，而没有任何层可以引它」。**声明合并本身不需要引**。真正的代价是：`LocaleNamespaceMap` 的键 union 声明必须落在**每个需要类型化 `t` 的层**（裸 augmentation 是全局的，写一次即可），而 `PropsLocale` 这类**已导出的别名**用不上——它需要 `import type`。但自己写等价类型（`TranslateNS<'ns'>` 的展开）可行，A 变体已证明类型查询能拿到 `LocaleKeysOf`。

### 2.4 chunk 里的 `t` 怎么进来

推荐形状（与宿主一致）：

- 主包 `ctx.locale.register('atelier.list', { zh, en })` 注册字典，并用 `ctx.locale.bind('atelier.list')` 拿 `t`；
- `AgentListViewProps` 增加 `readonly t: Translate`（`Translate` 用裸 augmentation 拿键 union，见 2.3）；
- chunk 只从 props 读，不 import 宿主、不碰 ctx。

**代价**：`t` 作为 prop 传递会让 `React.memo` 的浅比较依赖它——而宿主**恰好**为这件事设计了身份语义（见探针四的 `localeSeatCache`：每次 revision 生成新引用，memo 自动失效）。

---

## 3. 探针三 — `register` 是否强制 zh+en 同时存在

**结论：成立，且是编译期强制。缺语言与缺键是两类可区分的错误。**

### 3.1 方法

用 `declare module` 加一个只有两个键的探针命名空间，避免被 `common` 的 40 个必需键淹没，然后分别喂四种输入，观察 tsc 报什么。

### 3.2 实测（tsc 6.0.3，`strict`，pin 树 tsconfig）

```
p3.ts(12,26): error TS2345: Argument of type '{ zh: { a: string; b: string; }; }' is not assignable to
              parameter of type 'Record<"en" | "zh", LocaleDictOf<"probe">> & Record<string, LocaleDictOf<"probe">>'.
p3.ts(15,26): error TS2345: Argument of type '{ en: { a: string; b: string; }; }' is not assignable to
              parameter of type 'Record<"en" | "zh", LocaleDictOf<"probe">> & Record<string, LocaleDictOf<"probe">>'.
p3.ts(21,52): error TS2741: Property 'b' is missing in type '{ a: string; }' but required in type 'LocaleDictOf<"probe">'.
p3.ts(26,15): error TS2345: Argument of type '"zzz"' is not assignable to parameter of type 'LocaleKeysOf<"probe">'.
```

逐条对应：

| 输入 | 错误码 | 含义 |
| --- | --- | --- |
| 只有 `zh` | **TS2345** | 参数类型是 `Record<"en" | "zh", …>`，缺 `en` → **基线缺失** |
| 只有 `en` | **TS2345** | 同上，缺 `zh` → **基线缺失** |
| 两者都有、但 `en` 少一个键 | **TS2741** | `Property 'b' is missing … required in LocaleDictOf<"probe">` → **键缺失** |
| 两者都有、键齐全 | 无错误 | 通过 |
| `t('zzz')` 未知键 | **TS2345** | 键 union 生效 |

**两类错误可区分**：`TS2345 + Record<"en" | "zh", …>` = 缺语言；`TS2741 + missing in LocaleDictOf` = 缺键。本仓若要自建守卫，可以据此给出精确提示。

### 3.3 运行时那一半

类型只管编译期。运行期 `register` 的实现（`packages/client/locale/src/client/index.ts:390`）**不校验基线是否齐全**——它只校验 locale id 的 BCP 47 形状与重复占用。所以：**类型漏网（例如 `as any`、或走单 locale 重载）不会被运行时拦住，只会静默降级到 fallback**。这一条对本仓的守卫设计很重要：**守卫必须做在类型层，不能指望运行时**。

---

## 4. 探针四 — 语言切换是否自动重渲染

**结论：成立。面板会自己重渲染，不需要自己订阅 `locale/change`。**

### 4.1 真机实验（3808）

在设置 → 通用设置 → 语言 里把「中文」切成「English」，不做任何刷新：

```
切换前：html lang="zh-CN"，侧栏 ["插件","自动化任务","更多"]，设置页签 ["通用设置","模型",…]
切换后：html lang="en"，
        侧栏 ["Plugins","Automation tasks","More"]，
        设置页签 ["General","Models","Plugins","Agent presets","Remote connection"]，
        语言行 ["Language","English"]
```

整站实时切换，无刷新、无残留。再切回「中文」同样立即生效（`html lang` 回到 `zh-CN`，侧栏回到中文）。

### 4.2 机制（源码）

- 每个 outlet 都调 `useLocaleRevision(host.locale)`（`packages/client/ui-renderer/src/client/scoped-slots.tsx:1335`、`:1540`），它内部是 `useSyncExternalStore(face.subscribe, face.getSnapshot().revision)`（`:357`）。
- `t` 座位的缓存键**故意**含 revision（`localeSeatCache`，`:305`）：一次语言切换为每个命名空间**铸出新函数引用**，于是拿 `t` 的 `React.memo` 组件靠普通浅比较就会重渲染。注释原文：`the revision is part of the cache key ON PURPOSE`。
- 注册字典**也** bump revision（`register()` 末尾 `publish(active, false)`），但**不**发 `locale/change` 事件——事件只为「活动语言真的换了」发。这是刻意的：boot 期大量注册若发事件会打爆监听器。

### 4.3 对本仓的含义

- 面板文案用 `ctx.slots.register({ locale: 'ns' })` 的座位就能自动跟随语言切换，**零额外订阅**。
- **但有一个前置条件**：渲染器要求 locale face **在首次需要它的渲染之前**就装好（`scoped-slots.tsx:610` 的报错原文：`entry declares locale namespace '…' but no locale face is installed`）。face 由 `ctx.slots.installLocale(locale)` 安装（`packages/client/locale/src/client/index.ts:595`）。本仓若在 `register` 时声明 `locale`，必须确保 `inject: ['locale']` 已就位——探针一已证明它必然就位。
- **chunk 里的组件**不经过 slot 注册，因此**不会**自动拿到 revision 订阅；它们必须靠 props 传下来的 `t` 引用变化来重渲染（宿主 PDF/终端 chunk 也是这么活的）。这是本仓三个 chunk 需要额外注意的一点。

---

## 5. 探针五 — 能否照抄宿主的 i18n 守卫

**结论：函数可照抄，判定边界不可照抄。直接跑本仓源码，命中 209 处 / 23 文件，其中含明确误报。**

### 5.1 宿主的判定边界

`scripts/verify-client-ui-i18n.ts` 是一个 **TS AST** 扫描器，不是正则。它判定的「产品文案」包括：

- JSX 文本节点；
- 名字命中 `COPY_ATTRIBUTES` 白名单的属性（`alt`/`aria-label`/`placeholder`/`title`/`label`/…），以及后缀命中 `COPY_ATTRIBUTE_SUFFIX` 的（`*Label`/`*Text`/`*Title`/`*Tooltip`/…）；
- 名字命中 `COPY_NAME`/`COPY_SUFFIX` 的**变量声明、属性赋值、默认值、返回语句**；
- `.tsx` 里**显式声明返回 `string`** 的函数返回值（且只收「像自然语言」的：含空白、CJK、或以大写开头）。

排除项：`IMMUTABLE_LANGUAGE_TOKENS`（`true`/`null`/`KB`/…）、`LOCALE_KEY` 形状（`^[a-z][a-zA-Z0-9]*(?:[._-][a-zA-Z0-9]+)+$`）、以及**字典所有者文件**（`locale.ts`/`locales.ts`/任何 `/locales/` 下的文件，`localeOwner()`，`:69`）。

它还有一个自保护：扫描到的文件数少于 `MINIMUM_CLIENT_UI_SOURCES = 450`（`:15`）就**报错退出**，防止 glob 失效导致「零违规」假绿。

### 5.2 直接跑在本仓源码上

```
SCANNED 117 files
VIOLATIONS 209
FILES WITH VIOLATIONS 23
```

命中分布（前 12）：`model-links.tsx` 42、`model-detail.tsx` 23、`prompt-preview-model.ts` 20、`index.tsx`(list) 15、`alias-detail.ts` 15、`alias-detail.tsx` 13、`model-links.ts` 10、`prompt-model.ts` 4、`rows.ts` 5、`list/index.tsx` 15、`segments.ts` 2、`planner.ts` 1。

**误报样本（必须剔除的）**：

```
src/assembly/planner.ts:44:46 [FIRST_MESSAGE_CHANNEL_SECTION value] "channel:first-message"   ← 内部标识符
src/client/chunks/list/rows.ts:74:14 [layerLabel return value] "workspace · .dsh"             ← 层名，不是文案
src/client/chunks/list/rows.ts:76:14 [layerLabel return value] "workspace · .agents"
src/client/chunks/list/rows.ts:78:14 [layerLabel return value] "user · ~/.dsh"
```

误报根因：本仓的命名约定与宿主不同。`layerLabel` 命中 `*Label` 后缀，但它是**层级标识**（要原样显示给用户、且不该翻译）；`channel:first-message` 是协议常量，命中「值像自然语言」（含冒号+连字符但没空白，本不该收）。

**真阳性样本**（确实是产品文案）：

```
src/client/chunks/list/index.tsx:153:14 [title property] "智能体"
src/client/chunks/list/index.tsx:157:72 [aria-label property] "Agent 列表视图"
src/client/chunks/list/index.tsx:187:24 [placeholder property] "搜索名称 / 描述"
src/client/chunks/list/row-view.tsx:79:73 [aria-label property] "无诊断"
```

### 5.3 可照抄性判定

| 维度 | 可否照抄 | 说明 |
| --- | --- | --- |
| AST 扫描算法 | **可以** | 纯函数 `findUiI18nViolations(file, text)`，无宿主依赖，已实测能跑在本仓源码上 |
| 文案判定启发式 | **不可以** | 命名约定不同（`*Label` 在本仓有非文案含义），会产生 209 处里相当比例的误报 |
| 字典所有者白名单 | **可以**（需改路径） | 宿主认 `/locales/`；本仓得认自己的字典目录 |
| 文件数下限自保护 | **应该照抄** | 防止 glob 失效假绿，这是守卫最容易腐化的地方 |
| 450 这个阈值 | **不可照抄** | 本仓 `src/` 只有 117 个文件，照抄会永远报错 |

**结论**：守卫应**移植扫描器、重写判定边界**。最省事且最可靠的做法是**反向白名单**——不猜「什么像文案」，而是要求**所有面向用户的中文字面量必须来自字典**，用「CJK 字面量 + 不在字典文件里」作为主判据（本仓 0 个 CJK JSX 文本节点、678 条 CJK 字面量，这个判据在本仓的准确率远高于宿主的自然语言启发式）。

---

## 6. 与既有裁决的关系

- **#88（占位符语法，已定命名 `{name}`）**：本次实测复核了运行期实现 `template.replace(/\{(\w+)\}/g, …)`（`packages/client/locale/src/client/index.ts:476`），**未变**。结论不变。
- **#92（类型化键与 t 座位）**：本次实测**部分推翻**其阻塞判断——「必须 import ui-slots」不成立，裸 `declare module` 在矩阵下零违规（§2.3）。剩余代价是 `PropsLocale` 这类**已导出别名**用不上，需自己展开等价类型。#92 的裁决可据此重开。
  - **#97 后的更正**：`import('@deepseek-ai/…')` 类型查询当时之所以「零违规」，是因为矩阵不认 `ImportTypeNode`（缺口，已补）。现在类型查询与 `import type` 同样受依赖方向管辖，因此「用类型查询白拿宿主类型」这条路不再通；裸 `declare module` 合并这条路仍通。
- **#89 / #87 / #93**：本次未涉及，不受影响。

## 7. 探针清单（可复现）

全部位于 `.probe/`，跑完已删除：

| 文件 | 用途 | 命令 |
| --- | --- | --- |
| `p1.ts` | cordis 服务等待 vs 到达顺序 | `.vendor/deepseek-harness/node_modules/.bin/tsx .probe/p1.ts` |
| `p2-augment.ts` / `p2-import-type.ts` | 裸 augmentation 的矩阵可见性 | `node -e "…scanImports…"` |
| `p3.ts` + `tsconfig.probe.json` | zh/en 基线强制 + 键 union | `tsc -p .probe/tsconfig.probe.json` |
| `probe5.ts` | 宿主守卫跑本仓源码 | `tsx .probe/probe5.ts` |
| 3808 真机 | 探针一/四的运行时事实 | Playwright 控制 `http://127.0.0.1:3808` |

---

## 8. 2026-12-15 复核（依赖线升到 `dsh-v0.3.0-rc.2` 后，票 #115）

> 触发：本仓宿主依赖线整体对标 `0.3.0-rc.2`，pin 树随之升到 `3c8592f541`。本节只记**与本文结论相关**的漂移，不改上文的历史实测口径。

- **`ctx.locale` 契约未变。** `LocaleRuntime` 仍由 `@deepseek-ai/dsh-client-locale` 提供，`register(namespace, locale, dict)` 的三参形式、`bind(namespace)`、`installLocale(locale)` 三条入口都在，`t` 的座位合成方式（按 `(namespace, revision)` 缓存、换语言铸新引用）也未变。上文的 §2、§4 结论继续成立。
- **锚点随包重构移动**：`packages/client/ui-slots/src/index.ts` 里的 `LocaleNamespaceMap` / `Translate` 已移入 `packages/client/ui-slots/src/client/index.ts`（`:39` / `:54`），`resolveSlotLabel` 移到 `:801`、`:924-926`。行号仍对得上，只是路径多了一层 `client/`。
- **新增一条可执行回归**（本文此前只有真机观察与源码阅读）：`test/host-client-t-seat.test.tsx` 经生产渲染器断言「`setLocale` → 宿主铸新 `t` → `T` 换型 → 文案更新」，普通 slot 座位与 Factory 座位两条所有权路径各一条，外加带参键占位符重求值与同语言稳定性。§4 的机制描述由此从「源码推断」升级为「测试钉住」。
- **测试基建口径**：该套件用 `@deepseek-ai/dsh-client-test-runtime` 的 slot bench（jsdom），经 `test/support/client-host.ts` 复刻浏览器的 `window.__ModuleLoader__` 装载路径；宿主 client 包走各自的 `lib/client.js` 产物，不引源码平面（源码平面会拖进 shiki/katex/micromark 整棵树）。`ui-primitives` 的惰性分块未随包发布，故以最小替身顶上——替身只影响传输层，不替代任何被测行为。
- **`vitest` 单实例**：test-runtime 把 `vitest ^4.1.11` 作为真实 dependency 并在运行时取值（序列化器、`vi`、钩子），必须以 pnpm override 钉到本仓单实例（`^5.0.5`）。验证门已过：其值导入面在 5 下工作。
