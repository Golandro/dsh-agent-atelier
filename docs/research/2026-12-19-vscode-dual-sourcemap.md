# VSCode 同工作区双端调试的 source map 路径与配置约定（#163）

> 日期：2026-12-19。调研票：#163（地图 #162「客户端 Vite 构建与源映射修复 + 独立编辑器宿主规格」）。
> 范围：同一 VSCode 工作区同时调试 Node 服务端（DSH 宿主 / 独立桥接器）与浏览器客户端（DSH combo 产物、Vite dev 原生 ESM、Vite build 产物、声明映射 / 路径改写后的产物）时，source map 的 `sources` 怎样解析到工程 `src/**`，以及可执行的配置与验收方式。
> 一手源版本：本仓 `e88eb79`（分支 `research/vscode-dual-sourcemap`）；DSH 源码 `.vendor/deepseek-harness` `181d6850ad`（0.3.0-rc.3）；已安装 DSH 0.3.0-rc.4（`/home/gg/.nvm/versions/node/v24.22.3/lib/node_modules/@deepseek-ai/dsh`）；Vite 8.3.4 与 TypeScript 6.0.3（取自主工作区 `node_modules`，只读）；VS Code Server 1.151.0 内置 `ms-vscode.js-debug` 1.151.0（`/home/gg/.vscode-server/bin/b0a88f1ae0e77a6c2f8c67a67ff4f514ab307a97/extensions/ms-vscode.js-debug`，下文简称 `JSDEBUG`）。
> 方法：读源码 + 只读探针 + `/tmp` 一次性实验（Vite dev/build/库模式、tsc、`new URL` 解析、Node `--enable-source-maps`、运行中的 3080 端口 HTTP 行为）。**没有实际启动 VSCode GUI 调试会话**；js-debug 的路径规则来自对 1.151.0 打包源码的逐函数阅读，第 4 节的 VSCode 操作是待执行验收清单，不是已通过记录。
> 图例：「实测」= 本次命令输出；「源码」= 读实现；「建议/推断」= 尚未在 VSCode UI 实跑。未改 `src/`、未改 `.vscode/` 与 `tsconfig*.json`；本分支只新增本文档。

## 0. 结论速查

| # | 问题 | 结论 |
| --- | --- | --- |
| 1 | DSH combo map 的 sources | `comboSectionMap` 以**每个组件自己的原始 map 地址** `http://dsh.invalid/plugins/<package>/client.js.map` 为基准（不是 combo URL 本身）。相对路径 → 根相对 URL pathname（如 `/plugins/<package>/src/...`、`/packages/...`）；`sourceRoot` 按字符串拼接进路径后从 section 删除；绝对路径 `/...` 保留 pathname；`file://` 与其他 scheme / 异源保留完整 href；非法 URL 让该 section 静默退回 identity map。见 §1.2。 |
| 2 | VSCode 浏览器调试器的绑定规则 | js-debug 1.151.0 的浏览器解析器（`Ra.sourceMapSourceToAbsolute`）依次：去掉 `?query`（`.vue` 例外）→ 拼 `sourceRoot` → 应用 `sourceMapPathOverrides` → `file:///` 转本地绝对路径 → **以 `/` 开头的 source 直接当本地绝对路径**（不经过 `webRoot`/`pathMapping`）→ 其余相对路径相对“编译脚本 URL 目录经 `pathMapping` 映射后的本地目录”解析。`sourcesContent` 只提供内容，不产生工作区断点绑定。见 §1.3。 |
| 3 | Vite 各形态默认 map | dev server 默认内联 data URL map，`sources` 由 Vite 规范化为相对模块目录（通常只剩 basename），无 `file`/`sourceRoot`，带 `sourcesContent`；`vite build` 默认**不产** map；`build.sourcemap: true` 生外置 map，`sources` 相对 map 文件（如 `../../src/...`），无 `sourceRoot`，带 `sourcesContent`，trailer 是裸 map 文件名；`hidden` 同 `true` 但无 trailer；`inline` 为 data URL；`sourcemapPathTransform` 的返回值原样写入 `sources`。见 §2。 |
| 4 | Node 服务端 / tsc | tsc `sourceMap` 产出 `sources: ["../src/..."]`（嵌套输出目录多一级 `../../`）、`sourceRoot: ""`、无 `sourcesContent`、trailer `//# sourceMappingURL=xxx.js.map`；js-debug Node 解析器把相对 source 解析到编译文件所在磁盘目录；Node `--enable-source-maps` 实测同样映射回 `.ts`。见 §3.1。 |
| 5 | 配置约定 | Vite dev：`webRoot` = Vite root；Vite build 静态服务：`webRoot` = 被服务的 `dist` 根（不是工程根）；DSH combo 产生的 `/...` sources **不会**被 `webRoot` 改写，必须用 `sourceMapPathOverrides`；Node 侧 `outFiles`/`resolveSourceMapLocations` 要覆盖 map 所在目录，且 VSCode 工作区必须与插件符号链接的真实路径一致；双端用 `compounds`。见 §2.4、§3.4。 |

**给 #162 的落地建议（建议，非裁决）**

1. **客户端构建走 DSH combo 时，不要依赖 Vite 默认的相对 `sources`。** DSH 会把相对路径折叠成根相对 URL path，且前缀随包名是否 scoped 变化（§1.2）。建议由 `sourcemapPathTransform` 生成固定根相对命名空间（例：`/@dsh-agent-atelier/src/...`），在 `.vscode/launch.json` 用 `sourceMapPathOverrides` 的 `"/@dsh-agent-atelier/src/*": "${workspaceFolder}/src/*"` 映射；同时保留 `sourcesContent` 作为发布后的回退。
2. **不要给 DSH 产物发 inline map 或 `file://` 绝对路径。** 宿主 `prepareSource` 会剥掉 bundle 自带的 `sourceMappingURL`，只从 `${clientPath}.map` 读作者 map；`file://`/绝对路径在发布后既泄露构建机路径又失效。外置 `lib/client.js.map` 必须是普通（非 indexed）Source Map v3，字段形状见 §1.1。
3. **产物与 map 必须在同一次构建里原子更新，且覆盖包装层。** 当前 `scripts/build-client.mjs` 不产 map；`scripts/chunk-build.mjs` 的 Vite 库构建默认不产 map，而且外层 `wrapChunk` 还会给代码加前缀行——即使打开 Vite map 也会行号错位。DSH 的 `rev` 来自 `client.js` 的元数据，只重写 `.map` 不会让宿主刷新缓存（§4.4）。

## 1. DSH 宿主 combo map：sources 怎样重定位

### 1.1 生成链路（源码）

- **路由与 URL 形状**：`/plugins` 前缀由 `webServer.register({ kind: 'prefix', path: PLUGIN_ROUTE, auth: 'anonymous', resource: request => this.fetchBundle(request) })` 注册（`.vendor/deepseek-harness/packages/client/modules/src/index.ts:729-735`）。combo 脚本 URL 是 `/plugins/??<pkg>/client.js,...&rev=<rev>`，其 map URL 是 `/plugins/??<pkg>/client.js.map,...&rev=<rev>`（`:289-321`）；chunk 脚本是 `/plugins/<pkg>/client.<name>.js?rev=<rev>`，chunk map 是 `/plugins/<pkg>/client.<name>.js.map?rev=<rev>`（`:309-321`、`:1234-1262`）。
- **脚本 trailer**：combo 脚本尾部追加 `//# sourceMappingURL=??<pkg>/client.js.map,...&rev=<rev>`（不带前导 `/plugins/`，按脚本自身目录解析，见 `:376-380`、`:512-524` 与实际解析：`new URL('??id/client.js.map&rev=abc', 'http://127.0.0.1:3080/plugins/??id/client.js&rev=abc')` → `http://127.0.0.1:3080/plugins/??id/client.js.map&rev=abc`，实测）。chunk 脚本 trailer 是 `client.<name>.js.map?rev=<rev>`（`:315-321`），同样按脚本目录解析。
- **作者 map 的读取**：顶层 `readSourceMap(clientPath)` 读 `${clientPath}.map`；`ENOENT` 返回 `undefined`；存在则**要求普通 Source Map v3 对象**：`version === 3`、`sources` 为字符串数组、`names` 为字符串数组、`mappings` 为字符串，否则抛错（`:382-405`）。服务的 `private readonly readSourceMap`（`:1066-1074`）会捕获任何读取/解析错误，`ctx.logger.warn(error)` 后返回 `undefined`，于是该 section 回退 identity——所以 **indexed map（只有 `sections`）也不能当作者 map**：它会被判为 malformed map 回退，宿主日志里只留一条 warn，调试器侧没有显式报错。
- **拼接与剥离**：`prepareSource` 对每个 bundle 剥掉内部的 `//# sourceMappingURL=...` 与 `//# sourceURL=...`（`:365-375`）；因此 Vite `sourcemap: 'inline'` 或 bundle 自带 trailer 对 DSH 无效，只认同目录外置 `${clientPath}.map`。DSH 组合脚本自己再追加唯一的 trailer（`:377-380`、`:468-472`）。
- **组合成 indexed map**：`buildComboSourceMap` 逐资源建 section：有作者 map 时用 `comboSectionMap(resource, sourceMap)`；没有（`undefined`，含上述读取/解析失败）时用 `identitySectionMap(prepared.source, prepared.fallbackSource)`，其 `sources` 是 `/plugins/<pkg>/client.js`（或打包 bundle 的 `//# sourceURL=...` 路径，如 `/packages/.../lib/client.js`），`sourcesContent` 是捕获的 bundle 文本（`:431-442`、`:474-498`）。顶层 `file` 默认 `client.js`，chunk 传 `client.<name>.js`（`:475-478`、`:1253`）。
- **懒生成与缓存**：脚本在首次 `GET` 时拼一次；map 文件在首次 map `GET` 时才读、校验、组合并缓存 body；`HEAD` 不物化 body（`:869-904`、`:1211-1262`、`:781-789`）。响应头为 `content-type: application/json; charset=utf-8`、`cache-control: public, max-age=31536000, immutable`（`:885-888`、`:1337`）。未知组合、旧 rev、错方法分别 404/405（`:1322-1342`；README 与 `.vendor/deepseek-harness/docs/subsystems/client-modules.md:111` 同述）。
- **测试锚点**：`node-half.client.spec.ts:721-753` 证明 `sources:["src/first.ts"]` 被重定位为 `/plugins/<pkg>/src/first.ts` 且 map body 首次读取后保持；`:794-828` 证明 combo identity section 的 `sources:["/plugins/.../client.js"]` 与多 section 拼接；`:689-718` 证明坏 JSON map 回退 identity，以及非法 `sourceRoot`（`http://[`）回退 identity（后者在 `buildComboSourceMap` 的 catch 里无日志，见 §1.2）。

