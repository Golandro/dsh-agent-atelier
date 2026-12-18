# 基于翻译键的 i18n — 一手源调研（占位符语法 / 宿主 `ctx.locale` 契约 / 服务端键化 / 键命名 / chunk 通道 / 守卫）

> 日期：2026-11-27。执行：后台调研子代理 `i18n-survey`（父会话 lead）。
> 一手源：**已安装 DSH 0.2.2-rc.5**（`~/.nvm/versions/node/v24.22.1/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/*`，337 个包，其中 268 个自带 `locale/`）＋ **DSH 源码树** `~/repo/deepseek-harness/`（本文所有 `packages/...:行号` 锚点都按这棵树校验；`packages/client/locale/src/client/index.ts` 与已安装副本逐字节相同，已 `diff` 验证）＋ 本仓 `src/`、`scripts/`。规范与生态部分只引官方文档 / 规范 / npm 与 bundlephobia 的注册表元数据。
> 边界：只读调研。未改 `src/`、`scripts/`、`docs/adr/`、`package.json`；唯一新增文件是本文件。
> **锚点口径（重要）**：本文写就时（2026-11-27）本仓 pin 在 `dsh-v0.2.2-rc.1`、`$DSH_SOURCE` 是 `0.2.2-rc.3` + 608 提交，而**结论证据**取自**已安装的 0.2.2-rc.5**；三棵树对不上（`ui-jobs/src/client/JobListAction.tsx` 在 rc.3 树里已被拆掉、`ui-subagent/src/client/SubagentHeaderLineage.tsx` 行数不同）。因此凡是**只在 rc.5 成立**的引用，正文写裸路径并注明 rc.5 行号（不带 `:行` 令牌，避免被守卫按另一棵树判越界）。
>
> **2026-11-28 复核（pin 升到 `dsh-v0.2.3-alpha.2` 后）**：本仓 pin 与 `$DSH_SOURCE` 现在**同为** `4b399c39a6`（`dsh-v0.2.3-alpha.2`），两棵树重新合一。已在该树上复核本文的核心契约结论，**全部仍然成立**：`translate()` 的命名占位符与未知参数原样保留（`packages/client/locale/src/client/index.ts:470-478`，逐字未变）、`Translate<K, params?>`（`packages/client/ui-slots/src/index.ts`）、无 ICU 的后缀键单复数（`packages/client/ui-jobs/src/client/locales.ts:8-9`）。仍未变的落差：**已安装**宿主是 0.2.2-rc.5，**pin** 是 0.2.3-alpha.2，而 alpha.2 尚未装进 profile——凡「宿主运行时行为」仍需以已安装版本为准，「源码契约」以 pin 为准。
> **2026-12-14 复核（pin 升到 `dsh-v0.3.0-rc.1` 后）**：pin 与 `$DSH_SOURCE` 同为 `bb6cdc3826`。核心契约仍成立：`translate()` 的命名占位符与未知参数原样保留（`packages/client/locale/src/client/index.ts:470-478`，逐字未变）；`Translate<K, params?>` 与 `LocaleNamespaceMap` 随 ui-slots 包重构移入 `packages/client/ui-slots/src/client/index.ts`（`:54`/`:39` 行号未变，§2.5 的相对行号仍有效）；无 ICU 的后缀键单复数仍在用（`packages/client/ui-schedule/src/client/locales.ts:20-21` 的 `trigger.one`/`trigger.other`）。宿主运行时行为仍以已安装版本为准。
> **2026-12-15 复核（依赖线升到 `dsh-v0.3.0-rc.2`，pin `3c8592f541`）**：`translate()` 的命名占位符与未知参数保留逐字未变（`packages/client/locale/src/client/index.ts:470-478`）；`Translate` / `LocaleNamespaceMap` 仍在 `packages/client/ui-slots/src/client/index.ts`（`:54` / `:39`）。座位契约（按 `(namespace, revision)` 缓存 `t`、换语言铸新引用）不变，且已从「源码推断」升级为**可执行回归**：`test/host-client-t-seat.test.tsx` 经生产渲染器断言 `setLocale` → 新 `t` → `T` 换型，覆盖普通 slot 与 Factory 两条所有权路径。§2.4 提到的「调用点占位符一致性」缺口仍在本仓自建守卫里。
> 说明：本仓 `scripts/check.mjs` 的 anchors 守卫会解析本文每处 `path:line`（本仓相对路径，或在 DSH 源码树 `packages/` 下唯一后缀匹配）；所有锚点已按该解析器实测通过。

---

## 0. 结论摘要

1. **宿主有 i18n，而且它就是本仓该用的那套设施。** `@deepseek-ai/dsh-client-locale` 提供客户端 cordis 服务 `ctx.locale`（`packages/client/locale/src/client/index.ts:588` 的 `ctx.provide('locale', locale)`），能力面＝语言选择 + 持久化 + 浏览器回退 + 类型化字典 + 框架注入的 `t` 座位。它已被写进 web-app bundle（`packages/bundle/web-app/cordis.patch.yml:275-276`），不是可选件。
2. **宿主的占位符语法只有一种：命名占位符 `{name}`，正则 `/\{(\w+)\}/g`。** 未知参数**原样保留** `{name}`，既不报错也不吞掉（`packages/client/locale/src/client/index.ts:470-478`）。位置参数（`%1$s`、`%s`）宿主完全不认——选了它就必须自己包一层 `t`，代价见 §1.6。
3. **宿主对占位符有「字典间一致性」校验，没有「调用点一致性」校验。** `locale-dictionary-parity` 用 `localeTokens()`（`/\{\w+\}/`）比较各语言模板的占位符集合（DSH 源码树 `scripts/shipped-locales.ts` 第 12–14 行、`scripts/locale-dictionary-parity.spec.ts` 第 390–396 行）；但没有任何工具检查 `t('k', {...})` 的实参是否覆盖模板里的 `{name}`——这条缺口本仓必须自建（§2.4、§6.2）。
4. **宿主的类型面只保证「键存在」，不保证「参数齐全」。** `Translate<K, params?: Record<string, unknown>>`（`packages/client/ui-slots/src/client/index.ts:54`）里 params 是 `Record<string, unknown>`；实测（tsc 探针，§2.5）缺参、多参都不报错，只有错键报错。要拿到参数级类型安全，得在本仓自建一层模板字面量类型——**这条是可行的，且已实测通过**（§2.5 探针 B）。
5. **位置参数在「译者调换语序」上会引入静默错位，命名参数不会。** gettext 官方手册为了德语语序必须把 `%d` 改成 `%2$d`（`https://www.gnu.org/software/gettext/manual/gettext.html` §C Format Strings）；Qt 的 `arg()` 则是「总是替换编号最小的未替换占位符」（`https://doc.qt.io/qt-6/qstring.html#arg`），译者把 `%1`/`%2` 写错就是换参不报错。命名参数下改语序**不需要动任何索引**，这类失败模式整体消失。
6. **宿主自己怎么处理「没有 ICU 的单复数」：后缀键 + 调用点三元，且没有 `Intl.PluralRules`。** 典型形态是 `trigger.one` / `trigger.other`（`packages/client/ui-schedule/src/client/locales.ts:20-21`）＋ `t(known === 1 ? 'trigger.one' : 'trigger.other', { count: known })`（`packages/client/ui-schedule/src/client/ScheduleCatalogAction.tsx:89`）；同款还有 `summary.steps.one` / `.other`（`packages/client/ui-trajectory/src/client/TrajectoryTable.tsx:632`）与 `unit.day.one`（`packages/client/ui-schedule/src/client/frequency-locales.ts:64`）。`packages/client/*/src` 全树 `Intl.PluralRules` **零命中**。另一条策略是**中性冒号句式**，绕开名词变格：`'Background jobs running: {count}'` / `'実行中のバックグラウンドジョブ: {count}'`（`packages/client/ui-jobs/src/client/locales.ts:53` 与 :100）。这是两条可直接照抄的现实策略（§1.5）。
   > **2026-11-28 复核更正**：本条初稿引的是 `count.idle.one` / `JobListAction.tsx`，那是**已安装 rc.5** 的形状；pin 到 `dsh-v0.2.3-alpha.2` 后该文件与那些键都已不存在（ui-jobs 改成 `indicator.running` 单键 + 冒号句式）。**结论不变**（后缀键三元与冒号句式两条策略都在），只是证据换到了 pin 树上仍存的实例。
