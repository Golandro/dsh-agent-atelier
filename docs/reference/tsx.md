# TSX 写法规范

状态：**现行专题**（2026-12-01 落定，2026-12-17 存量整理）。界面翼（`src/client/`）的一等元素写法是 **TSX**；
`h()` / `createElement()` **保留可用但非推荐**（票 #111 的裁决）。本文件是转换
判据的唯一来源：换写法时照这张表做，不逐处重新决定。ui-copy 计数与字典键数以
`scripts/checklist/i18n-baseline.json`、`node scripts/check.mjs --keys` 与 `node scripts/check.mjs` 的输出为准（`pnpm run check` 只输出摘要）。

JSX 编译口径（automatic runtime）见 `docs/client/README.md`；本文件只管**怎么把
一处 `h()` 写成等价的 TSX**。

## 硬约束

转换是**纯重构**：屏幕上出现的东西一个字节都不许变。

1. **渲染结果不变**。属性名、属性值、属性**顺序**、文本内容、元素嵌套全部保持。
   测试里大量 DOM 结构断言（类名、`data-*`、`aria-*` 与文本）就是判据。
2. **属性顺序保持**。React 按对象字面量 / JSX 属性的书写顺序输出属性；
   `toContain('<option value="smart" selected="">smart</option>')` 这种断言会因为
   顺序颠倒而失败。照原样搬。
3. **不趁机改文案、不趁机改类名、不趁机抽组件**。要改另开票。
4. **`t()` 的实参保持字面量**。不许出现 `t(variable)`——那是动态键，守卫直接红。
5. 转完跑 `pnpm run check`（守卫 + tsc + vitest），必须全绿。守卫的 ui-copy
   计数必须与转换前一致（以 `scripts/checklist/i18n-baseline.json` 与 `node scripts/check.mjs`
   输出为准；`pnpm run check` 只输出摘要）：转换不改变输出位文案的数量，只改变写法。

## 原语

### `<T k="…" />`：键 → 文本 + 一个语义元素

主 bundle 组件从连接器安装的全局译者运行时取 `t` 与 `T`（不接收显式 `t` props）：

```tsx
import { useTranslator } from '../../src/client/ui-react/translator-runtime.tsx'

export function Label() {
  const { t, T } = useTranslator()
  return <span title={t('panel.title')}><T k="panel.editor.noDirty" /></span>
}
```

平台无关的实现入口仍是 `createTransText(t)`（`src/client/ui-react/trans-text.tsx`）；宿主渲染器 locale 座位契约测试与运行时封装都走它：

```tsx
import { createElement as h } from 'react'
import { createTransText } from '../../src/client/ui-react/trans-text.tsx'
import type { ChunkTranslator } from '../../src/dsh/client/chunk-contracts.ts'

export function renderNoDirty(t: ChunkTranslator) {
  const T = createTransText(t)
  return [
    // 前
    h('span', { className: 'dim' }, t('panel.editor.noDirty')),
    // 后
    <T k="panel.editor.noDirty" className="dim" />,
  ]
}
```

独立 chunk 仍从 props 收当前 `t`（`ChunkTranslator`），由挂载器从 `useTranslator()` 取当前座位后传入。

`as` 决定元素，默认 `span`；允许的标签集见 `TransTextTag`（span / p / div / b /
th / h4 / h5 / summary——按实测调用点开，不按「以后可能要用」开）。

适用条件（三条同时满足才用 `<T>`）：
- 唯一子节点就是**一次** `t('字面量键')`（或 `props.t(...)`）；
- 属性只有展示属性（`className` / `id` / `role` / `title` / `dir` / `aria-hidden`）；
- 不需要 `onClick` / `value` / `data-*` 之类。

带参键：`<T k="a.b" params={{ count: String(n) }} />`。
不满足条件就**直接写 TSX**，别硬套 `<T>`：

```tsx
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { kindNoun } from '../../src/client/chunks/registry/model-links.ts'
import type { RegistryRow } from '../../src/client/chunks/registry/registry-model.ts'
import type { RegistryTranslator } from '../../src/dsh/client/chunk-contracts.ts'

// 条件子节点、拼接、多子节点 → 普通 TSX
export function ScopeTag(props: { readonly t: RegistryTranslator; readonly row: RegistryRow }) {
  return <Tag tone="neutral">{kindNoun(props.t, props.row.kind)}</Tag>
}
```

### `<T>` 只在 `features/` 与 `ui-react/` 可用