### 1.2 `comboSectionMap` 的精确规则与实测结果

源码（`.vendor/deepseek-harness/packages/client/modules/src/index.ts:414-429`）等价于：

```js
const sourcePaths = original.sources
const sourceRoot = typeof original.sourceRoot === 'string' ? original.sourceRoot : ''
const base = new URL(`/plugins/${resource.id}/client.js.map`, 'http://dsh.invalid')
const relocated = sourcePaths.map((source) => {
  const separator = sourceRoot !== '' && !sourceRoot.endsWith('/') && !source.startsWith('/') ? '/' : ''
  const resolved = new URL(`${sourceRoot}${separator}${source}`, base)
  return resolved.origin === base.origin
    ? `${resolved.pathname}${resolved.search}${resolved.hash}`
    : resolved.href
})
const section = { ...original, sources: relocated }
delete section.sourceRoot
```

要点：

- **基准是 per-resource 原始地址** `http://dsh.invalid/plugins/<package>/client.js.map`，不是 combo/map 的 `/plugins/??...` 地址。注释原文：「Resolve section sources against their original per-plugin map URL before combo relocation.」因此相对路径从 `/plugins/<package>/` 目录向上走；`<package>` 若带 scope（`@scope/name`）则占两段路径，向上几级的结果与 unscoped 包不同。
- `sourceRoot` 不是按 Source Map 规范“先作为 URL 再相对 source”处理，而是**纯字符串拼接**（只有在 `sourceRoot` 非空、不以 `/` 结尾、且 `source` 不以 `/` 开头时插入 `/`），然后一并 `new URL(...)`。生成后 `sourceRoot` 从 section 删除，js-debug 永远看不到 DSH combo 的 `sourceRoot`。
- 同源结果只返回 `pathname + search + hash`（根相对，总以 `/` 开头）；异源（`file:` 的 origin 为 `null`）或其它 scheme 返回完整 `href`。
- `new URL` 抛错（例如 `sourceRoot: "http://["`）被 `buildComboSourceMap` 捕获（`:486-492`），该 section 静默退回 identity map，而不是报错或保留原 sources。

实测解析表（按上面公式、Node 24 的 `new URL` 执行；id 为 `@scope/pkg` 或 unscoped 示例）：

| 输入 map 字段（id = 包名） | `comboSectionMap` 输出 `sources` | 说明 |
| --- | --- | --- |
| `{ sources: ["src/foo.ts"] }`，id `@scope/pkg` | `["/plugins/@scope/pkg/src/foo.ts"]` | 相对 map 目录；与测试 `src/first.ts` 一致 |
| `{ sources: ["../src/foo.ts"] }`，id `@scope/pkg` | `["/plugins/@scope/src/foo.ts"]` | 上跳一级到 scope 段 |
| `{ sources: ["../src/foo.ts"] }`，id `dsh-agent-atelier` | `["/plugins/src/foo.ts"]` | unscoped 时少一段，前缀不同 |
| `{ sources: ["../../../packages/grp/pkg/src/foo.ts"] }` | `["/packages/grp/pkg/src/foo.ts"]` | DSH 自产客户端 map 的约定（3 级回到根） |
| `{ sources: ["../../../src/client/foo.ts"] }`，unscoped | `["/src/client/foo.ts"]` | 3 级到根；scoped 也一样（URL 归一到根） |
| `{ sourceRoot: "../..", sources: ["src/foo.ts"] }`，id `@scope/pkg` | `["/plugins/src/foo.ts"]` | 拼接后为 `../../src/foo.ts`，从 `/plugins/@scope/pkg/` 上两级 |
| `{ sourceRoot: "../..", sources: ["/abs.ts"] }` | `["/plugins/abs.ts"]` | source 以 `/` 开头时不插分隔符：`"../.." + "/abs.ts"` 仍成为相对路径 |
| `{ sourceRoot: "https://cdn.example/src", sources: ["foo.ts"] }` | `["https://cdn.example/src/foo.ts"]` | 异源保留完整 href |
| `{ sources: ["/home/gg/repo/packages/client/foo/src/x.ts"] }` | 原样 | 同源绝对 pathname 保留 |
| `{ sources: ["file:///home/gg/repo/src/foo.ts"] }` | 原样完整 `file:` href | `file:` origin(`null`) ≠ `http://dsh.invalid` |
| `{ sources: ["webpack:///src/foo.ts"] }` / `["atelier:///src/foo.ts"]` | 原样 | 自定义 scheme 保留给 js-debug 的 `sourceMapPathOverrides` |
| `{ sources: ["//cdn.example/x.ts"] }` | `["http://cdn.example/x.ts"]` | 协议相对 URL 继承 http，保留完整 href |
| `{ sources: ["http://localhost:5173/src/foo.ts"] }` | 原样 | 异源保留完整 href |
| `{ sources: ["C:\\src\\foo.ts"] }` | `["c:\\src\\foo.ts"]` | `new URL` 把 `C:` 当 scheme；Windows 路径不应这样写 |
| `{ sources: ["../src/foo.ts?raw"] }` | `["/plugins/@scope/src/foo.ts?raw"]` | 查询串保留；js-debug 解析 source 时会去掉 `?` 之后 |
| `{ sourceRoot: "http://[", sources: ["src/index.ts"] }` | 抛 `Invalid URL` → 整段回退 identity | 静默回退，页面正常但断点失去源码绑定 |

（上表为公式复现的实测；DSH 自身测试只在 `node-half.client.spec.ts:741-743` 固定了 `src/first.ts`、`:707-718` 固定了非法 `sourceRoot` 的回退。）

### 1.3 js-debug 1.151.0 浏览器端如何消费这些 sources（源码）

`JSDEBUG` 是 1.151.0 的打包单行 `src/extension.js`；以下按函数/方法名定位：`Ra.sourceMapSourceToAbsolute`、`Ra.urlToAbsolutePath`、`qp`、`xS`、`wS`、`SS`、`Sm`、`ft`、`jr`、`Hp.create`（`src/extension.js`）。

浏览器端（`pwa-chrome` / `pwa-msedge` / `pwa-editor-browser` / `editor-browser` 共用；`inspectUri` 分支 `CS extends Ra` 同规则）对 source map 的一条 source 的解析顺序：