7. **服务端没有 i18n，先例是「键化 + 客户端翻译」而不是「服务端出文案」。** VS Code 两代（`vscode-nls` 的 `localize('key', "…{0}", …)` 与 `@vscode/l10n` 的「消息即键 + `{0}`」）、浏览器扩展 `_locales/messages.json`（`$name$` + `$1`）、RFC 9457（`type` URI 是主标识，`title`/`detail` 才是人读的）、gRPC（只有数字码）都指向同一形状（§3）。
8. **惰性 chunk 拿 `t` 的方式是「主包注册字典、chunk 通过 props 收 `t`」。** 宿主 PDF/终端两个真实 chunk 都是这么接的：字典与 `ctx.locale.register` 在主包（`packages/client/ui-sidebar-documentpreview/src/client/pdf/index.ts:27-35`），chunk 只写 `import type {} from './locales.ts'` 并从 `PropsLocale<'sidebarPdf'>` 拿 `t`（`packages/client/ui-sidebar-documentpreview/src/client/pdf/pdf.tsx:32`）。chunk 内部**从不**碰 `ctx.locale`（§5）。
9. **宿主不发「按 locale 懒加载字典」，它把 8 种语言全部静态打进主包。** 每个 `register` 调用都是 `{ zh, en, ja, es, fr, de, ru, pt }` 八个字面量对象（`packages/client/locale/src/client/index.ts:586-587` 及上面 §5.1 的各包）。本仓若照抄，678 条文案 × 8 语言的体量必须先算清楚（§5.3、§7）。
10. **本仓的「零运行时依赖」约束被高估了。** 真正的守卫是 **import 矩阵**，不是「不许声明 dependencies」：`bundle.mjs` 只禁 `@deepseek-ai/*` 进 `dependencies`（`scripts/checklist/bundle.mjs:11-22`，第三方库明确允许，2026-10-17 裁决），而 `matrix.mjs` 只允许三个 chunk 子层 `thirdParty: true`（`scripts/checklist/matrix.mjs:84-88`），`src/client` 主壳只允许 React 运行时面作 external（`react` + `react/jsx-runtime`，同文件 :87-88、判定分支 :205-208）。**结论不变**（仍不该引库），但理由要换成「主壳不可引、宿主已提供、两套语言状态会打架」（§0.1、§「在零运行时依赖约束下的可行落点」）。

---

## 0.1 选哪个第三方库（压成一小段）

**结论：不引库，复用宿主 `ctx.locale`；只有一种情况例外——本仓将来要在浏览器侧渲染 ICU 复数/选择（宿主语法不支持），那时只能把 `intl-messageformat` 内联进某个 chunk，而不是引整套框架。**

三条理由（都有一手源）：

- **语言状态会分叉。** 宿主已经把语言偏好持久化、把 `<html lang>` 同步、把 Language 设置行占住（`packages/client/locale/src/client/index.ts:149-154`、`:256-262`、`:622-630`）。i18next/react-intl 各自持有一份 locale 与自己的 provider，插件若不桥接就看不到 `locale/change`，于是「设置里改语言、插件界面不跟着变」；桥接则等于把宿主的服务重写一遍。
- **主壳引不进来。** `src/client` 与 `src/dsh/client` 的矩阵只放行 React 运行时面（`react` + `react/jsx-runtime`，`scripts/checklist/matrix.mjs:87-88`），任何第三方 import 直接判违规（同文件 :205-208）。库只能落在 `src/client/chunks/*`（`thirdParty: true`），而主壳的侧栏行、面板标题、错误提示都在主壳里。
- **体积换不来能力。** 宿主已提供的能力（查找链、回退、类型化键、注入座位）正是这些库的主价值；剩下的增量只有 ICU 语法，而 ICU 语法可以用 `intl-messageformat` 单独取用（34.3 kB / 10.2 kB gzip），不必连带整套框架。

| 方案 | 消息格式 | 类型安全 | 体积（min / gzip） | 维护状态（latest / 发布日） | 零依赖可行性 | 适配本仓代价 |
|---|---|---|---|---|---|---|
| **宿主 `ctx.locale`（选定）** | 扁平 `Record<string,string>`，仅 `{name}` | 键 union 编译期校验；**参数不校验** | 0（宿主已装） | 随 DSH 0.2.2-rc.5 一起发 | 完全可行（无新依赖） | 低：写字典 + 加 `locale:` 座位；缺 ICU、缺参数级类型 |
| i18next | JSON 嵌套/扁平，`{{name}}`，复数走 `_one`/`_other` 后缀键 | `CustomTypeOptions` + 声明文件可校验键与插值（`strictInterpolationChecks`） | 50.9 kB / 16.0 kB | 27.2.10 / 2026-11-27 | 可行但须内联进 chunk | 高：第二套 locale 状态 + 配置面 + 与宿主 `t` 座位并存 |
| react-i18next | 同上 | 继承 i18next | 26.4 kB / 10.5 kB | 18.0.3 / 2026-11-19 | 同上 | 更高：再加 Provider/Suspense 层 |
| FormatJS `@formatjs/intl` | ICU MessageFormat 1 | 消息 ID 类型化（`defineMessages`），参数靠手写 TS 类型 | 46.8 kB / 13.5 kB | 6.2.1 / 2026-11-23 | 可行但须内联 | 高：ICU 与本仓「中文直写」风格冲突，且要自建键校验 |
| react-intl | ICU MF1 | 同上 | 52.5 kB / 15.2 kB | 12.2.2 / 2026-11-26 | 同上 | 同上 + React 绑定 |
| `intl-messageformat` 单独用 | ICU MF1 | 无（纯函数） | 34.3 kB / 10.2 kB | 12.2.1 / 2026-11-23 | 可行（chunk 内联） | 中：只买 ICU 语法，键与回退仍用宿主 |
| Lingui | ICU MF1，宏生成短 ID | 宏产出类型化 `MessageDescriptor`；`@lingui/cli` 出类型 | `@lingui/core` 6.1 kB / 2.5 kB | 6.12.0 / 2026-11-03 | 不可行 | 极高：宏需要 babel/swc 插件，本仓构建是 `ts.transpileModule` + vite，链路要重做 |
| typesafe-i18n | 自有 `{0}`/`{name}`，生成器出 TS | 全量（参数个数/类型、缺翻译都在编译期报） | 2.6 kB / 1.3 kB | 5.27.1 / 2026-02-11（半年未发） | 运行时可行（生成器是 devDependency） | 中高：要接 codegen 进 `pnpm run check`；但**它的生成器思路可抄**（§2.5 探针 B） |
| next-intl | ICU + `use-intl` | 键类型化 | 42.6 kB / 13.1 kB | 4.16.2 / 2026-11-25 | 不可行 | 不适用：绑 Next.js 路由/服务端 |
| Fluent（`@fluent/bundle`） | FTL：`{ $var }`、`select` + `*[other]` | 无官方 TS 类型 | 11.1 kB / 4.1 kB | 0.19.1 / 2025-04-02 | 可行 | 高：新语法 + 新文件格式 + 译者工具链；`@fluent/react` 已 3 年未发（0.15.2 / 2023-08-01） |
| `messageformat`（MF2） | Unicode MF2 | 无 | 25.1 kB / 8.2 kB | 4.1.0 / 2026-10-12 | 可行 | 高：MF2 生态尚未落地到翻译工具，i18next 侧也只是插件 |
| vue-i18n（生态对照） | `{name}` + 列表 `{0}` + 链式修饰符 | 有 | 70.0 kB / 23.2 kB | 11.4.24 / 2026-11-26 | 不适用 | 不适用（Vue 绑定） |
| `@vscode/l10n`（参照实现） | 消息即键 + `{0}` | 无 | 1.5 kB / 0.8 kB | 0.0.18 / 2023-12-10 | 可行（可直接抄形状） | 低，但只有 40 行逻辑，抄比引划算 |

体积来自 bundlephobia（`https://bundlephobia.com/api/size?package=<pkg>`），版本与发布日来自 npm registry（`https://registry.npmjs.org/<pkg>`，2026-11-27 取值）。「零依赖可行性」按本仓矩阵口径判定：`src/client/chunks/*` 允许第三方（`scripts/checklist/matrix.mjs:84-86`），主壳不允许（同文件 :87-88、:205-208）。

---

## 1. 占位符语法：位置 vs 命名

### 1.1 各生态实际用哪种（一手源）