三个发布 chunk（`src/client/chunks/{editor,list,registry}/`）在 import 矩阵里**源码层各自封口**，
只准读 `src/control/index.ts`、浏览器安全窄子入口（`src/control/client-errors.ts`、`src/control/diagnostic-text.ts`、`src/control/query.ts`、`src/control/model-entry.ts`）
与 `src/dsh/client/chunk-contracts.ts`。`trans-text.tsx`
住在 `ui-react/`，chunk 引用它就是越层——实测过：加一行 import，矩阵立刻报
「相对引用 \"../../ui-react/trans-text.tsx\" 越层」。

所以 chunk 里**只写普通 TSX**，不写 `<T k>`：

```tsx
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { sourceTagClass } from '../../src/client/chunks/registry/model-links.ts'
import { registryLayerLabel } from '../../src/client/chunks/registry/registry-model.ts'
import { toneOf } from '../../src/client/chunks/registry/tag-tone.ts'
import type { RegistryRow } from '../../src/client/chunks/registry/registry-model.ts'
import type { RegistryTranslator } from '../../src/dsh/client/chunk-contracts.ts'

// chunks/registry/model-rows.tsx —— 合法
export function SourceTag(props: { readonly t: RegistryTranslator; readonly row: RegistryRow }) {
  return <Tag tone={toneOf(sourceTagClass(props.row.source))}>{registryLayerLabel(props.t, props.row.source)}</Tag>
}
```