1. `shouldResolveSourceMap(metadata)`：`resolveSourceMapLocations` 默认浏览器为 `null`（不限制；Node schema 才排 `node_modules`）；不匹配就直接放弃解析该 map。
2. `normalizeSourceMapUrl(t)`：去掉 NUL，并截掉最后一个 `?` 之后的查询串（以 `.vue` 结尾的例外）。Vite dev 的 `App.tsx?t=12345` 会变成 `App.tsx`。**注意这只针对 source 条目；map 自己的 `sourceMappingURL`（带 `&rev=`/`?rev=`）仍按原 URL 请求。**
3. `o = wS(sourceRoot, t)`：若 map 有非空 `sourceRoot`，简单拼成 `sourceRoot + "/" + t`（不按 URL 语义处理）。DSH combo 已删 `sourceRoot`，Vite/tsc 的 `sourceRoot` 为空或不设，所以通常 `o === t`。
4. `s = sourceMapOverrides.apply(o)`：按 `sourceMapPathOverrides` 的正则（`xS`：键里只允许 0 或 1 个 `*`，其余字符转义，大小写不敏感，`*` 可跨 `/`；值里替换 `*` 为捕获）改写。**一旦改写命中，就直接把替换后的字符串当本地路径返回**（`Ke(s)`，不再做 URL 解析）；因此真正把虚拟路径映射到工作区文件的是 `sourceMapPathOverrides`，不是 `webRoot`。
5. 若原始 `t` 以 `file:///` 开头：`ft(t)` 解码成本地绝对路径返回（`file:` URL 直接绑定磁盘文件，无需任何配置）。
6. `t = decodeURIComponent(t)`；若 `path.isAbsolute(t)`（POSIX 上即以 `/` 开头）：**直接 `Ke(t)` 当作本地绝对路径返回**。这一步在 `pathMapping` 之前，所以 `webRoot`/`pathMapping` 不会把 `/packages/...` 或 `/plugins/...` 重写成工作区路径。
7. 否则（相对 source）：`SS(sourceRoot, metadata.compiledPath, pathMapping, Sm)` 求出编译脚本 URL 所在目录对应的本地目录，再把相对 `t` `path.resolve` 上去。`compiledPath` 是 URL 时 `PC()` 取 `pathname`，`Sm` 用 `pathMapping` 映射到本地；`webRoot` 在 `Hp.create` 里的合成就是 `pathMapping = { "/": e.webRoot, ...e.pathMapping }`（用户 `pathMapping['/']` 可覆盖）。所以相对 source 的基准是“编译脚本 URL 目录映射后的本地目录”，而不是 map 的 `sourceRoot`（无 `sourceRoot` 时）。

补充事实：

- 运行时默认（`JSDEBUG/src/extension.js` 的浏览器默认对象 `eA` 加上 `bf`）：`webRoot: "${workspaceFolder}"`、`pathMapping: {}`、`sourceMapPathOverrides: vg("${webRoot}")`、`outFiles: ["${workspaceFolder}/**/*.(m|c|)js", "!**/node_modules/**"]`、`resolveSourceMapLocations: null`、`sourceMaps: true`、`sourceMapRenames: true`、`enableContentValidation: true`、`disableNetworkCache: true`。`vg(r)` 生成的默认映射键是：`webpack:///./~/*`、`webpack:////*`、`webpack://@?:*/?:*/*`、`webpack://?:*/*`、`webpack:///([a-z]):/(.+)`、`meteor://💻app/*`、`turbopack://[project]/*`、`turbopack:///[project]/*`（前六条以 `r` 即 `${webRoot}` 为根，其中 `webpack:////*` 固定映射到 `/*`、盘符规则映射 `$1:/$2`；后两条 turbopack 用 `${workspaceFolder}`）。**默认里没有 `/packages/*`、`/src/*`、`/plugins/*`。**
- `package.json` 的 schema 展示默认 `sourceMapPathOverrides` 只列 3 条（meteor / webpack 两条），与 `extension.js` 运行时 `vg(...)` 的 8 条不同；配置解析是浅合并（`{...默认, ...用户}`），用户显式给出对象会整体替换默认。因此若依赖默认的 webpack 映射，自定义时需一并写出；本研究的 DSH/Vite 映射不依赖它们。
- `package.nls.json` 把 `webRoot` 描述为「workspace absolute path to the webserver root. Used to resolve paths like `/app.js` to files on disk. Shorthand for a pathMapping for "/"」。对**脚本 URL** 和**相对 source** 成立；对**以 `/` 开头的 map source**，上面的第 6 步先把它当本地绝对路径返回，描述容易让人误以为 `webRoot` 能重写 `/packages/...`——源码不是这样做的。
- 断点绑定取决于最终解析出的绝对路径与工作区文件路径一致；`sourcesContent` 只用于在本地文件不可用时显示/校验源码（`enableContentValidation` 默认 true）。这就是「DevTools 能看到源码」但工作区断点显示 `Unbound breakpoint` 的原因。
- `outFiles` 在这条 URL→本地路径的链路里不参与；它只喂给 `BreakpointsPredictor`（`Go`/`_c`：扫描本地 `.js` 及其 `.js.map`，在脚本加载前把 TS 断点预测到编译位置；`prefetchBreakpoints` 在 `pauseForSourceMap` 或 `perScriptSourcemaps === "yes"` 时跳过）。浏览器配置里把它设成实际构建输出目录即可减少扫描，不设也不影响已加载脚本的 map 解析。

### 1.4 哪些 sources 写法能 1:1 绑到工作区源码

把 §1.2 的 DSH 结果和 §1.3 的 js-debug 规则接起来：

| 构建产出的 source 写法 | DSH combo 后 | js-debug 结果 | 绑定工作区 `src/**` 的条件 / 风险 |
| --- | --- | --- | --- |
| 相对路径（如 Vite 默认 `../src/...`） | 折叠为根相对 `/plugins/...`（前缀随包名 scoped 深度变） | 当成本地绝对路径 `/plugins/...` | 必须配 `sourceMapPathOverrides` 映射该前缀；前缀随包名变化，不建议依赖 |
| 绝对 POSIX 路径（`/home/.../src/foo.ts`） | 原样 pathname | 直接当本地绝对路径 | 路径存在即绑定，无需配置；但换机器即失效、泄露构建机路径，**不可发布** |
| `file:///abs/path/src/foo.ts` | 完整 `file:` href | `ft()` 转本地绝对路径 | 无需配置即可绑定；同样只适合本机实验，不可发布；路径含 `?` 等 URL 特殊字符时不可靠（source 条目先被截掉 `?` 之后） |
| 自定义 scheme（`webpack:///...`、`atelier:///...`） | 完整 href 保留 | 需要 `sourceMapPathOverrides` 命中；否则按相对/绝对路径规则落到错误位置 | 可移植；每个开发者工作区需带同一条 override |
| 固定根相对命名空间（如 `/@dsh-agent-atelier/src/...`） | pathname 原样保留 | 需要 `sourceMapPathOverrides` 把前缀映射到 `${workspaceFolder}/src/*` | **推荐**：路径与机器无关、不泄露绝对路径；DSH 自产包用 `/packages/*` 同理（在 DSH 仓库里配 `"/packages/*": "${workspaceFolder}/packages/*"`） |
| 没有作者 map（当前本仓客户端） | identity section：`sources: ["/plugins/<pkg>/client.js"]`，`sourcesContent` 是 bundle | `/plugins/...` 是本地绝对路径（通常不存在），只能显示 bundle 文本 | 只能断在打包后的虚拟文件/内容上，不能到 `src/**` |

结论（建议）：本仓插件客户端若经 DSH combo 提供，用固定根相对命名空间 + `.vscode/launch.json` 的 `sourceMapPathOverrides`（例如 `"/@dsh-agent-atelier/src/*": "${workspaceFolder}/src/*"`），并保留 `sourcesContent`；`file://`/绝对路径仅用于一次性本机实验。DSH 本体包（tsdown 产物）已经用 `/packages/...` 约定，调试 DSH 仓库时给对应工作区加 `/packages/*` 映射即可（§2.3 给出其生成逻辑）。

## 2. Vite 三种输出形态的 source map 与调试器配置

> 实验环境：Vite 8.3.4（`/home/gg/dsh-plugin/agents-manager/node_modules/vite`，包依赖含 rolldown），Node 24；最小夹具与仓库原型同款 `@vitejs/plugin-react` 的 TSX 均在 `/tmp` 的一次性目录里跑。以下「实测」是命令输出；「源码」行号指本机安装的 Vite 8.3.4 `dist/node/...`。

### 2.1 dev server 原生 ESM

- **默认**：`environments.client.dev.sourcemap` 默认 `{ js: true }`（`dist/node/chunks/node.js:37275-37282`；类型见 `dist/node/index.d.ts:3371-3379`，标注 experimental）；`server.sourcemapIgnoreList` 默认忽略 node_modules（`index.d.ts:3380-3388`、`chunks/node.js:25225`），它只往 map 添加 `x_google_ignoreList`（`chunks/node.js:17659-17674`），不改 `sources`。
- **实测（dev server）**：
  - GET `/src/main.ts` → 200，尾部 `//# sourceMappingURL=data:application/json;charset=utf-8;base64,...`；解码 `{"sources":["main.ts"],"sourcesContent":[...],"version":3,...}`，无 `file`、无 `sourceRoot`。
  - GET `/src/nested/greet.ts` → `sources:["greet.ts"]`。
  - 带 `@vitejs/plugin-react` 的 TSX：`/src/App.tsx` → `sources:["App.tsx"]`；`/src/App.tsx?t=12345` → `sources:["App.tsx?t=12345"]`（js-debug 的 `normalizeSourceMapUrl` 会去掉 `?t=`）；`/src/main.tsx` → `sources:["main.tsx"]`。
  - `/@vite/client` → 内联 map `sources:["client"]`。