| 生态 | 写法 | 类型 | 关键证据 |
|---|---|---|---|
| gettext / PO | `%s`、`%d`；需要语序时 `%2$d … %1$s` | **位置** | 官方手册：德语语序正确时必须写 `"%2$d Zeichen lang ist die Zeichenkette \`%1$s'"`；`msgfmt --check-format` 会校验「原串与译串的 `%` 说明符个数与类型一致」，且「能处理位置参数」（`https://www.gnu.org/software/gettext/manual/gettext.html`，msgfmt 选项与 C Format Strings 两节） |
| Qt | `%1`…`%99`，`arg()` 逐个填 | 位置（编号） | 「编号占位符的顺序**可以**随翻译改变，而每个 `arg()` 仍替换**编号最小的未替换占位符**」；同一 `%i` 出现多次会被全部替换；「若没有剩余未替换占位符，打印警告且结果未定义」（`https://doc.qt.io/qt-6/qstring.html#arg`） |
| Java `MessageFormat` | `{0}`、`{0,number,currency}` | 位置（编号） | 语法产生式 `{ ArgumentIndex }` / `{ ArgumentIndex , FormatType , FormatStyle }`；并自认「引号规则令人困惑」（`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/text/MessageFormat.html`） |
| Java `Formatter` | `%1$s`、`%2$d` | 位置（显式索引） | 显式索引与相对索引并存；索引越界抛 `MissingFormatArgumentException`，多余实参被忽略（`https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/util/Formatter.html`） |
| .NET | `{0}`、`{1:N2}` | 位置（编号） | 「复合格式串＝固定文本 + **索引占位符**（format items），与对象列表一一对应」（`https://learn.microsoft.com/en-us/dotnet/standard/base-types/composite-formatting`） |
| Android | `%1$s`、`%2$d` | 位置（显式索引） | 字符串资源示例 `Hello, %1$s! You have %2$d new messages.`（`https://developer.android.google.cn/guide/topics/resources/string-resource`，developer.android.com 的镜像页） |
| 浏览器扩展 `_locales` | `$name$`（走 `placeholders` 表）+ `$1`、`$2` | 混合 | 「`$placeholder_name$` 大小写不敏感；`$1,$2,$3` 直接插入 `getMessage()` 的实参」；替换顺序：先 `/\$([a-z0-9_@]+)\$/i`，再 `/\$\d+/`（`https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/i18n/Locale-Specific_Message_reference`） |
| ICU / FormatJS | `{key}`、`{key, number}`、`{key, plural, …}` | **命名** | `{key}` 从输入数据取值；`{key, type, format}` 三段式；`select`/plural 缺 `other` 会抛错（`https://formatjs.github.io/docs/core-concepts/icu-syntax`） |
| i18next | `{{name}}`、`{{- name}}`（不转义）、`{{val, number}}` | **命名** | 「默认格式＝纯 JSON，占位符/复数/变体写在键和值里」（`https://www.i18next.com/misc/json-format`） |
| Fluent | `{ $var }`、`{ -term }`、`{ NUMBER($x) -> … }` | **命名** | placeable 用 `{ }`，变量以 `$ ` 前缀；字面花括号要写成 `{"{"}`（`https://projectfluent.org/fluent/guide/placeables.html`） |
| vue-i18n | `{name}` 命名 + `{0}` 列表 | 混合 | 「named, list, and literal interpolations」三种（`https://vue-i18n.intlify.dev/guide/essentials/syntax`） |
| **DSH 宿主** | `{name}` | **命名** | `/\{(\w+)\}/g`，未知参数原样保留（`packages/client/locale/src/client/index.ts:470-478`） |
| **DSH 宿主实测字典** | `{count}`、`{n}`、`{value}`、`{total}`、`{label}`、`{code}`、`{action}` | 命名 | `packages/client/ui-jobs/src/client/locales.ts:8-9`、`packages/client/locale/src/locales/en.ts:19`（`'{action}; right-click for copy options'`） |

**读法**：位置参数集中在 C 系与 JVM/Android/.NET 这批「先有 printf、后有 i18n」的栈；命名参数集中在「i18n 是一等公民」的栈（ICU/Fluent/i18next/vue-i18n）以及**本仓宿主**。本仓若要混用，等于在一条已定的命名参数链上开一个例外。

### 1.2 参数重排：位置 vs 命名各是什么表现

**命名参数（宿主写法）——重排是纯文本编辑，索引不存在。**

真实例子（用本仓现有文案改写成双参数句）：`zh` 写 `从 {dir} 删除了 {count} 个文件`；日语把「从哪」放句首、动词放句尾：`{dir} から {count} 件のファイルを削除しました`；德语动词在句尾：`Aus {dir} wurden {count} Dateien gelöscht`。三句都不需要动 `{dir}`/`{count}` 的**任何标记**，译者只改文字顺序；即使把 `{count}` 提到 `{dir}` 前面，宿主照名字取值，输出正确。

**位置参数——重排必须同时改写编号，写错就是静默换参。**

同一句的 gettext 写法：`%1$s から %2$d 件…` → 若译者要 `{count}` 在前，必须改成 `%2$d 件のファイルを %1$s から削除しました`。gettext 官方手册记录的正是这个坑：`"%d file removed from directory %s"` 在「单数句里想把 `%d` 换成单词 one」的语言下无法工作，因为「C 格式串不能消费第二个实参却跳过第一个」，所以必须**从源头**改写成 `"%2$d file removed from directory %1$s"`（`https://www.gnu.org/software/gettext/manual/gettext.html`，ngettext 一节）。注意：这条要求是压给**开发者**的，译者面对的是已编号的串——译者改语序时改错编号，运行时不会报错，只是把目录名打进数字位。

Qt 更直接地暴露了这一点：`arg()` 按「编号最小的未替换占位符」顺序填，所以**只要译者把编号写乱，填入的值就错位**，而且「若没有剩余未替换占位符，打印警告且结果未定义」（`https://doc.qt.io/qt-6/qstring.html#arg`）。

**结论**：命名参数把「语序」和「参数身份」解耦，位置参数把它们耦合。中文→英/德/日这类语序差异大的语言对，耦合就是缺陷来源。

### 1.3 译者改坏占位符的失败模式与各自的校验手段

| 失败模式 | 位置参数 | 命名参数 |
|---|---|---|
| 漏写一个占位符 | 值少一个（或整句吞掉一个实参） | 该参数不被消费，句子里少一段话 |
| 写错编号（`%2$d` 写成 `%3$d`） | **静默错位**（Qt 会给警告，printf 不会） | 不存在这一模式 |
| 改错名字（`{nmae}`） | 不存在 | **静默漏填**：宿主原样输出 `{nmae}`（`packages/client/locale/src/client/index.ts:476-477`） |
| 多写占位符 | 值未定义 / 抛错（Java `MissingFormatArgumentException`） | 输出 `{bogus}` 字面量 |
| 校验手段 | `msgfmt --check-format`（个数+类型）、Qt 的运行时警告、Java 的异常 | 宿主：字典间一致性（DSH `scripts/locale-dictionary-parity.spec.ts` 第 390–396 行）；**调用点一致性无工具**（§2.4） |

关键差别：**位置参数的错位是「值换位」——输出看起来像正常句子，只是事实错了；命名参数的漏填是「占位符裸露」——一眼可见。** 后者可被一张「输出里不得出现 `/\{\w+\}/`」的断言在测试里兜住（§6.4），前者只能靠逐语言人工比对。

### 1.4 类型安全：哪一层能查出缺参/多参/类型不符

分三种实现路径，能力差异很大：

1. **声明文件 + 资源对象类型**（i18next 的 `CustomTypeOptions`）：能查**键**，配合 `strictInterpolationChecks` 还能查「有插值的串必须传 options」；但它是**按整串有无插值**判，不按具体参数名。证据：`strictInterpolationChecks`「`t('greeting')` 是类型错误，`t('greeting', { name })` 才能编译」（`https://www.i18next.com/overview/typescript`）。
2. **生成器出 TS 定义**（typesafe-i18n）：README 逐条列出「参数个数错 → 报错」「参数类型错 → 报错」「某语言缺翻译 → 报错」「译文缺参数 → 报错」，实现方式是 `generator` 从基准语言产出 `.d.ts`（`https://cdn.jsdelivr.net/npm/typesafe-i18n@5.27.1/README.md`，`https://typesafe-i18n.pages.dev/introduction`）。这是**唯一把「参数」也纳进编译期**的主流方案。
3. **模板字面量类型反推**（无需库，本仓可用）：把字典写成 `as const`，用条件类型从模板串里抽出 `{name}` 集合，再让 `t` 的 `params` 按抽取结果定型。**已实测**（§2.5 探针 B）：缺参 `Property 'count' is missing`、多参 `'name' does not exist in type 'Record<"count", string>'` 都报错。