这是刻意的边界，不是遗漏：chunk 源码层各自封口，运行期值只走 control 的浏览器安全窄子入口，
与主壳只共享 `chunk-contracts` 与 control 窄入口的形状；产物层仍可由 Vite 从公共依赖拆出共享 chunk，
主入口 / 懒加载 chunk 的注册头带同步 `deps`。要改得先改矩阵，那是另一张票（构建链与产物见
[client README](../client/README.md#构建链与产物)）。

### 没有别的原语

`tag` chip、`btn` 按钮、`dim` 灰字**当时不抽本地组件**。2026-12-01 迁移时实测过：`tag` 有 19 处类名是
表达式（`'tag ' + sourceTagClass(...)`、`\`tag \${tone}\``），`btn` 有 33 处子节点
不是译文（图标、两个 label、`×`、`↻`），抽出来只会得到一个传 5 个 props 的浅包装。
它们用 TSX 直接写，可读性已经够了。（2026-12-18 #156 起 list / registry chunk 的控件、#157 起主 bundle 的控件改用宿主 `ui-primitives`；原语来自宿主包，不是本仓再包一层。）

## 逐形状对照表

| `h()` | TSX |
| --- | --- |
| `h('div', { className: 'x' })` | `<div className="x" />` |
| `h('div', null, child)` | `<div>{child}</div>` |
| `h('div', { className: 'x' }, a, b)` | `<div className="x">{a}{b}</div>` |
| `h(Comp, { t, snapshot })` | `<Comp t={t} snapshot={snapshot} />` |
| `h(Comp, { ...props, expanded: true })` | `<Comp {...props} expanded />` |
| `h(Fragment, null, a, b)` | `<>{a}{b}</>` |
| `cond && h('div', null, x)` | `{cond && <div>{x}</div>}` |
| `cond ? h(A) : h(B)` | `{cond ? <A /> : <B />}` |
| `list.map((x, i) => h('li', { key: i }, x))` | `{list.map((x, i) => <li key={i}>{x}</li>)}` |
| `h('span', { className: \`tag \${c}\` }, x)` | `<span className={\`tag \${c}\`}>{x}</span>` |
| `'aria-label': t('k')` | `aria-label={t('k')}` |
| `'data-model-row': key` | `data-model-row={key}` |
| `'aria-hidden': true` | `aria-hidden`（或 `aria-hidden={true}`，输出相同） |
| `style: { '--w': v } as CSSProperties` | `style={{ '--w': v } as CSSProperties}` |
| `h('input', { value, onChange })` | `<input value={value} onChange={onChange} />` |
| `h(Comp, { children: <x> })` | `children={<x>}` 留在属性位（语义等价，别挪进元素体打乱属性顺序） |
| `h('div', { className: 'a' + b })` | `className={'a' + b}`（**必须留花括号**，否则 `+ b` 变文本） |
| `h('div', null, helper(props))` | `<div>{helper(props)}</div>`（函数调用返回 ReactNode 时必须包成表达式） |
| `'data-x': '1'` | `data-x="1"`（**不要**写成裸 `data-x`，那会输出 `"true"`） |
| `h('div', { disabled })` | `disabled={disabled}`（简写变量写成显式值，避免被当布尔属性） |
| `h('div', { rows: 3 })` | `rows={3}` |
| `h(Fragment, null, ...arr)` | `<>{arr}</>`（**不是** `<>{...arr}</>`，那是语法错误） |

## 四个会咬人的坑

### 1. JSX 文本会折叠空白——`' '` 必须写成 `{' '}`

`h()` 里的字符串子节点原样保留；JSX 里跨行的裸空白会被**折叠成单个空格甚至删掉**。

```tsx
import { createElement as h } from 'react'
import type { ChunkTranslator } from '../../src/dsh/client/chunk-contracts.ts'

export function renderCrossLayerTitle(props: { readonly t: ChunkTranslator; readonly n: number }) {
  const { t, n } = props
  // 前：标题与计数之间有一个空格
  const before = h('h4', null, t('advisor.crossLayer.title'), ' ', h('span', { className: 'dim' }, n))
  // 后：必须显式写 {' '}
  const after = <h4>{t('advisor.crossLayer.title')} <span className="dim">{n}</span></h4>
  //      ↑ 同一行内的单个空格是安全的；跨行就必须写成 {' '}
  return [before, after]
}
```

规则：**同一行内**的单个空格可以留着；只要 `{' '}` 出现在换行边界上，就写成
`{' '}` 表达式，不要指望 JSX 保留它。

### 2. 花括号字面量会变成表达式容器

`h('code', null, '{{provider}}')` 的 `{{provider}}` 是**普通字符串**；写成
`<code>{{provider}}</code>` 会被当成「对象字面量子节点」而报错。

```tsx
export function ProviderLiteral() {
  return <code>{'{{provider}}'}</code>
}
```

同理：文本里出现 `{` `}` `<` `>` 时，整个字符串用 `{'…'}` 包起来。

### 3. 注释

`h()` 实参之间可以写 `//` 行注释；**子节点位置**只能用 `{/* … */}`。

**开标签内部**（属性之间）与箭头函数体内的 `//` 行注释语法合法，可以就地保留，
不必改成注释块——实测 TS 解析无诊断，转译口径也接受。

### 3.5 以空格开头的拼接要整体包成表达式

`h('span', null, ' · ' + t('k'))` 这类**前导空格**拼接在 2026-12-01 迁移时共出现 6 次（alias-detail /
model-detail）。转成 JSX 必须整体写成 `{' · ' + t('k')}`：把空格留在裸文本里，
JSX 的空白折叠会吃掉它。

### 4. `&&` 与数字

`count && h(...)` 在 `count === 0` 时渲染 `0`（`h()` 与 JSX 同一条规则，**不算行为改变**）。
转换时保持原样，不要"顺手"改成 `count > 0 &&`——那是行为变化，另开票。

## 怎样证明「一个字节都没变」

`toContain` 断言只覆盖测试作者想到的状态，不能证明等价。真正的判据是**逐字节
渲染比对**：把 `git show HEAD:<path>` 的旧实现放进工作区，与新实现用同一组 props
各跑一次 `renderToStaticMarkup`，断言字符串全等。

2026-12-01 的迁移里，8 个并行代理各自做了这件事，覆盖量级（**历史批次实测**，当时快照，数字不随代码更新）：

| 文件 | 比对组数 |
| --- | --- |
| `chunks/registry/model-links.tsx` | 1220（5 快照 × 122 状态 × 2 语言） |
| `chunks/registry/alias-detail.tsx` | 1728（3 空间 × 行 × 6 链态 × 4 重映射 × 8 回调组合） |
| `chunks/registry/model-detail.tsx` | 624 |
| `chunks/registry/prompt-preview.tsx` | 336（14 view × 6 请求态 × wired × agents） |
| `features/page.tsx` | 44 静态态（93 785 字节）+ 4 个组件的 AST 结构比对 |
| `chunks/registry/prompts.tsx` + `chunks/list/index.tsx` | 15 |

**必须配负向对照**：故意改动一处（多加一个空格 / 对调两个属性），探针要立刻报
MISMATCH。没有负向对照的等价性测试是可疑的——它可能只是在比较两份同样的东西。

**知道覆盖不到哪里**：SSR 渲染不到交互分支（`list` 的 compact 模式、
`page` 选中 agent 后的编辑器 chrome）。这些分支要么用 AST 结构比对补上
（`page` 的做法），要么如实声明没测到，不要声称「全部逐字节验证过」。

## 转换后自查

1. `pnpm run check` 全绿；ui-copy 计数与字典键集交叉核对以 `scripts/checklist/i18n-baseline.json` 和 `node scripts/check.mjs --keys` 的输出为准（转换不应改变它们）。
2. `node scripts/check.mjs --verbose` 里 `h() 元素工厂` 的计数下降了相应的数。
3. `grep -n "createElement as h" <file>` 无输出；文件里不再有 `h(`。
4. 渲染型测试（`renderToStaticMarkup` 的 `toContain` 断言）全绿——它们是「输出没变」的判据。