- **为什么是 basename（源码）**：Vite 在 dev transform 结束时若 `mod.file` 是绝对路径，会把绝对 `sources` 重写成相对 `mod.file` 所在目录的路径（`dist/node/chunks/node.js:20203-20214`）；随后 `injectSourcesContent` 补齐缺失内容（`:17614-17648`），`getCodeWithSourcemap` 用 `genSourceMapUrl` 追加内联 data URL（`:17649-17657`）。所以 Vite 8.3.4 的 dev map 默认既不是绝对路径也不是 `file://`，而是相对 source + 内联 map + `sourcesContent`。
- **js-debug 如何命中**：source `main.ts` 走相对分支；编译脚本 URL `http://host/src/main.ts` 经 `webRoot`（Vite root）映射到 `<webRoot>/src/main.ts`，dirname 为 `<webRoot>/src`，拼 `main.ts` 即真实文件；`?t=` 被剥掉。
- **配置**：`webRoot` = Vite 的 `root`。本仓原型 `prototype/settings-ui/vite.config.ts:5-7` 的 root 是 `prototype/settings-ui/`，现有 `.vscode/launch.json:7-13` 的 `webRoot: "${workspaceFolder}/prototype/settings-ui/"` 正好匹配；不需要 `sourceMapPathOverrides`。`outFiles` 不参与这条 URL 解析，浏览器下可省略。
- **现状提醒**：`pnpm proto:build` 用默认 `build.sourcemap`（false），`pnpm proto:preview` 的 dist 无 map；且 preview 服务的 URL 根是 `dist/`，若切到 preview 需要同时开启构建 map 并把 `webRoot` 改为 `${workspaceFolder}/prototype/settings-ui/dist`（规则见 §2.2/§2.4）。

### 2.2 vite build 产物

- **选项与默认**：`build.sourcemap?: boolean | "inline" | "hidden"`，默认 `false`；`true` 生成独立 map 文件，`inline` 把 map 作为 data URI 追加到产物，`hidden` 类似 `true` 但不在产物里写 `sourceMappingURL` 注释（`vite/dist/node/index.d.ts:2875-2882`）。
- **实测表**（app 模式，入口 `src/main.ts` 导入 `src/nested/greet.ts`，输出 `dist/assets/index-<hash>.js`）：

| 配置 | 产物 / trailer | map 内容（sources 等） |
| --- | --- | --- |
| 默认（不设） | 只有 `assets/index-4GxijYCk.js`，无 map、无 `sourceMappingURL` | — |
| `build.sourcemap: true` | 多出 `assets/index-4GxijYCk.js.map`；JS 尾部 `//# sourceMappingURL=index-4GxijYCk.js.map` | `{"file":"index-4GxijYCk.js","sources":["../../src/nested/greet.ts","../../src/main.ts"],"sourcesContent":[...],"version":3}`；无 `sourceRoot` |
| `build.sourcemap: "hidden"` | 仍产 `.map`，JS 无 trailer | 同上 |
| `build.sourcemap: "inline"` | JS 尾部 `//# sourceMappingURL=data:application/json;charset=utf-8;base64,...`，无 `.map` 文件 | 同上的 map 内联 |
| `build.sourcemap: true` + `rollupOptions.output.sourcemapPathTransform(rel, mapPath)` | 同 true | 把返回值固定为 `CUSTOM:${rel}|${mapPath}` 时，`sources` 原样变成 `["CUSTOM:../../src/nested/greet.ts|/tmp/vite-exp/dist-map-transform/assets/index-4GxijYCk.js.map", ...]` → 返回值**逐字**成为 source，不再相对化 |

- **库模式实测**（对应本仓 `scripts/chunk-build.mjs` 的 `build.lib`）：`sources:["../src/nested/greet.ts"]`、`sourcesContent` 存在、trailer `//# sourceMappingURL=chunk.cjs.js.map`；加 `rollupOptions.output.sourcemapExcludeSources: true` 后仍有 `sources` 但 `sourcesContent` 消失；`sourcemapPathTransform` 返回 `file:///...` 时 `sources` 就是 `file:///...`（再次说明返回值原样生效）。
- **绑定到工作区**：`sources` 相对 map 文件目录（`dist/assets/` 的 `../../src/...`）。无 `sourceRoot` 时 js-debug 用编译脚本 URL（`/assets/index-<hash>.js`）经 `pathMapping`（默认 `{"/": webRoot}`）映射出本地目录，再拼相对 source。因此 **`webRoot` 必须是被 HTTP 服务为 `/` 的那个目录（`dist`），不是工程根**：
  - `webRoot = <project>/dist` → `/assets/index.js` 映射到 `<project>/dist/assets/index.js`，dirname 为 `dist/assets`，拼 `../../src/main.ts` → `<project>/src/main.ts` ✅。
  - `webRoot = <project>` → 映射到 `<project>/assets/index.js`（磁盘上不存在，但 dirname 仍算 `<project>/assets`），拼 `../../src/main.ts` → `<parent>/src/main.ts` ❌。
- 若产物挂在 URL 前缀下（例如 `/plugins/<pkg>/`）而 `base` 让脚本从 `/plugins/<pkg>/assets/...` 加载，`webRoot` 的 `/` 映射不会自动剥前缀；需要 `pathMapping` 显式把该 URL 前缀映射到服务根，或者让静态服务把产物挂在 `/`。DSH combo 不走 `pathMapping`（§1.3 第 6 步），所以这条只适用于独立静态/dev 服务。
- **DSH 自身的先例**：`apps/web/vite.config.ts:162-177` 设 `base: "./"` 与 `build.sourcemap: true`；构建产物属于 `@deepseek-ai/dsh-web-frontend/dist`（`apps/web/package.json`），已安装 0.3.0-rc.4 中有 `dist/assets/index-DhwETCdw.js.map`（实测：100 个 sources、`sourcesContent` 存在、无 `sourceRoot`，如 `../../../../vendor/cosmokit/lib/index.js`、`../../src/node-module-stub.ts`；trailer `//# sourceMappingURL=index-DhwETCdw.js.map`）。在 DSH 源码工作区调试 shell 时，将 `webRoot` 指向构建输出目录（`apps/web/dist`）才能让这些相对 source 回到仓库文件；安装后的包布局对不上仓库，只能靠 `sourcesContent`。

### 2.3 「声明映射后的产物」的两种所指

1. **构建期声明/改写 source 路径（`sourcemapPathTransform`）**：Vite build 的 `rollupOptions.output.sourcemapPathTransform(relativeSourcePath, sourcemapPath)` 返回值原样写进 map 的 `sources`（§2.2 实测）。DSH client preset 正是这么做的：`packages/client/tsdown.client.ts:137-143` 的 `browserSourcePath` 在 source 以 `.` 开头时，以 map 路径解析物理文件，取相对仓库根的 `packages/...`，返回 `../../../packages/...`；`:1503-1511` 设 `sourcemapExcludeSources: false` 并用该 transform，注释写明 map 从 `/plugins/<scoped-package>/client.js.map` 提供、source 镜像 `/packages/<group>/<package>/src`、靠 `sourcesContent` 在未暴露 HTTP 路由时仍可读。tsdown 的 `tscSourceMapPlugin`（`:1592-1621`）把 `lib/types` 的 tsc map 串进客户端 map 并补齐 `sourcesContent`。这解释了本机已装 `@deepseek-ai/dsh-client-ui-conversation/lib/client.js.map` 的 `sources` 是 `../../../packages/...`（含少量内联包 `.../lib/index.js`）、`sourcesContent` 全非空（实测 92 个 sources，0 个空内容）。
2. **TypeScript `declarationMap`**：tsc 6.0.3 实测 `declaration: true, declarationMap: true` 额外产生 `lib/main.d.ts.map`，形如 `{"version":3,"file":"main.d.ts","sourceRoot":"","sources":["../src/main.ts"],"names":[],"mappings":""}`，并在 `.d.ts` 末尾写 `//# sourceMappingURL=main.d.ts.map`。它给编辑器做「从 `.d.ts` 跳回 `.ts` 源」；js-debug 只从运行脚本的 `sourceMappingURL` 加载 JS source map，不读取 `.d.ts.map`，因此 `declarationMap` 对双端断点没有帮助（`tsconfig.json:20` 的 `declarationMap: false` 与调试无关）。若票面「声明映射后的产物」指声明 `build.sourcemap: true` 后的产物，则按 §2.2。

### 2.4 Chrome/Edge js-debug 的配置约定

浏览器调试器的 `webRoot` / `sourceMapPathOverrides` / `outFiles` 语义对 `editor-browser`、`pwa-chrome`、`pwa-msedge` 相同（`editor-browser` 对应 js-debug 贡献的 `pwa-editor-browser` 配置默认集 `U6`/`eA`/`Hx`/`$x`；Chrome/Edge 用 `Sf`/`Wx`/`bg`/`qx`，且都构造 `Ra` 解析器）：