本仓宿主的类型面属第 0 档：只查键。见 §2.5。

### 1.5 没有 ICU 时英文单复数怎么办（宿主与生态的现实做法）

宿主**没有** ICU，也**没有** `Intl.PluralRules`（`packages/client/*/src` 全树零命中，实测 grep）。它的实际做法有两条，且两条同时存在于同一份字典里：

**（a）后缀键 + 调用点三元选择。** 键 `count.idle.one` / `count.idle.other`（`packages/client/ui-jobs/src/client/locales.ts:8-9`），调用点 `count === 1 ? 'count.idle.one' : 'count.idle.other'`（`packages/client/ui-jobs/src/client/JobListAction.tsx`（rc.5 第 503 行）），同构写法见 `packages/client/ui-subagent/src/client/SubagentHeaderLineage.tsx`（rc.5 第 555-556 行）。全仓 8 个 `locales.ts` 使用该约定。

**（b）中性句式，绕开名词变形。** 同一份字典的俄语/法语/德语条目写成「名词（不变格）+ 冒号 + 数字」：`'Фоновые задачи: {count}'`、`'Tâches en arrière-plan : {count}'`、`'Hintergrundaufgaben: {count}'`（`packages/client/ui-jobs/src/client/locales.ts:221-222`、`:179-180`、`:263-264`），而英语/日语仍是「数词 + 量词」的变形写法。

为什么 (b) 不是偷懒而是必要：俄语 `Intl.PluralRules` 的基数类别是 `one, few, many, other`，法语是 `one, many, other`（实测 `new Intl.PluralRules(l).resolvedOptions().pluralCategories`：`en=one,other`、`zh=other`、`ja=other`、`de=one,other`、`ru=one,few,many,other`、`fr=one,many,other`、`pt=one,many,other`、`es=one,many,other`）。只写 `one`/`other` 两个键，对俄语的 2–4 与 5–20 都是错的；对法语在整百万时也错（i18next 文档专门记录了这条：CLDR 给 fr 的 `many`，「只有 `_one` 与 `_other` 的文件会漏掉它」，`https://www.i18next.com/translation-function/plurals`）。

生态侧对照（同一问题的三种解法）：
- **i18next**：后缀键 + `count` 参数，内部用 `Intl.PluralRules` 选形；缺形时「同一语言内先 `key_<form>`、再裸 key、再 `key_other`」（侧向继承，v27.1.0 起）（同上 URL）。
- **ICU/Fluent**：复数写在消息里（`{count, plural, one {…} other {…}}`、`{ $n -> [one] … *[other] … }`），`other` 强制（`https://formatjs.github.io/docs/core-concepts/icu-syntax`、`https://projectfluent.org/fluent/guide/selectors.html`）。
- **不引 ICU 的工程**：要么后缀键（宿主/i18next 风格），要么中性句式（宿主的多语言现实），要么只保留单数形态（中文/日文天然只有 `other`）。

### 1.6 若本仓选位置参数：包在哪一层、代价是什么

宿主 `bind()` 返回的 `t` 只做 `{name}` 替换；位置参数要在**自己的包装层**做替换，有两种包法：

**包法甲：`bind` 外面套一层 `t`（保留宿主键类型）。** 形如「取 `ctx.locale.bind(ns)` 的返回值，先把 `%n$s` 按实参替换成 `{p1}`、`{p2}`，再交给宿主 `t`」。代价：
- 失去**参数级**类型安全（本来也没有，§2.5），但**保住键 union**——因为仍走 `bind`。
- 每次调用多一次字符串重写（可忽略）。
- 渲染层的 `t` 座位**不再是你这层**：宿主渲染器自己 `face.bind(ns)` 后包一层稳定引用（`packages/client/ui-renderer/src/client/scoped-slots.tsx:307-321`），所以凡是靠 `locale:` 座位拿到的 `t` 都会绕过你的包装——**必须自己经 `inject` 把包装后的 `t` 传下去**，座位上的 `t` 只能不用。

**包法乙：自己实现 `t`，不走 `bind`。** 代价是三条全部要自己补：
- **键类型**：自己维护 `keyof typeof zh` 联合，或声明合并 `LocaleNamespaceMap`（宿主机制，`packages/client/ui-slots/src/client/index.ts:39`）——后者其实仍需要宿主类型包，所以「不走 bind」并不等于「不依赖宿主类型」。
- **memo 稳定性**：宿主的 `t` 身份按 `(namespace, revision)` 缓存，语言切换才换引用（`packages/client/ui-renderer/src/client/scoped-slots.tsx:307-321`）；自建 `t` 要自己订阅 `ctx.locale.subscribe` 并复刻这套缓存，否则 `React.memo` 组件要么不刷新、要么每帧换引用。
- **语言切换重渲染**：宿主的做法是「渲染器对每个 outlet 用 `useSyncExternalStore` 订阅 revision」（同文件 :357-367、:985），自建就得自己搭这一层。

**结论**：位置参数在本仓不是「换个语法」，是「替换掉宿主已经做好的三件事」。除非有强外部约束（既有 PO 资产、翻译供应商只吃 printf），否则不划算。

---

## 2. 宿主 `ctx.locale` 的确切契约

### 2.1 服务面

| 成员 | 语义 | 证据 |
|---|---|---|
| `ctx.locale` | 客户端 cordis 服务，`LocaleRuntime` 实例 | `packages/client/locale/src/client/index.ts:567-596`（`ctx.provide('locale', locale)` 在 :588） |
| `register(ns, dicts)` | 类型化注册：一个 ns 一次给全部语言，**强制 `zh`+`en` 双基线**，其余语言可选；`(ns, locale)` 重复注册抛错 | 类型化重载 `packages/client/locale/src/client/index.ts:390-393`；实现 `:404-441`；`LOCALE_IDS = ['zh','en']` 在 `packages/client/locale/src/locale-settings.ts:15` |
| `register(ns, locale, dict)` | 单语言无类型重载，供语言包用 | `packages/client/locale/src/client/index.ts:403` |
| `bind(ns)` | 返回该 ns 的 `t`，**同一 ns 重复 bind 返回同一引用**（可挂 inject 面不破 memo） | `:452-468` |
| `getSnapshot()` / `subscribe()` | 不可变快照 + 变更订阅；**注册字典也 bump revision**，但只有切换语言发 `locale/change` | `:96-98`、`:496-516` |
| `setLocale(id)` | 唯一写入口；即使 id 未变也写持久化 | `:256-262` |
| `addLanguage({id,label,fallback})` | 语言包扩展；fallback 必须已注册且链必须终止于 `en` | `:276-298`、`:334-354` |
| `resolveText(LocalizedText)` | 解析包元数据（`{en, zh, …}` 映射），**不查命名空间字典** | `:215-221`；类型 `packages/util/package-manifest/src/types.ts:44` |
| `ctx.slots.installLocale(locale)` | 把服务本身装成渲染器的 `LocaleFace` | `:595`；契约 `packages/client/ui-renderer/src/client/scoped-slots.tsx:357-367` |

### 2.2 查找链与回退

1. **当前语言 → 其声明的 fallback 链 → `common` 命名空间重走同一条链 → 显示键名本身**（`packages/client/locale/src/client/index.ts:470-478`、`:480-487`；README 同义表述 `packages/client/locale/README.md:96`）。
2. 链的构造：`FALLBACK_LOCALE = 'en'`（`:110`），逐级 `fallback` 走到 `en` 为止，末尾若还没 `en` 就补一个（`:356-376`）。
3. **语言探测**：`navigator.languages`（有序）→ `navigator.language`；先全标签精确匹配，再主语言子标签匹配（`:539-555`）。非浏览器（`window === undefined`）不走 `navigator`，用原生壳给的 `__DSH_LOCALE__` bootstrap（`packages/client/locale/src/client/bootstrap.ts:4-9`）。
4. **`<html lang>`** 跟随切换，`zh` 特判成 `zh-CN`（`:149-154`）。