| 目标 | `webRoot` | `sourceMapPathOverrides` | `outFiles` / 备注 |
| --- | --- | --- | --- |
| Vite dev（含原型 4188） | Vite `root`（原型为 `${workspaceFolder}/prototype/settings-ui/`） | 不设（默认 webpack 规则用不到） | 不参与 URL 解析；可省略。`?t=` 会被忽略 |
| Vite build 经静态服务（`dist` 挂在 `/`） | 被服务目录（`dist`），不是工程根 | 不设（相对 sources 走 `pathMapping` 相对解析） | 可设 `${workspaceFolder}/dist/**/*.js` 给 `BreakpointsPredictor` 用；不设不影响已加载 map |
| DSH 宿主 combo（`/plugins/...`）里的插件源码 | 不改写插件 sources；只有调试 DSH shell 时才需 `<DSH 仓库>/apps/web/dist` | 必须：按构建产出的固定前缀，如 `"/@dsh-agent-atelier/src/*": "${workspaceFolder}/src/*"`；调试 DSH 仓库自身包另加 `"/packages/*": "${workspaceFolder}/packages/*"` | `webRoot` 帮不上 `/...` 开头的 sources（§1.3 第 6 步） |
| 独立桥接器 + Vite dev | 桥接器 Vite 配置的 `root` | 仅在桥接器自己改写了 sources 时需要 | 同上 |
| 独立桥接器 + 构建产物 | 桥接器静态服务的根（`dist`） | 同上 | 同上 |
| 原生 Chrome/Edge 启动 | 同 `editor-browser`；`request: "launch"` 时 `url` 会新开浏览器，登录/配对在打开的窗口里做；`attach` 可用 `urlFilter`/`port` 找现有页 | 同上 | 源码解析都在 `Ra`；`inspectUri` 时用 `CS extends Ra`，规则不变 |

补充：
- js-debug 默认 `webRoot = "${workspaceFolder}"`、`pathMapping = {}`，在 `Hp.create` 处合成 `pathMapping = { "/": webRoot, ...user }`；`sourceMapPathOverrides` 默认 `vg("${webRoot}")`。自定义 `sourceMapPathOverrides` 会整体替换默认对象；需要默认 webpack/turbopack 规则时请一并写出。
- 映射模式约束（`xS`）：每条键含 0 或 1 个 `*`，其余字符按字面转义、大小写不敏感、`*` 可跨 `/`；值含 0 或 1 个 `*`。命中 override 后结果直接作为本地路径返回，不再做 URL 解析。
- 浏览器默认 `resolveSourceMapLocations: null`（不限制）；`sourceMaps: true`；`sourceMapRenames: true`（用 names 表，非绑定必需）；`enableContentValidation: true`；`disableNetworkCache: true`。
- `editor-browser` 是 VS Code 1.151.0 内置浏览器调试类型（js-debug `package.json` 的 debuggers `editor-browser`/`pwa-editor-browser`，`package.nls.json` 标签 `Web App (Integrated Browser)`）；1.151.0 同时贡献 `pwa-chrome`/`pwa-msedge`（以及旧名 `chrome`/`msedge`），本文模板统一用 `pwa-*`/`editor-browser`。

## 3. Node 服务端与双 debugger 配置

### 3.1 tsc 生成的宿主 map（实测）

本仓分支 HEAD 的 `tsconfig.json:19` 是 `"sourceMap": false`（`:20` `declarationMap: false`），HEAD 构建不产宿主 map。已安装 profile 当前符号链接目标 worktree（`.agents/worktrees/0.3.x-migrate`）的 `tsconfig.json:19` 为 `true`，其实测 `lib/control/writes.js.map` 为 `{"file":"writes.js","sourceRoot":"","sources":["../../src/control/writes.ts"],"version":3}` 且无 `sourcesContent`，`lib/control/writes.js` 末尾是 `//# sourceMappingURL=writes.js.map`。

用 TS 6.0.3、`rootDir=src`、`outDir=lib`、`sourceMap/declaration/declarationMap` 全开做最小项目实测：

- `lib/main.js.map`：`{"version":3,"file":"main.js","sourceRoot":"","sources":["../src/main.ts"],"names":[],"mappings":"..."}`，**无 `sourcesContent`**；`lib/main.js` 末尾 `//# sourceMappingURL=main.js.map`。嵌套输出 `lib/nested/greet.js.map` 的 source 深度相应变成 `../../src/nested/greet.ts`（与上面已安装 worktree 的 `lib/control/writes.js.map` 一致）。
- Node 直接 `node lib/main.js --throw`：堆栈在 `file:///tmp/tsc-exp/lib/main.js:3`；`node --enable-source-maps lib/main.js --throw`：堆栈变为 `/tmp/tsc-exp/src/main.ts:6`（两条 frame 都到 `.ts`）。Node 从 map 文件位置相对 `sources` 找文件，不需要 `sourcesContent`。
- tsc 的 `sourceRoot` 是空字符串 `""`；js-debug 的 `wS("", t)` 等价于 `t`；Node 解析器把相对 source 相对编译文件**所在磁盘目录**拼。
- `.d.ts.map` 见 §2.3，不参与调试。

js-debug 1.151.0 Node 解析器（`fs extends qp`，`src/extension.js` 的 `fs.urlToAbsolutePath` / `fs.sourceMapSourceToAbsolute`）：

- `sourceMapPathOverrides` 先作用于 source（`i = apply(t)`）；命中则用覆盖结果；否则对 `sourceRoot + source` 再匹配一次；再走 `file:///` 或相对/绝对路径规则。
- 无覆盖时：`file:///` → 本地路径；相对路径 → `SS(sourceRoot, compiledPath, {"/": basePath}, ...)`，`compiledPath` 是磁盘文件时以其 dirname 为基准；`basePath` 来自 `cwd`（`fs.getOptions`: `basePath: t.cwd`）。因此 tsc 的 `../src/...` 只要编译文件与 map 在磁盘上的相对位置不变就会命中 `.ts`，**不需要**为 Node 写 source 路径 override。
- `outFiles` 默认 `["${workspaceFolder}/**/*.(m|c|)js", "!**/node_modules/**"]`（js-debug `package.json` pwa-node）；`BreakpointsPredictor` 用它扫描本地 `.js` 及 sibling `.js.map`，在脚本加载前把 TS 断点预测到编译位置。本仓宿主 `lib/**/*.js` 在 workspace 内且不在 node_modules，默认已覆盖；显式写 `["${workspaceFolder}/lib/**/*.js"]` 更窄。
- `resolveSourceMapLocations`：pwa-node schema 默认 `["${workspaceFolder}/**", "!**/node_modules/**"]`；`extension.js` 运行时 `vf` 的兜底是 `["**", "!**/node_modules/**"]`。两者都排除 `node_modules`，且不以「其他 worktree 的符号链接真实路径」为特例。若插件经 `node_modules` 符号链接加载**另一个 worktree**，Node 的模块 URL 通常取 realpath，真实 `.js`/map 在 `${workspaceFolder}` 之外：要么把那个 worktree 作为 VSCode 工作区打开，要么显式把真实路径加进 `resolveSourceMapLocations`（例如 `["**", "!**/node_modules/**"]` 或具体路径）并让 `outFiles` 覆盖它；仅靠 `sourceMapPathOverrides` 改名不如直接开对工作区稳定。
- `sourceMaps` 默认 `true`；`sourceMapRenames` 默认 `true`（仅影响 names）。Node 运行时 `--enable-source-maps` 与 VSCode 调试器各自独立读同一份 map：前者让终端堆栈映射到 `.ts`，后者走 inspector + js-debug；两者都需要外置或 inline map，`sourceMap: false` 时都没有。

### 3.2 DSH 宿主启动与当前环境事实

- 已安装 DSH 0.3.0-rc.4 的 `dsh` 是 `lib/bin.js`（shebang `#!/usr/bin/env node`），在**同一 Node 进程**内 `runCli`；`dsh web` 的启动参数（`.vendor/deepseek-harness/packages/bundle/web-app/src/startup.ts:59-81`）：`--host <host>`、`--no-open`、`--port <port>`（`0` 让 OS 选）、`--public-url <url>`、`--trusted-host <authority...>`、`--tls-cert/--tls-key`。因此用 Node 的 `NODE_OPTIONS` 加 inspector 即可：

  ```sh
  NODE_OPTIONS="--inspect=127.0.0.1:9230" dsh web --no-open --port 3080
  ```

  若已有 3080 进程在跑且未开 inspector，它无法 attach；换端口或用测试 profile 重启（不要指望浏览器刷新能接上）。若 `dsh` 内部为某些插件派生 Node 子进程，调试配置可开 `autoAttachChildProcesses`。