对本仓的含义：**键名本身是最后兜底**。若本仓只注册 `zh`+`en`，那么 `ja/es/fr/de/ru/pt` 用户看到的是英文（`en` 是 fallback 终点），而不是键名——因为双基线保证 `en` 一定有值。键名裸露只会发生在「`en` 也缺这个键」时，而类型化注册在编译期就挡住了。

### 2.3 占位符实现（唯一认识的语法）

```ts
// packages/client/locale/src/client/index.ts:470-478
private translate(ns: string, key: string, params?: Record<string, unknown>): string {
  const chain = this.fallbackChain(this.snapshot.active)
  const template = this.lookup(ns, key, chain)
    ?? (ns !== COMMON_NS ? this.lookup(COMMON_NS, key, chain) : undefined)
    ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match)
}
```

三条可操作结论：
- 语法是 `{name}`，`\w+` ⇒ **只接受 `[A-Za-z0-9_]`**，带点/带连字符的名字不会被替换。
- 未知/缺失参数**原样保留**（`name in params ? … : match`）⇒ 漏参不会抛错、不会变空串，只会把 `{name}` 打进界面。这既是缺点（静默）也是优点（可被一条断言抓出来，§6.4）。
- **不做任何格式化**：`String(params[name])`，所以数字/日期/复数全部要在调用点先算好。宿主字典里的 `'{value}K'`（`packages/client/locale/src/locales/en.ts:43-45`）就是这种「调用点已格式化」的证据。

### 2.4 宿主对占位符的校验：有「字典间」，没有「调用点」

**有**（可直接借的形状）：
- `localeTokens(text)` 抽取「必须逐字保留」的 token：`/\{\w+\}|…|\b[a-z]+_[a-z_]+\b/gu`（DSH `scripts/shipped-locales.ts` 第 12–14 行）。
- 一致性 gate：逐语言比较 `en` 与译文的 token 集合，不等就报「changes placeholders or literal tokens from」（DSH `scripts/locale-dictionary-parity.spec.ts` 第 390–396 行）；同时校验键集合对齐、缺语言、以及 U+200B/U+FEFF 隐形字符（同文件第 316–396 行、DSH `scripts/shipped-locales.ts` 第 21–23 行）。
- gate 挂在 `pnpm run check:i18n`（DSH 根 `package.json` 第 151 行 → DSH `scripts/run-gates.ts` 第 407–412 行），CI 聚合见同文件第 421–422 行。

**没有**（本仓必须自建）：
- 没有任何工具检查 `t('k', { … })` 的实参是否覆盖模板里的 `{name}`。宿主 README 只写「翻译时逐字保留命名占位符」这句**约定**（`packages/client/locale/README.md:40`），没有对应的调用点检查器；`scripts/` 下 grep `placeholder` 只命中字典间比较与无关脚本（实测）。
- 也没有 ESLint/oxlint 的 i18n 规则（`eslint.config.*` 里无 i18n/locale 命中）。

### 2.5 类型面：`TranslateNS` 能查什么、不能查什么

定义（`packages/client/ui-slots/src/client/index.ts`）：

- `Translate<K extends string = string> = (key: K, params?: Record<string, unknown>) => string`（`:54-55`）
- `LocaleNamespaceMap` 是声明合并表（`:39`），`LocaleKeysOf<N> = (LocaleNamespaceMap[N] & string) | CommonKeyOf`（`:69-70`），`TranslateNS<N> = Translate<LocaleKeysOf<N>>`（`:79`）
- `LocaleDictOf<N> = Record<LocaleNamespaceMap[N] & string, string>`（`:86-87`）——注册时缺键/多键即编译错误
- `PropsLocale<N>` 把它变成组件 props 上的 `t`（`:93-97`）

**实测（tsc 探针，`--strict`，用本仓 `node_modules/.bin/tsc`）**

探针 A —— 照抄宿主类型，检验四个问题：

| 调用 | 结果 |
|---|---|
| `t('a.count', { count: 1, bogus: 2 })` | **通过**（多参不报错） |
| `t('a.count')` | **通过**（缺参不报错） |
| `t('nope.key')` | `error TS2345: Argument of type '"nope.key"' is not assignable to parameter of type '"a.count" | "a.name"'` |
| `const bad: LocaleDictOf<'demo'> = { 'a.count': '{count}' }` | `error TS2741: Property '"a.name"' is missing` |

⇒ **宿主的类型面 = 键 + 字典完整性；参数完全不管。**

探针 B —— 同一份字典改成 `as const`，用模板字面量类型抽参数：

```ts
type Params<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? P | Params<Rest> : never
type Dict = { 'a.count': '{count} 个后台任务'; 'a.name': '{name} 与 {count}' }
type T = <K extends keyof Dict>(key: K, params: Record<Params<Dict[K]>, string>) => string
t('a.count', { name: 'x' })            // error TS2353: 'name' does not exist in type 'Record<"count", string>'
t('a.name',  { name: 'x' })            // error TS2345: Property 'count' is missing
```

⇒ **参数级类型安全在本仓是可达的**，前提是字典用 `as const`（宿主自己的 `ui-jobs` 字典正是 `as const`，`packages/client/ui-jobs/src/client/locales.ts:46`；而 `locale` 包的 `common` 字典用的是 `satisfies Record<string, string>`，`packages/client/locale/src/locales/en.ts:46`——后者会把值宽化成 `string`，抽不出参数）。

探针 C —— 声明合并需要宿主类型包在场：`declare module 'fake-slots' { interface LocaleNamespaceMap { … } }` 在包缺失时直接 `TS2664: Invalid module name in augmentation`。⇒ 本仓若要用 `TranslateNS`，`@deepseek-ai/dsh-client-ui-slots` 必须作为 devDependency 在场（本仓 `package.json` 的 `dsh.client.inject` 已列它，本仓 `package.json` 第 62 行）。

---

## 在零运行时依赖约束下的可行落点（§2 的结论面）

先纠正前提：**本仓并不禁止第三方运行时依赖。** `scripts/checklist/bundle.mjs:11-22` 的判定函数是 `hostRuntimeDeps`，只筛 `@deepseek-ai/*`；自测用例明确断言「`{js-yaml, zod}` 不算违规」（`scripts/checklist/self-test.mjs:42`）。当前 `package.json` 已声明 8 个第三方依赖（codemirror 系列、tanstack、js-yaml、zod）。真正的硬约束是 **import 矩阵**：

| 层 | 允许的第三方 | 证据 |
|---|---|---|
| `src/client/chunks/editor|list|registry` | **任意第三方**（`thirdParty: true`，只禁 `@deepseek-ai/*` 与 `node:*`） | `scripts/checklist/matrix.mjs:84-86`、判定分支 :198-208 |
| `src/client`（主壳）、`src/dsh/client` | **只有 React 运行时面**（`react` + `react/jsx-runtime`，platform external） | 同文件 :87-88；其它外部包一律报「引用外部包」（:205-208） |
| `src/control`、`src/catalog`、`src/resolve`、`src/assembly`、`src/contract`、`src/yaml`、`src/providers` | **零**（只放行 `node:*` 白名单） | 同文件 :73-82 |
| `src/dsh/host` | 零（`@deepseek-ai/cordis` 仅 type-only） | 同文件 :73、:174-175 |

于是三条落点：

1. **主壳（`src/client`，678 条文案里的 655 条在这里）：只能零依赖自研。** 这不是选择而是矩阵强制。好消息是自研只需要 ~40 行（宿主 `translate` 就是全部逻辑，§2.3），字典是纯数据。
2. **chunk 层（`src/client/chunks/*`）：可以内联库，但不该内联 i18n 框架。** 若将来需要 ICU 复数，只把 `intl-messageformat`（34.3 kB / 10.2 kB gzip）内联进需要的那个 chunk，键/回退/语言状态仍走宿主。chunk 是独立 bundle，库不会漏进主壳。
3. **host 侧（`src/control`、`src/catalog`、`src/resolve`、`src/dsh/host`）：一条依赖都不能加，且宿主**没有** Node 侧 locale 服务**（`packages/client/locale/src/index.ts:30-32` 的 `apply` 只注册设置命名空间；全树没有 `ctx.locale` 的 host 侧注册）。所以 host 侧只能出**错误码 + 参数**，由浏览器侧翻译（§3.5）。

---

## 3. 服务端 / 非 UI 消息的键化先例

### 3.1 VS Code 两代：key+positional，以及「消息即键」

- **`vscode-nls`（旧）**：`localize('keyOne', "Hello World")`、`localize('keyTwo', "Current Date {0}", Date.now())`——**显式 key + 位置占位符 `{0}`**；`config({locale})` 返回一个 `localize` 加载器；消息 bundle 由 `vscode-nls-dev` 从源码抽出（`https://cdn.jsdelivr.net/npm/vscode-nls@5.2.0/README.md`）。它还有内建伪 locale：`locale: 'pseudo'` 时「元音加倍、前后加 `【`/`】`（U+FF3B/U+FF3D）」（同 README），这是 §6.4 的直接先例。
- **`@vscode/l10n`（新）**：`l10n.t('Hello {0}', 'John')`——**消息本身当键**（`key = message`，有 comment 时 `key += '/' + comment.join('')`），替换用 `/{([^}]+)}/g` 且**未知参数原样保留**（`values[group] ?? match`）（`https://cdn.jsdelivr.net/npm/@vscode/l10n@0.0.18/dist/main.js`）。这套逻辑与宿主 `translate` 几乎同形——**宿主就是这个形状的本地化版本**。

### 3.2 浏览器扩展 `_locales/messages.json`

机制：目录 `_locales/<lang>/messages.json`，每条 `{message, description, placeholders}`；`$name$` 走 `placeholders` 表（大小写不敏感），`$1`/`$2` 直接吃 `getMessage()` 实参；替换顺序固定（先 `$name$`，再 `$\d`）；`manifest.json` 里用 `__MSG_name__`（`https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/i18n/Locale-Specific_Message_reference`、`.../Internationalization`）。**注意它是「位置为主、命名可选」**，与宿主相反。

### 3.3 gettext / PO

`msgid` 是**自然语言源串**，`msgstr` 是译文；`#, c-format` 标记让 `msgfmt --check-format` 校验占位符个数与类型；`xgettext` 用启发式判定哪些串是格式串，开发者可用 `xgettext:c-format` 注释覆盖（`https://www.gnu.org/software/gettext/manual/gettext.html`，PO 文件格式与 C Format Strings 两节）。**这是「自然语言作键 + 位置参数」的完整工业形态**，也是 §4.1 讨论 Lingui 时的对照基准。

### 3.4 API 层：错误码而非文案

- **RFC 9457（Problem Details）**：`type` 是 URI，「消费者 **MUST** 用 `type` URI 作为问题类型的主标识」；`title`/`detail` 是人读文本，且「`title`/`description` 这类人读串**可以**按 `Accept-Language` 协商，但也可能拿到非首选语言的默认表示」（`https://www.rfc-editor.org/rfc/rfc9457.html`，§3.1、§1）。⇒ 规范本身把「机器可判」与「人可读」拆开，并允许人读部分不本地化。
- **gRPC**：只有 16 个数字状态码 + 常量名（`OK`/`INVALID_ARGUMENT`…），文案归客户端（`https://grpc.io/docs/guides/status-codes/`）。
- 本仓现状已在这条路上：`WriteFailureCode = 'conflict' | 'invalid-content' | 'io-error' | 'invalid-edit' | 'not-found' | 'read-only'`（`src/control/types.ts:117`），`ControlClientError` 携带 `code` 与 `rejections`（`src/control/client-errors.ts:26-36`）。

### 3.5 本仓落点

本仓的 CJK 分布（AST 口径，注释已排除）决定了分工：

| 层 | 带 CJK 的字符串字面量 | 性质 | 该走哪条 |
|---|---|---|---|
| `src/client` | 655 | 界面文案（含三个 chunk 的源码） | 宿主 `ctx.locale` 字典（浏览器侧） |
| `src/dsh/client` | 1（`label: '智能体工坊'`，`src/dsh/client/index.ts:48`） | 侧栏行标签 | 改 thunk `label: () => t('panel.title')`（§5.2） |
| `src/dsh/host` | 15（`src/dsh/host/prompt-preview.ts` 一个文件） | host 诊断 | 错误码 + 参数 |
| `src/assembly` | 2 | 装配诊断（两条 `PromptSegmentDiagnostic.message`，`src/assembly/segments.ts:208`；票 #99 删掉零消费者的 `promptShadowLabel` 后从 4 降到 2） | 错误码 + 参数 |
| `src/contract` | 3 | 契约诊断 | 错误码 |
| `src/control` / `src/catalog` / `src/resolve` / `src/providers` / `src/yaml` | 0 | — | 已有 `code` 体系（`src/control/types.ts:117`） |

⇒ **host 侧不建字典，建「码 + 参数」**：`{ code: 'prompt-preview/no-scoped-context', params: {} }` 由浏览器侧翻译。这与 RFC 9457 / gRPC 同形，也避免在 Node 侧造一套宿主没有的 locale 设施（见「在零运行时依赖约束下的可行落点」第 3 条）。

---

## 4. 键命名与消息格式的推荐取舍

### 4.1 层级语义键 vs 自然语言源串作键

| 维度 | 层级语义键（`panel.registry.title`） | 自然语言源串作键（Lingui/gettext 风格） |
|---|---|---|
| 重构 | 改文案不动键；改语义要改键（可 grep 到调用点） | 改文案＝换键，**所有语言同时失配**（i18next 官方明确点出这条：`https://www.i18next.com/principles/fallback` 的「Key not found」一节） |
| 翻译记忆 | 靠键对齐，TMS 友好 | 靠源串对齐，天然去重（Lingui：「重复消息自动合并，译者不必重复翻译」`https://lingui.dev/guides/explicit-vs-generated-ids`） |
| 冲突 | 同词不同义必须两个键（i18next 最佳实践第 6 条：`https://www.i18next.com/principles/best-practices`） | 同词不同义**自动撞键**，只能靠 `context` 拆（Lingui 的 `context=` 指令，`https://lingui.dev/guides/message-extraction`） |
| 上下文歧义 | 键名本身不含语义，需要 `description` 字段补 | 源串自带语义，但仍需 `description` 说位置/语气（FormatJS：「`defaultMessage` 与用法同处，消息随用法增删」，`https://formatjs.github.io/docs/getting-started/message-declaration`） |
| 体积 | 键较长（`panel.registry.title` ≈ 20 B × 8 语言 × N） | Lingui 用短哈希（`MbT6FE`，6 B）压体积（同上 URL）；gettext 用源串本身，体积最大 |
| 可 grep / 可读 | 调用点一眼看出语义 | 调用点是一整句话，改文案时要搜全文 |
| 提取工具 | i18next-cli / `@formatjs/cli` 从 `t('k')` 抽键 | Lingui 从宏抽消息、gettext 从 `gettext("…")` 抽 |

**本仓的额外约束**：宿主的 `t` 是**扁平字典 + 字符串键**（`LocaleDict` 类型注释写明「flat key to template string ({name} placeholders)」，`packages/client/locale/src/client/index.ts:51-52`），但**键里允许点号**（宿主自己就用 `codeBlock.title`、`number.thousand`，`packages/client/locale/src/locales/en.ts:10-11`、`:44-45`）。所以「层级语义键」在本仓是**命名约定**，不是嵌套结构——宿主不做 `keySeparator` 展开（`lookup` 直接 `dict[key]`，`:480-487`）。

### 4.2 本仓约束下的取舍

- **必须扁平**：宿主不展开嵌套；`panel.registry.title` 只能是一个完整的字符串键。
- **必须 `\w+` 占位符**：`{count}`、`{n}` 可以，`{file-count}`、`{agent.name}` 不行（正则 `/\{(\w+)\}/g`，§2.3）。
- **必须双基线 `zh`+`en`**：类型化注册强制（`packages/client/locale/src/client/index.ts:390-393`）；其它语言可选。
- **键名建议带命名空间前缀的语义键**：因为 `common` 命名空间会在本 ns 未命中后被重走（`:470-478`），过短的通用键（`title`、`ok`）容易与 `common` 撞车。宿主 `common` 已有 `ok/cancel/close/copy/…`（`packages/client/locale/src/locales/en.ts:5-19`），本仓应避开这些名字。
- **不要用自然语言作键**：中文源串作键会让 `zh` 字典变成 `{'确定': '确定'}`，翻译记忆收益为零，而体积与重构代价照付；且宿主键必须是 `\w`/`.` 组合，中文键虽然技术上可作 JS 对象键，但会破坏「键名可 grep、可作为常量」的性质。

### 4.3 三条可选路线（不是单一答案）