- **不要混淆**：DSH 自己的 `--inspect` 是 built-in inspector 插件的 Host 调试窗口开关（`packages/experimental/inspector/src/host/plugin.ts:287` 检查 `cmdlineArgs` 含 `--inspect`），不是 Node 的 `--inspect`；Node inspector 要用 `NODE_OPTIONS`/`node --inspect`。
- 已实测的 HTTP 行为（运行中的 3080）：`GET /` 返回 401 登录页（标题 `Connect to this Host`）；`GET /plugins/does-not-exist/client.js` 返回 **404**（未被 401 拦住，印证 `/plugins` 路由 `auth: "anonymous"`）；`GET /assets/index-DhwETCdw.js` 与 `.map` 返回 200（shell 静态资源公开，`cache-control: no-cache`）。因此服务端源码 map 获取不需要登录 cookie；浏览器 UI 本身需要完成登录/配对才渲染。
- 本机现状（2026-12-19，只读核对）：`~/.dsh/profiles/web/node_modules/dsh-agent-atelier` 是符号链接 → `../../../../dsh-plugin/agents-manager/.agents/worktrees/0.3.x-migrate`（该 worktree 当前分支 `integration/159-control-route-auth`，不是本分支）。要在 VSCode 里断到插件宿主/客户端源码，VSCode 打开的工作区必须与这个实际构建目录一致；否则需要把 profile 链接切到目标 worktree（用户操作），或改 `outFiles`/`resolveSourceMapLocations` 到真实路径。该 worktree 的 `scripts/build-client.mjs:44` 仍是 `sourceMap: false`、`lib/client.js` 无 trailer/无 `.js.map`——这是**当前客户端不能断到 src 的根因**。

### 3.3 独立桥接器的 Node 侧

独立桥接器的入口/端口/URL 布局由兄弟票定义，尚未落地；对调试而言规则与 §3.1 相同：

- 用 `node`/`tsx` 直接启动桥接器时，`pwa-node` 的 `request: "launch"` 配 `program` + `cwd` 即可；若它加载 `lib/**/*.js`（tsc 产物带 `.js.map`），设 `outFiles: ["${workspaceFolder}/lib/**/*.js"]`、`resolveSourceMapLocations: ["${workspaceFolder}/**", "!**/node_modules/**"]`、`sourceMaps: true`。若桥接器源码直接以 TS 运行（Node 原生类型擦除/tsx），断点落在桥接器源码文件本身，是否 1:1 取决于运行器是否发 source map（本会话未实测 tsx / Node 原生擦除的具体 map 行为；Node 原生类型擦除不改行号）。
- 若桥接器与 DSH 宿主同时运行，Node inspector 用不同端口（例如宿主 9230、桥接器 9231），`launch`/`attach` 各自独立；浏览器页若也有两个端口，各自配置 `url`。
- 如果独立桥接器复用 DSH 的 `/plugins` combo 路由，浏览器侧按 §1/§2.4 的 DSH 行处理（source 已被重定位成根相对，要 override）；如果它直接是 Vite dev server，按 Vite dev 行（webRoot = Vite root）；如果它静态服务 Vite build 的 `dist`，按 build 行（webRoot = dist）。

### 3.4 `.vscode/launch.json` 模板（同工作区双 debugger）

以下是模板（**未提交进 `.vscode/`**；仓库 HEAD 已有 `.vscode/launch.json:7-26` 的浏览器配置与 `:77-89` 的 Node 9230 attach 配置，可基于它们增补）。`<...>` 是占位符，等 #162 的入口与源码前缀命名确定后替换。

```jsonc
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "node",
      "request": "attach",
      "name": "Node：附加到 9230（DSH 宿主）",
      "port": 9230,
      "sourceMaps": true,
      "outFiles": ["${workspaceFolder}/lib/**/*.js"],
      "resolveSourceMapLocations": ["${workspaceFolder}/**", "!**/node_modules/**"],
      "skipFiles": ["<node_internals>/**", "**/@deepseek-ai/cordis/lib/index.js"]
    },
    {
      "type": "editor-browser", // 或 pwa-chrome / pwa-msedge
      "request": "launch",
      "name": "DSH Web GUI（3080）",
      "url": "http://127.0.0.1:3080/",
      "webRoot": "${workspaceFolder}", // 只有调试 DSH shell 的 Vite 产物时才需改为 <DSH 仓库>/apps/web/dist
      "sourceMapPathOverrides": {
        // 前缀必须与 §1.4/§2.3 的客户端构建输出一致：
        "/@dsh-agent-atelier/src/*": "${workspaceFolder}/src/*"
        // 调试 DSH 仓库自身包时另加：
        // "/packages/*": "${workspaceFolder}/packages/*"
      }
    },
    {
      "type": "node",
      "request": "attach", // 或 launch + program/runtimeArgs 启动桥接器
      "name": "Node：附加到 9231（独立桥接器）",
      "port": 9231,
      "sourceMaps": true,
      "outFiles": ["${workspaceFolder}/lib/**/*.js"],
      "resolveSourceMapLocations": ["${workspaceFolder}/**", "!**/node_modules/**"],
      "skipFiles": ["<node_internals>/**"]
    },
    {
      "type": "editor-browser",
      "request": "launch",
      "name": "独立桥接器：浏览器（<port>）",
      "url": "http://127.0.0.1:<port>/",
      "webRoot": "${workspaceFolder}" // Vite dev 的 root；Vite build 静态服务时填 dist 目录
    }
  ],
  "compounds": [
    {
      "name": "双端：DSH 宿主 + 浏览器",
      "configurations": ["Node：附加到 9230（DSH 宿主）", "DSH Web GUI（3080）"]
    },
    {
      "name": "双端：独立桥接器 + 浏览器",
      "configurations": ["Node：附加到 9231（独立桥接器）", "独立桥接器：浏览器（<port>）"]
    }
  ]
}
```

说明：
- 启动 DSH 宿主带 inspector 的命令见 §3.2；也可以在 `tasks.json` 加后台任务/`preLaunchTask`，但本会话没有实测其 ready 匹配，故模板不附（现有 `.vscode/tasks.json:5-20` 的 Vite 后台任务可作格式参考）。
- 若浏览器改用 `pwa-chrome`/`pwa-msedge`，写 `"type": "pwa-chrome"`（或 `pwa-msedge`），`request: "launch"` + `url`，`sourceMaps`/`sourceMapPathOverrides`/`webRoot` 与上表一致；`editor-browser` 与 `pwa-*` 共享 §1.3 的解析器。
- 工作区要与 `~/.dsh/profiles/web/node_modules/dsh-agent-atelier` 的 realpath 一致；否则 Node 断点会落到别的 worktree 或解析不到。模板里的 `sourceMapPathOverrides` 假设客户端构建采用 `/@dsh-agent-atelier/src/...` 规范前缀；采用其它方案（如 DSH 仓库 `/packages/*`）时替换键。

## 4. 验收、发布与陷阱

### 4.1 「VSCode 里同时断到服务端与客户端源码并单步」的可复现步骤

> 本会话只做了源码、构建夹具、HTTP 与 URL 解析探针；以下步骤需人在带 GUI 的 VSCode 里执行并记录结果。前置：确认工作区与 profile 符号链接真实路径一致（§3.2），且 #162 调整后的构建已经产出 map。

1. **核对构建前提**（在 VSCode 打开的 worktree 中）：

   ```sh
   readlink -f ~/.dsh/profiles/web/node_modules/dsh-agent-atelier
   # 必须等于 VSCode 打开的工作区路径。本机 2026-12-19 指向
   # /home/gg/dsh-plugin/agents-manager/.agents/worktrees/0.3.x-migrate，不是本分支。

   pnpm run build
   # 客户端：外置 .map 必须是普通 v3 Source Map（有 sources/names/mappings，不能只有 sections）。
   node -e "const fs=require('fs'); const m=JSON.parse(fs.readFileSync('lib/client.js.map','utf8')); console.log(m.sources ?? m.sections);"
   ls lib/client.js.map lib/client.editor.js.map lib/client.list.js.map lib/client.registry.js.map
   # 宿主（sourceMap:true 后）：tsc 生成的 map 应指向 src。
   node -e "const fs=require('fs'); const m=JSON.parse(fs.readFileSync('lib/control/writes.js.map','utf8')); console.log(m.sources, 'sourcesContent' in m);"
   ```

   期望：客户端 map 的 `sources` 是 §1.4 约定的前缀（例如 `/@dsh-agent-atelier/src/...`），而不是 `/plugins/<pkg>/client.js`；宿主 map 的 `sources` 形如 `["../../src/control/writes.ts"]`。注意 `build-client.mjs` 目前根本不写 map，这一步在 #162 修好前会失败——这是当前已知状态，不是验收失误。
2. **启动带 inspector 的 DSH 宿主**（若 3080 已被未开 inspector 的实例占用，换 `--port` 并同步改 `launch.json` 的 `url`）：

   ```sh
   NODE_OPTIONS="--inspect=127.0.0.1:9230" dsh web --no-open --port 3080
   # 可选：确认 Node inspector 已在监听
   curl -sS http://127.0.0.1:9230/json/list | head -c 160
   ```

   在浏览器里完成登录/配对（`GET /` 未登录是 401 登录页；`/plugins` 的 map 请求不需要 cookie）。
3. **在 VSCode 运行双端 compound**：「双端：DSH 宿主 + 浏览器」（§3.4 模板）。确认 Debug 视图同时有 Node 附加会话与浏览器会话，页面停在 DSH Web GUI。
4. **核对实际被解析的 sources**：在已登录页面的 DevTools/控制台（或用 Network 面板找 `.map` 请求）里取启动图字段 `globalThis.__DSH_BOOT__.batches[0].url` 拼出 map URL；`__DSH_BOOT__` 是宿主注入的启动图（`packages/client/modules/src/index.ts:653`、`docs/subsystems/client-modules.md:129`）。

   ```js
   const b = globalThis.__DSH_BOOT__.batches[0]
   const mapUrl = new URL(b.url.replaceAll("/client.js", "/client.js.map"), location.href)
   const map = await (await fetch(mapUrl)).json()
   console.log(map.sections.flatMap(section => section.map.sources).slice(0, 5))
   ```

   期望看到约定前缀（如 `/@dsh-agent-atelier/src/...` 或 `/packages/...`），而不是 identity fallback 的 `/plugins/<pkg>/client.js`。也可在 Chrome/Edge DevTools 的 Sources 面板看解析后的源码 URL。
5. **客户端断点 + 单步**：在 `src/client/**` 或 `src/dsh/client/**` 的 TSX/TS 文件（例如某面板的渲染函数或 `fetch` 调用前的函数）设断点；在页面重载或打开「智能体工坊」面板触发。期望：VSCode 断点变为已绑定（无 `Unbound breakpoint`），暂停时调用栈与编辑器打开的是工作区里的 `.tsx/.ts` 路径，F10 单步逐行对应 TypeScript 源码，而不是打包后的 `client.js` 行。
6. **服务端断点 + 单步**：在 `src/control/**` 或 `src/dsh/host/**` 中会被该界面操作触发的处理函数设断点（可用控制路由请求触发）；从浏览器触发同一操作。期望：Node 会话命中，调用栈显示工作区 `src/**.ts` 而非 `lib/**.js`；F10 单步停留在 TS 行。
7. **双端交替单步**：在客户端发出控制请求前的一行设断点，在对应服务端处理函数设断点；命中客户端后在调用栈/作用域里逐步，再继续到服务端命中。两个会话都在同一工作区里，且都可以单步查看 `src/**`。
8. **可选：原型 Vite dev 验证**：`pnpm proto` 后启动「原型：调试（4188）」（`.vscode/launch.json:7-13`），在 `prototype/settings-ui/src/**` 断点。按 §2.1 的解析规则应 1:1 命中（现有 webRoot 已匹配 Vite root）；若此处能断而 DSH 插件不能，问题就缩小到 DSH combo 的 sources 重定位/override，而不是 VSCode 配置本身。
9. **可选：终端堆栈验证**：宿主带 `--enable-source-maps` 运行（`NODE_OPTIONS="--inspect=127.0.0.1:9230 --enable-source-maps"`）触发一个 `src/**` 抛出的错误，终端堆栈应显示 `src/...ts:line`（与 §3.1 的 tsc 实验同机制）。

### 4.2 常见失败模式

| 症状 | 原因 | 处置 |
| --- | --- | --- |
| 客户端断点全部不绑定；调试器停在 `/plugins/<pkg>/client.js` 或只显示打包后的文本 | 没有 `lib/client.js.map`，或 map 字段/JSON 不合法，或把 indexed map 当作者 map；DSH 服务的 `readSourceMap` 捕获后 `logger.warn` 并走 identity fallback（§1.1） | 让构建产出普通 Source Map v3 外置 `${clientPath}.map`；重建并重启宿主；查宿主日志的 `client-modules` warn；用 `node -e` 核对 `sources` |
| 能看到 TS 源码（sourcesContent），但工作区断点是 Unbound | `sources` 被解析成工作区里不存在的路径（常见：`/plugins/...`、`/packages/...`、`/src/...` 没有 override；或 `webRoot` 指错目录）。`sourcesContent` 只供显示 | 加 `sourceMapPathOverrides` 把固定前缀映射到 `${workspaceFolder}/src/*`；用 §1.3 的顺序核对最终本地路径 |
| Vite build preview 断点落到错误目录 | `webRoot` 用了工程根或 dev 根；或 `build.sourcemap` 未开启（原型构建默认关） | `webRoot` 设为被服务的 `dist`；开启 `build.sourcemap: true` 后重建 |
| Vite dev 断点落到 `<root>` 外或错误目录 | `webRoot` 不是 Vite 的 `root`（相对 source 以编译脚本 URL 目录为基准） | dev 用 Vite root；build 用 dist；二者不要混用同一配置 |
| 断点绑定但命中行号偏移 | 手写包装层加/减了行（`scripts/chunk-build.mjs:39-47` 的 `wrapChunk` + factory 包装、`scripts/build-client.mjs:153-180` 的整包包装与逐模块拼接）未重算 map 行偏移；或脚本与 map 不是同一次构建；`enableContentValidation` 内容不一致警告 | 让 map 覆盖最终字节（用 bundler 生成最终包装产物或做行/列偏移重映射）；原子重建脚本与 map |
| 重建后断点仍停在旧行，或旧 map 请求 404/旧请求不再返回 | DSH 的 `rev` 来自 `client.js` 的 `mtimeMs/ctimeMs/size`（`index.ts:246-249`），只重写 `.map` 不改变 rev；combo/map 响应在首次 GET 后缓存（`:869-904`、`:721-753`） | 构建时让 `client.js` 与 `.map` 一起重写（改变 mtime/大小），或重启宿主；确认新 rev URL 被请求 |
| 宿主 Node 断点不绑定，或命中 `lib/**.js` | `tsconfig` 的 `sourceMap` 未开/未重建；VSCode 工作区与 profile 符号链接的真实路径不是同一目录；`resolveSourceMapLocations`/`outFiles` 未覆盖；attach 到错误端口/进程 | 打开符号链接真实指向的 worktree；开 `sourceMap: true` 重建；显式 `outFiles`/`resolveSourceMapLocations`；确认 9230 inspector |
| Node 断点绑定到另一个路径的 `.ts` | 同一插件在多个 worktree 有构建，profile 链接指向的不是当前 VSCode 窗口 | 统一链接目标或切换 VSCode 工作区；不要用符号链接路径打开而让 Node 解析 realpath |
| map 请求 401/403，或只有带浏览器的会话能取到 map | 宿主把 `/plugins`/map 放在了需要认证的路由后；js-debug 首次 Node HTTP 不带 cookie，随后 CDP 带凭据重试（§4.4）；若认证靠 `Authorization` 头/一次性头则两条路都失败 | DSH `/plugins` 保持 `auth: "anonymous"`；自定义宿主用 cookie 认证并保持页面已附加；不要把 map 放在 header token 之后 |
| map 请求 200 但无 source、页面控制台/调试器报 map 解析警告 | `comboSectionMap` 遇到非法 URL（如坏 `sourceRoot`）会**静默**回退 identity（`index.ts:486-492`）；或作者 map 不是普通 v3 | 检查 map 的 `sources`/`sourceRoot` 是否为合法 URL 文本；用 `node -e "new URL(...)"` 逐条验；看浏览器 Network 返回的 map JSON |
| 同样的相对 source 在 scoped 与 unscoped 包下前缀不同 | `comboSectionMap` 以 `/plugins/<package>/client.js.map` 为基准，`/plugins/@scope/pkg/` 多一段路径（§1.2） | 构建用固定命名空间（transform 输出根相对前缀），不要依赖 Vite 默认相对 `../src/...` |
| chunk 断点不命中而主 bundle 命中 | 懒加载 chunk 没有同目录 `client.<name>.js.map`，或其 sources/行偏移不对；DSH 对 chunk 只认 `${clientPath}.map` | 为每个 chunk 产出外置 map（并覆盖 `wrapChunk` 包装偏移），确认 `lib/client.<name>.js.map` 被请求 |

### 4.3 打包发布后 sources / sourcesContent 是否还有意义

- **工作区 1:1 绑定是开发检出（checkout）的属性，不是发布产物的属性。** map 里的 `sources` 要么是相对 map URL/磁盘 map 的路径，要么是 DSH 重定位后的根相对 URL path，要么是虚拟 scheme；这些命名空间只在 map 与对应 `src` 目录同时存在、且调试器配置了正确前缀映射的机器上有意义。发布后的安装布局（`node_modules/<pkg>/lib/...`）与仓库源码树不再对应：相对 sources 找不到原文件，`/plugins/...`、`/packages/...` 也不存在（除非用户正好有匹配检出并配了 override）。
- **`sourcesContent` 是发布后仍可读源码的唯一通用载体。** 浏览器 DevTools/VSCode 在解析不到本地文件时可以用它显示源码（但工作区断点仍不会绑定）。DSH 自己的客户端产物就是这种取舍：已装 `@deepseek-ai/dsh-client-ui-conversation/lib/client.js.map` 的 `sources` 是 `../../../packages/...` 这类仓库 URL，同时 `sourcesContent` 全部有内容（实测 92 个 source、无空内容）；Vite 的 DSH web shell map 也带完整 `sourcesContent`。本仓发布产物若想保留 SPA DevTools 可读性，应保留 `sourcesContent`（Vite 默认带；`rollupOptions.output.sourcemapExcludeSources: true` 可去掉）。
- **发布产物里不要出现 `file://` 或绝对磁盘路径**：它们泄露构建机路径，且在别的机器上解析为不存在的文件，反而比虚拟 URL 更差。若要做本机 `file://` 实验，用条件化的 `sourcemapPathTransform`（仅本地 dev 构建）而不是提交到发布配置。
- **本仓发布清单当前不含 `src`**：`package.json:34-39` 的 `files` 只有 `lib`、`cordis.patch.yml`、`bundled`、`README.md`。因此开启 `sourceMap: true` 后 `lib/**/*.js.map` 会随 `lib` 一起进入发布内容，但 tsc 默认不写 `sourcesContent`（§3.1），安装用户只能得到指向不存在 `src/...` 的堆栈路径。若希望安装后可读宿主源码，可用 TS 的 `inlineSources: true`（实测：与 `sourceMap: true` 同开时 map 多出 `sourcesContent: ["export const x: number = 1\n"]`），或干脆把 `.map` 排除出发布包；这是产品/体积/源码开放的取舍，见 §5。
- 打包时 Vite 产物体积与源码暴露需一并考虑：带 `sourcesContent` 的 map 会把 TS 源码（含注释与内部字符串）暴露给能取到 map 的人。当前 DSH `/plugins` 路由对 map 与 bundle 一样是 anonymous 静态内容（§4.4），并非额外鉴权边界；是否随发布分发 map/内容应明确决定。