**路线 A — 宿主原生扁平语义键（推荐给界面文案）**
`ctx.locale.register('atelier', { zh, en })` + `locale: 'atelier'` 座位或 `bind('atelier')`；键形如 `panel.registry.title`、`editor.save.failed`。
代价：拿不到参数级类型安全（§2.5 探针 A）；没有复数语法，只能后缀键或中性句式（§1.5）；678 条 × 8 语言若全量注册，主包体积要算账（§5.3）。

**路线 B — 路线 A + 自建参数级类型层（推荐给「一次做对」）**
字典用 `as const`，加一层 `Params<S>` 模板字面量类型（§2.5 探针 B 已实测），把 `t` 收窄成 `(key, params: Record<Params<Dict[K]>, string>)`。
代价：多一个 ~15 行的类型工具 + 一条「字典必须 `as const`」的约定；键 union 仍来自宿主 `LocaleNamespaceMap` 声明合并，需要 `@deepseek-ai/dsh-client-ui-slots` 作为 devDependency 在场（探针 C）。

**路线 C — 混合：界面文案走 A/B，host 诊断走错误码**
host 侧（`src/control`、`src/catalog`、`src/resolve`、`src/dsh/host`）不建字典，只出 `{code, params}`，由浏览器侧 `t('error.' + code, params)` 翻译。
代价：要改造现有 `Error` 抛点（`src/dsh/host/prompt-preview.ts` 里那些中文诊断串要变成码）；收益是 host 侧零依赖、可测试、与 RFC 9457/gRPC 同形，且不必在 Node 侧造 locale 设施。

**三者关系**：C 与 A/B 不冲突（不同层）；A→B 是增量（先跑通 A，再加类型层）。若只做一件事，做 A + C；若要求「编译期抓漏参」，加 B。

---

## 5. 惰性 chunk 的 locale 通道

### 5.1 宿主怎么把 `t` 送进 chunk（两个真实样本）

样本一：**PDF 预览**（`client.pdf.js`）
- 字典与注册在**主包**：`ctx.locale.register('sidebarPdf', { zh, en, ja, es, fr, de, ru, pt })` + `const t = ctx.locale.bind('sidebarPdf')`（`packages/client/ui-sidebar-documentpreview/src/client/pdf/index.ts:27-35`），而 `apply(ctx)` 由主包入口调用（`packages/client/ui-sidebar-documentpreview/src/client/index.ts:128`）。
- 槽位注册时声明命名空间：`{ name: 'sidebar.right.tab.document', key: PDF_BODY_ID, locale: 'sidebarPdf', … }`（同文件 :32-34）。
- **chunk 里只有类型引用**：`import type {} from './locales.ts'`（`packages/client/ui-sidebar-documentpreview/src/client/pdf/pdf.tsx:14`），`t` 从 props 拿：`PdfBodyProps = … & PropsLocale<'sidebarPdf'> & …`（同文件 :32）。
- 主包的 `LazyPdfBody` 用 `lazy(async () => ({ default: (await import('./pdf.tsx')).PdfBody }))` 并把 `props`（含 `t`）透传（`packages/client/ui-sidebar-documentpreview/src/client/pdf/LazyPdfBody.tsx:6`、`:16`）。

样本二：**终端**（`client.terminal.js`）
- 主包注册 `ctx.locale.register(namespace, …)` 并 `bind`（`packages/client/ui-sidebar-terminal/src/client/index.ts:71`、`:54`），槽位注册带 `locale: namespace`（同文件 :88-101）。
- chunk 同样只吃 props：`TerminalBodyProps = … & PropsLocale<'sidebarTerminal'> & …`（`packages/client/ui-sidebar-terminal/src/client/terminal.tsx:17`）。
- 懒加载入口：`lazy(async () => ({ default: (await import('./terminal.tsx')).TerminalBody }))`（`packages/client/ui-sidebar-terminal/src/client/LazyTerminalBody.tsx:5`）。

### 5.2 机制：`t` 是「座位」，不是「服务句柄」

- 渲染器为每个声明了 `locale:` 的条目合成 `t`：`kit['t'] = localeSeat(face, entry.locale)`（`packages/client/ui-renderer/src/client/scoped-slots.tsx:612`）。
- 座位缓存按 `(namespace, revision)`：同一 revision 内引用稳定（memo 不抖），切换语言后引用换新（memo 组件自然重渲染）（同文件 :307-321）。
- **声明了 `locale:` 却没有 locale face 会响亮失败**：`entry declares locale namespace 'x' but no locale face is installed`（同文件 :605-613；factory 版在 :912）。⇒ 本仓若给 chunk 的槽位声明 `locale:`，必须确保 `ctx.locale` 在组合里（web-app bundle 已含，见 §2.1）。
- 注册期文案（侧栏行标签）用 thunk 跟随语言，不需要重注册：`SlotLabel = string | (() => string)`、`resolveSlotLabel`（`packages/client/ui-slots/src/client/index.ts:801`、`:924-926`）；宿主自己就是这么同步侧栏标签的（`packages/client/ui-sidebar/src/client/index.ts:71` 订阅 `locale` 后重建 panels）。本仓 `src/dsh/client/index.ts:47-49` 的 `label: '智能体工坊'` 正是这条路的落点：改成 `label: () => t('panel.title')`。

### 5.3 本仓三个 chunk 的接法

本仓 chunk 契约在 `src/dsh/client/chunk-contracts.ts:1-22`，加载通道在 `src/dsh/client/chunk-loader.ts:1-20`（`require.async('./client.<name>.js')`，宿主侧规则 `packages/client/modules/src/client/system.ts:24` 的 `CLIENT_CHUNK`、`:351-365` 的 `require.async`）。三个入口：

| chunk | 入口签名 | 接 `t` 的位置 |
|---|---|---|
| `lib/client.editor.js` | `createDocumentEditor(container, options: DocumentEditorOptions)`（`src/client/chunks/editor/index.ts:249`） | 往 `DocumentEditorOptions` 加 `t`（或 `labels` 对象） |
| `lib/client.list.js` | `AgentListView(props: AgentListViewProps)`（`src/client/chunks/list/index.tsx:74`） | 往 `AgentListViewProps` 加 `t` |
| `lib/client.registry.js` | `ModelRegistryView` / `PromptRegistryView`（`src/client/chunks/registry/index.tsx:14-15`） | 同上，加 `t`（`RegistryViewProps` 已在契约里） |

**必须注意**：本仓 chunk 是自包含 bundle（`scripts/build-chunks.mjs` 用 vite lib mode 打，react 之外全内联），**chunk 内部拿不到 `ctx`**——没有 `ctx.locale`，也没有主包的模块实例。所以只有两条路：(a) 宿主式「`t` 走 props」（推荐，有先例）；(b) chunk 自带一份字典 + 自己实现 `t`（不推荐：语言状态会与宿主脱钩）。

**体积账**：宿主对每个包都把 8 种语言静态打进主包（`{ zh, en, ja, es, fr, de, ru, pt }`），**没有**按 locale 懒加载。本仓 678 条文案（AST 口径）× 8 语言，按每条平均 ~18 字粗估约 97 k 字符；中文按 UTF-8 3 B/字、拉丁按 1 B/字混合，未压缩量级在 150–250 kB，gzip 后仍会显著抬高主包。三个选项：只注册 `zh`+`en`（类型化注册的最小要求，其它语言用户看英文）；注册全 8 种（照抄宿主，主包变重）；字典按 chunk 分片（每个 chunk 注册自己的 ns，主包只留壳）——第三种最贴合本仓已有「主壳轻、chunk 重」的分层（`src/dsh/client/chunk-contracts.ts:1-22`）。

---

## 6. 提取与守卫

### 6.1 宿主的两个守卫（可直接借形状）

**守卫一：`verify-client-ui-i18n`（禁止 UI 层硬编码文案）**
- 入口：`pnpm run verify-client-ui-i18n`（DSH 根 `package.json` 第 154 行），挂在 CI 静态聚合（DSH `scripts/run-gates.ts` 第 421–422 行）。
- 实现：TS AST 遍历（`scripts/verify-client-ui-i18n.ts`），**不是正则**。
  - 跳过字典文件本身：`localeOwner()` 认 `locale.ts`/`locales.ts`/`/locales/`（`:69-74`）。
  - 抓四类位置：JSX 文本（`:239`）、文案属性（`COPY_ATTRIBUTES` + 后缀正则，`:17-33`、`:241-252`）、`COPY_NAME`/`COPY_SUFFIX` 命名的变量/属性/返回值（`:35-36`、`:278-291`）、`.tsx` 里显式 `string` 返回（`:292-305`）。
  - 白名单：`IMMUTABLE_LANGUAGE_TOKENS`（`B`/`K`/`MB`/`true`…，`:37-51`）、`LOCALE_KEY`（形如 `a.b` 的键，`:53`）、无字母的串（`:76-80`）。
  - 防空转：`MINIMUM_CLIENT_UI_SOURCES = 450`，发现面收窄就抛错（`:15`、`:340-345`）。
  - 自测：`scripts/verify-client-ui-i18n.spec.ts`。
- **对本仓的可用性**：本仓 678 条 CJK **全部是字符串字面量，JSX 文本为 0**（AST 实测）。所以守卫可以简化成「扫 `src/client/**` 的 StringLiteral / TemplateExpression / JSX 属性」，不需要 JSX 文本分支——比宿主那版小一半。

**守卫二：`locale-dictionary-parity`（字典间一致）**
- 遍历所有包，AST 找 `export const zh/en/ja/… = {…}` 与 `register(ns, 'zh', {…})` 字面量（DSH `scripts/locale-dictionary-parity.spec.ts` 第 96–191 行），比键集合（同文件第 378–379 行）、比占位符 token（同文件第 390–396 行）、查隐形字符（同文件第 332 行）、查缺语言（同文件第 383 行）。

### 6.2 可移植到本仓的最小实现（三条断言）

1. **无硬编码文案**：`src/client/**`（含 chunks）除字典文件外，不得出现含 CJK 的字符串字面量。AST 版 ~80 行；本仓已有 AST 先例（`scripts/checklist/matrix.mjs:94-139` 的 `scanImports`）与自测习惯（`scripts/checklist/self-test.mjs`）。
2. **字典键对齐**：`zh` 与 `en` 的键集合相同（类型化注册已在编译期保证，但运行时守卫能抓「用 `satisfies` 绕过」的写法）；`en` 与其它语言的占位符 token 集合相同（照抄 `localeTokens` 正则）。
3. **调用点参数齐全**（宿主没有的那条）：对每个 `t('k', params)`，比较 `params` 的键集合与字典模板里 `{name}` 的集合。两种实现：类型层（§2.5 探针 B，编译期）+ AST 层（运行时/CI，能覆盖 `bind` 出来的动态 `t`）。

### 6.3 迁移顺序（按实测分布）

1. **先立守卫、后搬文案**：先加断言 1（白名单先放开全部文件），再逐目录收紧。否则 678 条一次性搬完无法验证。守卫的自测要照 `scripts/checklist/self-test.mjs` 的「有牙」风格写：合成坏输入必须报错，否则守卫会在发现面收窄时静默通过（宿主的 `MINIMUM_CLIENT_UI_SOURCES` 防的正是这个，DSH `scripts/verify-client-ui-i18n.ts` 第 15 行）。
2. **按层搬**：`src/client` 655 条（界面，进字典）→ `src/dsh/client` 1 条（`label: '智能体工坊'` 改 thunk）→ `src/assembly` 4 条 / `src/contract` 3 条 / `src/dsh/host` 15 条（诊断，改错误码，§3.5）。
3. **顺手修 11 处 `'zh-CN'` 硬编码排序**（`grep -rn "'zh-CN'" src` 命中 11 处，如 `src/client/chunks/registry/prompt-model.ts:101`）——它们不是文案，但同样是「语言被写死」，应改成当前 locale（或与语言无关的比较）。

### 6.4 测试策略（生态先例 + 本仓可做的最小集）

| 手段 | 生态先例 | 本仓落点 |
|---|---|---|
| **伪 locale** | `vscode-nls` 的 `pseudo`：元音加倍 + `【】` 包裹（`https://cdn.jsdelivr.net/npm/vscode-nls@5.2.0/README.md`）；Lingui 有 Pseudolocalization 指南 | 在 `t` 外层加 `pseudo` 模式，跑一遍面板截图/快照，检查溢出与未译 |
| **未译检测** | 宿主 parity gate 的「缺语言/缺键」检查（§6.1 守卫二） | 直接移植：`en` 键集合 ⊇ `zh` 键集合，且译文 ≠ `en`（除允许清单） |
| **占位符裸露检测** | `@vscode/l10n` 的 `values[group] ?? match` 意味着漏参一定漏出 `{x}` | 断言：渲染输出中不得出现 `/\{\w+\}/`（成本极低、命中率高） |
| **键覆盖率** | typesafe-i18n 生成器直接报「某语言缺翻译」 | 断言：每个 `t('k')` 的 `k` 在 `zh`/`en` 字典中都存在（AST 抽调用点 vs 字典键） |
| **快照** | 本仓已有 53 个 `test/*.test.ts`、vitest（`vitest.config.ts`） | 对面板渲染做一次 `zh`/`en`/`pseudo` 三份快照 |

---

## 7. 仍未确定的问题（需要人裁决）

1. **语言覆盖范围**：只 `zh`+`en`（最小、类型化注册的下限），还是照抄宿主 8 种？后者主包体量约翻 4 倍（§5.3），且本仓没有翻译供应链。
2. **参数级类型安全要不要**：路线 B 需要「字典必须 `as const`」这条约定 + 一个 `Params<S>` 工具类型；宿主自己都没做（§2.5 探针 A）。做，还是接受「靠 CI 的 AST 检查兜底」？
3. **host 侧诊断串要不要码化**：`src/dsh/host` 15 条、`src/assembly` 4 条、`src/contract` 3 条是抛给谁看的？若只进日志/开发者控制台，是否**根本不该翻译**（RFC 9457 明确允许人读部分不本地化）？这条决定 §3.5 的工作量。
4. **复数策略**：本仓界面里真正会变数的文案有多少（`{count}`/`{n}` 类）？若很少，后缀键 + 中性句式（宿主现实做法）足够；若多，是否值得为某个 chunk 内联 `intl-messageformat`（10.2 kB gzip）？
5. **RTL**：宿主明确「不提供双向布局」（`packages/client/locale/README.md:140`），本仓面板是左栏 + 中央面板的固定布局。若永不支持 `ar`/`he`，这条可以显式写进 ADR 免得日后返工。
6. **`common` 命名空间冲突面**：宿主 `common` 已有 `ok/cancel/close/copy/save/search/…`（`packages/client/locale/src/locales/en.ts:5-35`）。本仓键名要不要强制前缀（如 `atelier.`）以避免「本 ns 未命中 → 落到 common → 命中一个语义不同的通用词」？这是行为风险，不只是风格问题。
7. **chunk 字典归属**：三个 chunk 的文案（尤其 `registry` 13 267 个 CJK 字符）注册在主包还是 chunk？主包注册＝chunk 打开前就付体积；chunk 注册＝chunk 需要自己的 `ctx`（本仓 chunk 拿不到，§5.3）。可能需要一个新的 chunk 契约字段。
8. **`verify-client-ui-i18n` 的迁移闸门**：本仓要不要一开始就把断言设成 fail（678 条立刻红），还是先 warn 再逐目录转 fail？宿主用 `MINIMUM_CLIENT_UI_SOURCES` 防的是「空转通过」，本仓需要的是「不许回退」，两者可以并存。

---

## 附：本仓事实基线（本文用到的数字，均为实测）

| 事实 | 值 | 口径 |
|---|---|---|
| `src/` 文件数 | 118（96 `.ts` + 22 `.tsx`） | `glob` |
| 含 CJK 的字符串字面量 | **678** | TS AST，注释已排除 |
| 其中 `src/client` | 655 | 同上 |
| `src/dsh/host` / `src/dsh/client` / `src/assembly` / `src/contract` | 15 / 1 / 4 / 3 | 同上 |
| CJK JSX 文本 | **0** | 同上（全部文案都在字符串字面量/属性里） |
| 正则口径（含反引号，会把注释里的 `code span` 算进去） | 712 | `grep -rnoP` |
| 含 CJK 的文件数 | 69 | `grep -rlP` |
| 硬编码 `'zh-CN'` 排序 | 11 处 | `grep -rn "'zh-CN'" src` |
| 宿主已装包 | 337 | `ls .../node_modules/@deepseek-ai` |
| 自带 `locale/` 的宿主包 | 268（2138 个 json） | `ls -d */locale` |
| 宿主 UI 复数写法 | 8 个 `locales.ts` 用 `.one`/`.other` 后缀键；`packages/client/*/src` 无 `Intl.PluralRules` | `grep` |