### 4.4 Map URL 上的 rev、鉴权、cookie、缓存对调试器的影响

- **rev 放进了 URL，且 map URL 原样保留查询串。** DSH combo map URL 形如 `/plugins/??<pkg>/client.js.map,...&rev=<rev>`，chunk map 形如 `/plugins/<pkg>/client.<name>.js.map?rev=<rev>`（§1.1）。js-debug 的脚本处理里用 `Ms(e.url, e.sourceMapURL)` 解析相对 `sourceMappingURL`，之后请求完整 URL（`JSDEBUG/src/extension.js` 的 `scriptParsed` 处理处，约 offset 659501 的 `e.sourceMapURL` 分支；实现细节按函数名核对）。查询串只从 **source 条目** 里被 `normalizeSourceMapUrl` 去掉，不从 map URL 去掉。
- **rev 的生成不看 map 内容**：`artifactRevision` 对客户端文件的 `mtimeMs/ctimeMs/size` 做哈希（`index.ts:246-249`），组合 rev 由 `[id, rev]` 再哈希（`:459-465`），截 12 个十六进制字符。因此：改 `src` 并重新生成 `client.js` 通常会改 mtime/size → 新 rev → 新 URL → 新的 map body；但**只重写 `lib/client.js.map` 而不动 `client.js`** 不会改 rev。DSH 的 `responses` 表在组合时优先复用已有 URL 的响应（`:877-904`），map 只在首次 map GET 时读一次（`:721-753` 测试），所以只改 map 文件时宿主可能继续发旧 map，直到重启宿主或让 `client.js` 的元数据变化。
- **缓存**：DSH 对 combo/chunk 响应返回 `cache-control: public, max-age=31536000, immutable`（`index.ts:209-210`、`:1336`），这是把 rev 当内容版本号用的常规做法；rev 变了 URL 就变，1 年 immutable 不会挡新版本。浏览器调试侧，js-debug 默认 `disableNetworkCache: true`，并在目标初始化时调用 `Network.setCacheDisabled({ cacheDisabled: true })`（`JSDEBUG/src/extension.js` 的 `Network.setCacheDisabled` 调用处）；CDP 回退取 map 时也显式 `disableCache: true`。js-debug 自身有 `knownMaps` 按 `sourceMapUrl` 缓存并依据 metadata `cacheKey` 决定是否重载；同一 rev URL 在一次会话里通常复用，新 rev/新页会重新取。Vite dev 的 map 是内联在 transform 结果里的，没有单独 map 请求，`?t=` 变化会让脚本 URL 变；Vite build 的静态资源有内容哈希，重建后 JS/map 文件名都会变。
- **鉴权与 cookie**：js-debug 浏览器适配器的 HTTP 客户端先走直接 HTTP 拉取（不带浏览器 cookie），失败（非 ok 响应）才回退 `Network.loadNetworkResource({ frameId, url, options: { includeCredentials: true, disableCache: true } })` 走 CDP（`JSDEBUG/src/extension.js` 的 `fetchHttp`/`fetchOverBrowserNetwork`，约 offset 850713）。结论：
  - **cookie 鉴权**的 map 路由在页面已附加、浏览器会话有 cookie 时可通过回退取得；但首选会被 401/403 挡一次再重试，且只有浏览器调试（不是纯 Node）有 CDP 回退。
  - **`Authorization` 头 / 一次性自定义 token / mTLS 之外的自定义头**：js-debug 两条路都不带这类头，map 取不到；把 token 放在 map URL 查询串里才可能成功，但 DSH combo URL 不带 token。
  - DSH 当前 `/plugins` 注册为 `auth: "anonymous"`（`index.ts:731`），实测未知路径 404 而非 401，map 获取不需要登录；DSH shell 的 `/assets/*` 实测 200 公开（`cache-control: no-cache`）；只有 index HTML 未登录返回 401 登录页。未来的独立桥接器若给 `/plugins` 加鉴权，需要意识到上述调试器取图路径。
- **其它 js-debug 开关**：`sourceMaps` 默认 true；`sourceMapRenames` 默认 true（用 `names` 映射变量名，某些路径会额外取源码，非绑定必需）；`enableContentValidation` 默认 true（比对运行内容与本地/来源内容）。
- **Vite dev 无鉴权负担**（默认只绑 loopback 的 dev server；`--host` 暴露到外网是另一回事）。若独立桥接器把 Vite dev server 包进需要 cookie 的入口，同理要保留 map/模块的取回路径。

## 5. 未验证 / 需要人裁决的问题

1. **VSCode UI 端到端未实跑。** 本会话没有 GUI 调试会话，§4.1 的断点绑定、`editor-browser` 登录后 URL 匹配、`sourceMapPathOverrides` 的实际生效与 `sourcesContent` 回退行为均未在界面上确认；§1.3 的 js-debug 规则来自 1.151.0 打包源码阅读与逐函数推演，建议由有 GUI 的人按 §4.1 跑一次并记录「断点已绑定（无 Unbound）/调用栈路径/单步」三件证据。
2. **客户端 source URL 规范前缀待 #162 定名。** 本研究推荐固定根相对命名空间（示例 `/@dsh-agent-atelier/src/...`）+ `sourceMapPathOverrides`，且不加 `file://`/绝对路径；备选是沿用 DSH 的 `/packages/...` 或直接把构建输出目录映射给 Vite 风格相对路径（仅当不经过 DSH combo）。命名、由 `sourcemapPathTransform` 生成还是构建后再写、`.vscode/launch.json` 是否随仓提交示例，需要裁决。
3. **发布策略：map 是否随包分发、是否带 `sourcesContent`、宿主是否开 `inlineSources`。** 当前 `files` 会把 `lib/**/*.js.map` 一起发布；`inlineSources` 可让安装用户读宿主源码，`sourcemapExcludeSources` 可去掉客户端内容。体积、源码暴露（DSH `/plugins` map 为 anonymous）和调试体验需要产品决定。
4. **独立桥接器入口/端口/URL 前缀与鉴权方式尚未定。** §3.3/§3.4 的桥接器部分只能给占位模板；若桥接器复用 DSH combo 路由，选型会影响 browser override；若桥接器给 map 加 cookie/header 鉴权，header token 会让 js-debug 取不到 map，需要设计成匿名本地路由或把凭据放 URL/保持 cookie。
5. **map-only 重建与 DSH 宿主缓存。** 目前 rev 只看 `client.js` 元数据、map body 首次 GET 后缓存（§4.4）。建议构建流程保证 `client.js` 与 map 原子重写；若希望支持仅重算 map（例如只改 sourcemap 配置/重新生成 map 而 JS 字节不变），则需要宿主侧修正（把 `.map` 纳入 rev/重读），或明确禁止这种构建方式。是否改宿主属于跨仓决定。
6. **客户端构建包装层与 map 行偏移。** `scripts/build-client.mjs` 是手写 wrapper + 逐模块 `transpileModule`，`scripts/chunk-build.mjs` 是 Vite 库构建后再 `wrapChunk` 加前缀；要拿到正确的行号，要么把包装放进一次 bundler 构建（由工具生成最终 map），要么做 map 行/列偏移重映射。这超出「路径约定」但直接决定断点准确性，需在 #162 的实现票落方案。
7. **DSH 版本漂移与 scope 深度。** `.vendor` 为 0.3.0-rc.3（`181d6850ad`），本机装的是 0.3.0-rc.4；已核对两边的 `comboSectionMap` 行为/产物一致（源码与已装 map 实测），但若升到更新 rc/正式版，应重跑 §4.1 的 map 检查。另外 `comboSectionMap` 的基准 `/plugins/<package>/` 使相对 sources 的前缀依赖包名是否 scoped；如果本仓将来改 scoped 包名而仍用 Vite 默认相对 sources，映射会变，建议纳入构建守卫（检查 map `sources` 前缀）。
