# 平台回归基线（升版判定口径的事实输入）

> 日期：2026-12-15。范围：本仓 HEAD `44d82a3`（分支 `refactor/0.3.x-migrate`）在 **Linux / WSL2** 上的实测基线，加上源码与测试里的平台假设枚举。
> 背景：#116 map 的裁决票 #120「升版时的平台回归判定口径」。#113 声称 Windows 上 96 条红灯（五类根因），#114 声称客户端只认 POSIX 分隔符。没有**当前**基线，就分不清「升版引入的失败」与「本来就有的失败」。本文产出那份基线与约束裁决的事实。
> 性质：**实测 + 枚举**，不是 API 事实，也**不做裁决**。宿主 API 事实在 `docs/agents/harness-facts.md`；升版过程经验在 `docs/research/2026-12-15-dsh-upgrade-lessons.md`；静默退化枚举在 `docs/research/2026-12-15-silent-degradation-inventory.md`。

## 0. 方法与 provenance

**LSP 缺席声明。** 本会话没有任何 `lsp_*` 工具，符号级验证（`find_symbol` / `inspect_symbol` / `find_references`）**不可用**。按 `AGENTS.md` 的要求明说：以下结论全部来自**直接读文件**与文本检索，不是符号级影响分析。涉及导出面的判断（例如「`wingOf` 是纯函数」）以读到的函数体与实测调用为据，没有做引用面扫描。

**一次 check。** `pnpm run check` 只跑了一次，完整输出（103 行）留在 `/tmp/atelier-check-full.log`（临时文件，会过期；关键数字已全部抄进本文）。之后没有重跑静态守卫 / typecheck / vitest 三件套，只做只读实验。

**只读实验。** 用 `node --input-type=module -e` 直接 import 真实模块（`test/support/memory.ts`、`src/yaml/lines.ts`、`src/client/ui-core/workspace-scope.ts`、`scripts/checklist/ui-copy.mjs`），并用 `path.win32` 造 Windows 路径形状喂给真实函数。**没有修改任何源码或测试文件，没有为了让用例变绿而动过断言，没有执行任何 git 写操作**（无 commit / checkout / stash / push）。

**工作树状态（基线的一部分）。** 记录时 `git status` 的已跟踪改动只有一项：` M scripts/vendor-worktree.mjs`（18 增 13 删）。内容是把 `linkFarm` 从「先整树硬链接、再删 `.git`」改成「遍历时省略 `.git` 条目」（`scripts/vendor-worktree.mjs:484`），外加注释改写。它不在 `src/` 或 `test/` 下，不影响本次基线；两个 research agent 共用本 worktree，该改动**未被触碰**（另有一份未跟踪的 `116-exec.txt`，是另一 agent 的会话产物，不是本次产出）。

| 项 | 值 |
|---|---|
| 平台 | Linux on WSL2，内核 6.18.33.2-microsoft-standard-WSL2，x64 |
| Node / pnpm | v24.22.3 / 11.28.5 |
| vitest / typescript | 5.0.5 / 6.0.3 |
| _locale_ | `LANG=zh_CN.UTF-8`、`LC_ALL=zh_CN.UTF-8`（**不是** en-US，见 §5 第 6 项） |
| HEAD | `44d82a3c525bf560f22ec1cac2c6fa198596442d` |
| 宿主 pin | gitlink `160000 3c8592f5417a5cb74e52832ac656260f3a3b58ee`；`.vendor/deepseek-harness/.dsh-vendor-pin` 同值（一致） |
| `DSH_SOURCE` | 未设；anchors 走 `scripts/checklist/paths.mjs:12` 的默认 `~/repo/deepseek-harness`，该目录存在 ⇒ 锚点是**真解析**，不是「未判定」 |
| vitest 单实例门 | `dsh-client-test-runtime` 与根解析到同一个 `.pnpm/vitest@5.0.5_…` 路径 ⇒ 通过（`docs/research/2026-12-15-dsh-upgrade-lessons.md:81` 的验证门） |
| CI | 无。守卫挂在 `pnpm run check` 与 `.githooks/pre-commit`（`scripts/check.mjs:3`） |

## 1. 当前红灯基线

**红灯数 = 0。失败清单为空。** 三步逐项：

| 步骤 | 命令 | 结果 | 计数 |
|---|---|---|---|
| 静态守卫 | `node scripts/check.mjs`（`package.json:45`） | **通过** | 6 项检查全 ✓，11897ms |
| 类型检查 | `tsc -p tsconfig.json --noEmit`（`package.json:42`） | **通过** | 0 条诊断（无输出） |
| 单测 | `vitest run`（`package.json:43`） | **通过** | 文件 70 passed / 1 skipped（71）；用例 **1110 passed / 0 failed / 4 skipped**（1114）；5.34s |

编排口径：`package.json:46` 是 `node scripts/check.mjs && pnpm run typecheck && pnpm test` 的串行与——**前一步红则后两步不跑**。本次三步都跑到了，所以三个结果都是实测值，不是推断。

### 1.1 静态守卫逐项

| # | 项 | 结果 | 实测计数 | 耗时 |
|---|---|---|---|---|
| 1 | self-test | ✓ | 185 条断言全部有牙 | 86ms |
| 2 | bundle | ✓ | 运行时依赖无宿主包；7 个第三方库 | 0ms |
| 3 | deps | ✓ | devDependency 68/68 已安装 | 14ms |
| 4 | import 矩阵 | ✓ | 125 文件 / 559 条 import，零违规 | 209ms |
| 5 | ui-copy | ✓ | 67/67 处（界面翼 7 + 服务端翼 60）· 124 文件 · 键 620 = 字典 620 | 60ms |
| 6 | anchors | ✓ | 314 处 `path:line` 全解析 + 432 处裸 `src/` 路径存在 · 39 个 markdown | 11528ms |
| — | scratch | **未启用** | 默认不跑（`scripts/check.mjs:64` 的步骤表）；需要时 `--scratch` | — |

anchors 一项占静态段 97% 的耗时，且是唯一依赖外部 DSH 源码树的步骤：缺树时它把 `missing` 降级成「未判定」并整体报 **warn 而非 fail**（`scripts/checklist/anchors.mjs:133`、`scripts/checklist/anchors.mjs:153`）。基线必须记清这一项是「真解析」还是「未判定」，否则下次升版的绿可能是假的。

### 1.2 平台专属集怎么门控（问题 2）

全仓 `process.platform` 只出现 **3 次，全部在 `test/platform/` 下，全部是 `describe.runIf`**。**没有** `describe.skipIf`、`it.runIf`、`.skip`、`.todo`。

| 位置 | 门 | Linux 上 |
|---|---|---|
| `test/platform/posix.test.ts:21` | `describe.runIf(process.platform !== 'win32')` | **跑 1 条**：`test/platform/posix.test.ts:28` 的 `mode & 0o777 === 0o600` |
| `test/platform/windows.test.ts:26` | `describe.runIf(process.platform === 'win32')` | **skip 1 条**：真盘新建 / 改名 / 读回（不钉位模式） |
| `test/platform/windows.test.ts:38` | `describe.runIf(process.platform === 'win32')` | **skip 3 条**：混合分隔符摄入键（`test/platform/windows.test.ts:40`）、按原生分隔符列目录（`test/platform/windows.test.ts:53`）、盘根前缀不重复尾分隔符（`test/platform/windows.test.ts:59`） |

即 **windows 集 4 条在 Linux 上 0 跑 4 skip**，整个文件被 vitest 计为 `1 skipped` 文件；posix 集 1 条跑且绿。门控判据写在 `test/platform/posix.test.ts:4`：只收「真值随平台变」的断言，功能断言留在原套件。所以这不是「Windows 跑不了所以关掉」，而是「换个平台就没有真值」——这个区别对 #120 很关键（见 §6）。

`vitest.config.ts` 里**没有任何平台相关配置**：无 `environment`、无按平台的 include/exclude。`vitest.config.ts:78` 的排除列表（`.vendor/**`、`.agents/**`、`.codebuddy/**`、`.dsh/**`、`.trae/**`、`.qoder/**`）作用是防止把上游 DSH 套件与本仓的 worktree 副本拾进来，与平台无关。jsdom 全仓只由 `test/host-client-t-seat.test.tsx:1` 的 `// @vitest-environment jsdom` pragma 声明，是唯一一个。`vitest.config.ts:84` 的 `server.deps.inline` 收窄到 `dsh-client-` 前缀，也是平台无关的（理由见 `docs/research/2026-12-15-dsh-upgrade-lessons.md:63`）。

### 1.3 逐文件用例数（可 diff 的基线）

下次升版对这张表 diff：**用例数变了、skip 数变了、文件数变了，都是信号**，即使全绿。

| 文件 | 用例 | 状态 | | 文件 | 用例 | 状态 |
|---|---|---|---|---|---|---|
| `test/abortable-load.test.ts` | 5 | ✓ | | `test/panel-focus.test.ts` | 8 | ✓ |
| `test/advisor-panel.test.ts` | 13 | ✓ | | `test/panel-header.test.ts` | 22 | ✓ |
| `test/agent-assembly.test.ts` | 21 | ✓ | | `test/panel-shell.test.ts` | 4 | ✓ |
| `test/agent-catalog.test.ts` | 42 | ✓ | | `test/platform/posix.test.ts` | 1 | ✓ |
| `test/alias-registry.test.ts` | 39 | ✓ | | `test/platform/windows.test.ts` | 4 | **↓ 4 skipped** |
| `test/chunk-i18n.test.ts` | 17 | ✓ | | `test/plugin.test.ts` | 18 | ✓ |
| `test/client-build.test.ts` | 21 | ✓ | | `test/prompt-preview-port.test.ts` | 6 | ✓ |
| `test/control-assemblies.test.ts` | 4 | ✓ | | `test/prompt-preview-route/wire.test.ts` | 15 | ✓ |
| `test/control-client.test.ts` | 11 | ✓ | | `test/prompt-preview-seam.test.ts` | 3 | ✓ |
| `test/control-compose.test.ts` | 11 | ✓ | | `test/prompt-preview-segments/ledger.test.ts` | 10 | ✓ |
| `test/control-core.test.ts` | 37 | ✓ | | `test/prompt-preview-segments/purity.test.ts` | 6 | ✓ |
| `test/control-failures.test.ts` | 3 | ✓ | | `test/prompt-preview-segments/segments.test.ts` | 25 | ✓ |
| `test/control-frontmatter-edit.test.ts` | 12 | ✓ | | `test/prompt-preview-ui/preview-model.test.ts` | 30 | ✓ |
| `test/control-node-write.test.ts` | 3 | ✓ | | `test/prompt-preview-ui/preview-panel.test.ts` | 38 | ✓ |
| `test/control-scope.test.ts` | 9 | ✓ | | `test/prompt-preview-ui/preview-seam.test.ts` | 13 | ✓ |
| `test/control-session.test.ts` | 23 | ✓ | | `test/prompt-preview-ui/segments.test.ts` | 4 | ✓ |
| `test/discovery.test.ts` | 31 | ✓ | | `test/providers-registry.test.ts` | 7 | ✓ |
| `test/dsh-client-apply.test.ts` | 4 | ✓ | | `test/registry-alias-detail.test.ts` | 17 | ✓ |
| `test/failures.test.ts` | 16 | ✓ | | `test/registry-chunk.test.ts` | 4 | ✓ |
| `test/failures-wiring.test.ts` | 8 | ✓ | | `test/registry-file.test.ts` | 22 | ✓ |
| `test/frontmatter.test.ts` | 17 | ✓ | | `test/registry-i18n-batch3.test.ts` | 17 | ✓ |
| `test/host-client-t-seat.test.tsx` | 4 | ✓ | | `test/registry-i18n-batch4.test.ts` | 14 | ✓ |
| `test/host-failures.test.ts` | 2 | ✓ | | `test/registry-model-detail.test.ts` | 45 | ✓ |
| `test/host-llm-events.test.ts` | 2 | ✓ | | `test/registry-model-page.test.ts` | 26 | ✓ |
| `test/host-prompt-preview.test.ts` | 19 | ✓ | | `test/registry-model.test.ts` | 25 | ✓ |
| `test/host-summon.test.ts` | 2 | ✓ | | `test/registry-prompts-page.test.ts` | 37 | ✓ |
| `test/host-system-prompt.test.ts` | 3 | ✓ | | `test/registry.test.ts` | 4 | ✓ |
| `test/host-tools.test.ts` | 6 | ✓ | | `test/registry-writes.test.ts` | 25 | ✓ |
| `test/host-wiring.test.ts` | 57 | ✓ | | `test/resolve-model-chain.test.ts` | 48 | ✓ |
| `test/i18n-diagnostic-emit.test.ts` | 17 | ✓ | | `test/source-provider.test.ts` | 7 | ✓ |
| `test/i18n-diagnostic-render.test.ts` | 23 | ✓ | | `test/summon.test.ts` | 15 | ✓ |
| `test/i18n-panel.test.ts` | 20 | ✓ | | `test/trans-text.test.tsx` | 11 | ✓ |
| `test/i18n-preview-notes.test.ts` | 11 | ✓ | | `test/workspace-scope.test.ts` | 21 | ✓ |
| `test/i18n.test.ts` | 7 | ✓ | | `test/model-entry.test.ts` | 4 | ✓ |
| `test/i18n-types.test.ts` | 20 | ✓ | | `test/observations.test.ts` | 13 | ✓ |
| `test/pane-layout-css.test.ts` | 5 | ✓ | | | | |

71 个文件，1114 条用例（1110 跑 + 4 skip）。vitest 另报 `Isolate 71 workers spawned · ~111ms startup each`——每文件一个 worker，这是 `docs/research/2026-12-15-dsh-upgrade-lessons.md:81` 那条单实例纪律的代价面，不是平台问题。

## 2. #113 五类根因的今日重数（问题 3）

**最重要的发现：五类在 HEAD 上都已修完，而且修在 #115 升版之前。** 票面写的「根因已定位、修法已定，**待实施**」与仓库状态不一致——#113 仍是 OPEN / `ready-for-agent`，但它的五类修法已经落地：

```
c61e329  fix(test): 内存端口与夹具按平台原生路径规范化（#113 H1/H2）
110aa02  fix(test): tsc 诊断输出解析兼容 CRLF（#113 H3）
6eec939  fix(test): 发现测试改用 resolve/isAbsolute 比较（#113 H4）
9187dad  test(platform): 平台专属断言拆入 posix/windows 集（#113 H5）
beb99f6  chore(test): 审查收口（#113）
21a6fff  feat(host): 对标 DSH 0.3.0-rc.2 …（#115 升版）
```

`c61e329` 只直接改了 8 个 H1 套件中的 3 个（control-core / control-scope / host-wiring）加 source-provider 与两个 support 模块——其余套件经 `createControlFixture` / `createInMemoryControlCore` 间接受益，因为修的是**摄入层**。

| 类 | 票面声称（2026-12-03 / `73d3ae6`） | 今日残留（Linux 可测） | 证据 | Windows 实际红灯 |
|---|---|---|---|---|
| **H1** 内存夹具 POSIX-only | 75 条 / 8 套件 | **0 个平台破坏性构造** | `test/support/memory.ts:68` 摄入即 `resolve()`、`test/support/memory.ts:75` 与 `test/support/memory.ts:80` 用 `sep`；`test/support/control-fixture.ts:62` 起 `resolve` + `join` | **未测** |
| **H2** source-provider 自带内存端口 | 1 条 | **0** | `test/source-provider.test.ts:38` 与 `test/source-provider.test.ts:41` 已用 `sep`；`test/source-provider.test.ts:123` 那条用例的键全用 `join()` | **未测** |
| **H3** i18n 类型验收按 LF 解析 tsc | 17 条 | **0**（切分已 CRLF 感知） | `test/i18n-types.test.ts:46` 与 `test/i18n-types.test.ts:73` 都是 `split(/\r?\n/)` | **未测** |
| **H4** discovery 的 POSIX 绝对路径断言 | 2 条 | **0** | `test/discovery.test.ts:615` 改成与 `resolve('/explicit')` 对照；`test/discovery.test.ts:649` 改成 `isAbsolute` | **未测** |
| **H5** control-node-write 的 POSIX mode | 1 条 | **0**（改为显式门控） | `test/control-node-write.test.ts:21` 与 `test/control-node-write.test.ts:23` 只留功能断言；`0o600` 移到 `test/platform/posix.test.ts:28`；`GLOSSARY.md:127` 已记「0600 私密保证仅 POSIX 成立」 | **未测**（该条在 Linux 恒 skip） |
| 合计 | **96** | **0（构造层面）** | | **无法在 Linux 测** |

**H1 的写法残留（不是失败残留）。** 三个套件仍用模板串拼 POSIX 键：`test/control-session.test.ts:12` 与 `test/control-session.test.ts:14`、`test/control-failures.test.ts:18`、`test/control-assemblies.test.ts:13`。它们今天不会在 Windows 上红，理由有两条，都核过：

1. 键在摄入时被 `resolve()`（`test/support/memory.ts:68`），provider 根用 `join()`（`test/support/memory.ts:145`），产品侧 cwd 也 `resolve()`（`src/catalog/discovery.ts:268`）、条目路径 `join()`（`src/providers/fs/source.ts:59`）⇒ 两边同形。
2. 这三套**不拿产品输出的路径与 POSIX 字面量比较**。唯一一处路径等值断言是 `test/control-session.test.ts:130` 的 `expect(result.cwd).toBe(PROJECT)`，而 `result.cwd` 是 `src/control/core.ts:279` 对调用方入参的**原样回声**（`options?.cwd ?? projectRoot`），不经解析 ⇒ 平台惰性。

对照：`test/control-client.test.ts:138` 的 `files.get(REGISTRY)` 之所以安全，是因为 `REGISTRY` 解构自 `test/control-client.test.ts:17` 建的 fixture（`test/control-client.test.ts:21`，路径已 `resolve` + `join`），不是字面量。

**H3 的前提无法在 Linux 核实。** `test/i18n-types.test.ts:47` 的正则与 `test/i18n-types.test.ts:74` 的 `includes('test/fixtures/i18n/')`、`test/i18n-types.test.ts:185` 的 `split('/')` 仍写死正斜杠。它们成立的前提是票面那句「tsc 在 Windows 上仍输出正斜杠路径，但行尾是 CRLF」。**这是 Windows 侧的 tsc 行为，本机测不到**；CRLF 那一半已修，正斜杠那一半仍是未验证的假设。

**Linux 上测不到的三项（明确列出）：**

1. **NTFS 位模式**：`test/platform/windows.test.ts:26` 那条真盘用例在 Linux 恒 skip；`test/platform/posix.test.ts:28` 在 Windows 恒 skip。两边都拿不到对方的真值。
2. **Windows tsc 的输出形状**（H3 的前提，见上）。
3. **`resolve('/dsh-proj')` 的盘符落点**：取决于进程 cwd 所在卷，本机是 POSIX，无法模拟出 `F:\dsh-proj` 的真实落点（只能用 `path.win32` 模拟语义，见 §6）。

**分母也变了。** 票面是 `96 failed | 1004 passed (1100)`；今天是 1114 条（+14）。所以「96」不能直接当今天的已存在失败集合做减法——票面数字属于另一个 commit、另一个分母。

## 3. 守卫自身的平台假设（新发现，票面没有）

**第二个重要发现：静态守卫在 Windows 上会红，而且与测试套件无关。** #113 只量了 `pnpm test`，没量 `check` 的静态段；它的验收口径把「Windows 上 `pnpm run check` 全绿」当目标，但没人测过守卫本身能不能在 Windows 上绿。

机制的根在 `scripts/checklist/files.mjs:13`：`listFiles` 返回 `relative(base, path)`，Windows 上 `path.relative` 产**反斜杠**。两个消费方把它拼成 `` `${base}/${f}` `` 后与 POSIX 字面量比较：

| 位置 | 机制 | 后果 | 本机实测 |
|---|---|---|---|
| `scripts/checklist/matrix.mjs:175` + `scripts/checklist/matrix.mjs:159` | 文件令牌成 `src/client\chunks\registry\…`；层表 `dir` 是带尾斜杠的 POSIX（`scripts/checklist/matrix.mjs:73`、`scripts/checklist/matrix.mjs:86`），`startsWith` 全部失配 | 除入口 `src/index.ts` 外**每个被扫文件**报「不在任何层」（本次 125 中的 124，推算） | **是**：`path.win32.relative` 产 `client\chunks\registry\model-detail.tsx`，`'src/'+…`.startsWith(`src/client/`) = `false` |
| `scripts/checklist/ui-copy.mjs:67` + `scripts/checklist/ui-copy.mjs:43` | `wingOf` 用 `startsWith('src/client/')` 判翼 | 界面翼全部被误判成服务端翼（翼计数翻面） | **是**：真实 `wingOf('src/client\features\advisor.tsx')` 返回 `'server'`（POSIX 拼法返回 `'ui'`） |
| `scripts/checklist/ui-copy.mjs:154` | `baseline.files[file]` 的键是 POSIX（`scripts/checklist/i18n-baseline.json:9` 起 9 个文件键） | 9 个基线文件键全失配 ⇒ 各报「基线外新文件」，棘轮变成满屏红 | 机制同上（键失配是字符串比较，未跑 Windows） |
| `scripts/checklist/anchors.mjs:41` | `execFileSync('find', [… '-path', … '-not', …])` | Windows 的 `find.exe` 是**文本查找**工具，参数不兼容 ⇒ 抛错被 catch 吞 ⇒ 该锚点判 `missing`。`DSH_SOURCE` 存在时（本机就是）指向 DSH 源码树的锚点全红 | **否**（无 Windows） |

**反证：同一个守卫里已经有写对的口径。** `scripts/checklist/matrix.mjs:190` 对相对引用的目标显式 `.split('\\').join('/')`，`scripts/build-client.mjs:112` 对模块 id 同样处理。所以这是**遗漏**，不是「守卫有意只支持 POSIX」的设计决定。

其余脚本层：

- `scripts/vendor-worktree.mjs:505` 的 `execFileSync('cp', ['-a', …])` 只在 `--copy` 档走；默认农场走 `scripts/vendor-worktree.mjs:436` 的 `linkTree` + `scripts/vendor-worktree.mjs:448` 的 `fs.linkSync`，且 `scripts/vendor-worktree.mjs:451` 已识别 `EXDEV` / `EPERM` 并给出「改用 --copy」的提示。`docs/agents/harness-facts.md:90` 已记明 NTFS 无目录硬链接、Windows 优先第 2 档（不链 vendor）。
- `.githooks/pre-commit:1` 是 `#!/bin/sh`，`.githooks/pre-commit:27` 用 `mktemp "${TMPDIR:-/tmp}/…"`，第 43–45 行用 `grep -E` / `sed` / `tr` 提取摘要。依赖 POSIX shell 与 coreutils；Git for Windows 自带 `sh`，但 `core.hooksPath` 接线与 `TMPDIR` 落点**未在 Windows 核实**。
- `scripts/checklist/paths.mjs:12` 的 `DSH_SOURCE` 默认 `join(homedir(), 'repo/deepseek-harness')`：`homedir()` 跨平台，但「本机有没有那份 checkout」是**环境事实**，不是平台事实——新克隆的 Windows 机器上大概率没有，于是 anchors 走 warn 分支（§1.1）。

**对 #120 的含义（事实，不是裁决）**：把「Windows 上 `pnpm run check` 全绿」当升版门，今天不可达——不是因为产品代码，而是因为守卫自己。

## 4. 产品侧的 CRLF 假设（本机可复现，两条实测）

**第三个重要发现：CRLF 不只是测试基建问题。产品的写路径今天就坏，而且不需要 Windows 就能复现。**

**机制。** `src/yaml/lines.ts:20` 的 `KEY_LINE_RE = ^(key):(.*)$`。JavaScript 的 `.` **不匹配 `\r`**（`\r` 是行终止符），`$` 在无 `m` 标志时只匹配串尾 ⇒ 任何带 `\r` 的行都让 `src/yaml/lines.ts:47` 的 `splitKeyLine` 返回 `undefined`。实测四条：

| 输入 | `splitKeyLine` |
|---|---|
| `'gpt5:'` | `{ indent: 0, key: 'gpt5', inline: '' }` |
| `'gpt5:\r'` | `undefined` |
| `'  gpt5:\r'` | `undefined` |
| `'available: true\r'` | `undefined` |

**读侧先剥 `\r`，写侧不剥。** 读：`src/catalog/registry-file.ts:541` 与 `src/catalog/frontmatter.ts:121` 都 `replace(/\r$/, '')`。写：`src/control/registry-edit.ts:458` 的 `toEditableLines`（`src/control/registry-edit.ts:461` 直接 `split('\n')`）与 `src/control/frontmatter-edit.ts:109` 同样直接 `split('\n')`，**不剥 `\r`**。于是同一份 CRLF 文件「读得到、改不了」。

**实测 A：registry 编辑被拒，诊断误导。** 同一份 `models: / gpt5: / provider / model / available: true`，LF 与 CRLF 两个对照：

| 行尾 | `snapshot` 读到 | `applyRegistryEdit(setAvailable false)` | 文件字节 |
|---|---|---|---|
| LF | `gpt5 available:true` | `ok: true` | `available: false` 已落 |
| CRLF | `gpt5 available:true`（**读正常**） | `ok: false`，`code: 'invalid-edit'`，消息 `model "gpt5" is not in …` | **原样不变** |

链路：`src/control/registry-edit.ts:390` 的 `findSection` 用 `startsWith('models:')`，`'models:\r'` 命中 ⇒ 段找到了；`src/control/registry-edit.ts:413` 的 `findEntryLine` 调 `splitKeyLine` 拿 `undefined` ⇒ 返回 −1 ⇒ `src/control/registry-edit.ts:353` 报「模型不在这个文件里」。**文件里明明有，诊断说没有。**

**实测 B：frontmatter 编辑自己制造重复键。** CRLF 的 `agent.md` 上 `plan(setFrontmatterField description)`：

- LF 对照：`entries: 1`、`rejections: []`、`commit ok: true`。
- CRLF：`entries: 0`、`rejections: [{ code: 'unparseable-frontmatter', message: 'key "description" is declared more than once' }]`、`results: []`、文件不变。

机制：`src/control/frontmatter-edit.ts:109` 切行后每行带 `\r` ⇒ `splitKeyLine` 全 `undefined` ⇒ `keyIndex < 0` ⇒ `src/control/frontmatter-edit.ts:123` 走 `lines.push(line)` **追加第二条 `description:`** ⇒ 读侧校验判重复键并拒绝。**写路径制造了它随后报告的那个重复键**，而使用者看到的是「你的文档有重复键」，不是「编辑器不支持 CRLF」。

**覆盖缺口。** CRLF 用例只覆盖读侧与「正文块编辑」：`test/control-core.test.ts:162`（`setBlockText`，断言在 `test/control-core.test.ts:170` 保留 CRLF 围栏）、`test/frontmatter.test.ts:232`、`test/control-compose.test.ts:39`、`test/registry-file.test.ts:231`。`test/registry-writes.test.ts` 与 `test/control-frontmatter-edit.test.ts` 里 `\r` 出现 **0 次**——**没有一条 CRLF 的键行编辑用例**。

**平台相关性。** 本仓**无 `.gitattributes`**，行尾完全由客户端 `core.autocrlf` 决定；本机未设（Linux）。Windows 侧若为 `true`（Git for Windows 安装器的常见默认，**本机未核实**），检出即 CRLF ⇒ 面板的模型开关与 frontmatter 编辑静默拒绝 + 误导诊断。`bundled/default/default.agent.md` 随包发布、不经 git 检出，是 LF。

**升版相关性。** 这条与 DSH 版本无关，是**已存在**的产品缺陷；按 #120 的口径它不该算「升版引入」。但它是「Windows 上产品真的坏」的一个实例，且**今天就能在 Linux 上钉住**——这直接影响「Windows 跑不了怎么算没有平台回归」的答案。

## 5. 其它平台假设（按升版触发的可能性排序）

| 排名 | 位置 | 假设 | 升版怎么会踩 | 本机可测性 |
|---|---|---|---|---|
| **1 高** | `test/support/client-host.ts:154`（#115 新增） | 对 `requireHere.resolve()`（`test/support/client-host.ts:153`）返回的**文件系统路径**用 `lastIndexOf('/')` 切目录，再在 `test/support/client-host.ts:156` 手拼 `'/lib/client.js'` 交给 `import()` | 这是 #115 为 React 19 / test-runtime 新搭的装载桥，是 T 座位集的唯一入口；下次升版再动 client 包名单或装载路径就要改这里 | **机制已实测**（见下） |
| **2 高** | 守卫三处（§3） | `relative()` 的反斜杠 vs POSIX 字面量；`find` 二进制 | 升版必跑 `check`，守卫先红，把真正的升版信号埋掉 | 2 处机制已实测，`find` 未测 |
| **3 中** | `src/providers/fs/write.ts:33` | `rename` 覆盖目标；文件头注释（`src/providers/fs/write.ts:6`）声称「rename replaces the target … atomic」 | 宿主换 atomic-write 实现或升版后写路径改动时，这条保证的平台边界会被重新暴露 | **未测**；且 `test/control-node-write.test.ts:23` 与 `test/platform/windows.test.ts:33` 都只 rename 到**不存在**的目标 ⇒ 覆盖冲突路径零断言 |
| **4 中** | #114 两处（不重述，见票）：`src/client/ui-core/workspace-scope.ts:105` / `src/client/ui-core/workspace-scope.ts:107`、`src/client/ui-react/workspace-select.tsx:47` / `src/client/ui-react/workspace-select.tsx:49` | 只认 `/` | 宿主在 Windows 传原生路径即失真；升版若改工作区列表的传参形态就触发 | **已实测**：`normalizeWorkspacePath('F:\repos\proj\')` 原样返回（尾反斜杠不剥）；`matchWorkspaceByPath` 对带尾反斜杠的同一目录返回 `undefined`，不带则命中。两个函数都是**纯字符串函数、不 import `node:path`** ⇒ Windows 行为可在 Linux 直接断言。现有用例 `test/workspace-scope.test.ts:58` 只喂 POSIX |
| **5 中** | CRLF 写路径（§4） | `split('\n')` 不剥 `\r` | 与 DSH 版本无关，但升版后若在 Windows 上验收，它会是第一批红 | **已实测复现两条** |
| **6 低** | `src/catalog/discovery.ts:112`、`test/support/memory.ts:86`、`src/control/failures.ts:240` | `localeCompare` 不带 locale 参数 ⇒ 随 OS locale / ICU 变 | 唯一会动的时机是 Node / ICU 升版 | **已实测**：en-US / zh-CN / de-DE / tr-TR 对 `.hidden`、`Bad_Name`、`a_b`、`a-b`、`alpha`、`flat.md`、`README.md`、`registry.yaml`、`tidy`、`Zed` 的排序**完全一致**；且 agent 名受 `src/catalog/discovery.ts:40` 的 lowercase-kebab 约束。本机 `LANG=zh_CN.UTF-8` 已非 en，仍全绿 ⇒ 现实风险低 |
| **7 低** | `test/client-build.test.ts:146` | `execFileSync('node', …)` 依赖 PATH（同文件 `test/client-build.test.ts:98` 用的是 `process.execPath`） | 升版换 Node 版本 / 换 runner 时 PATH 形态可能变 | 未测；两种写法并存说明是遗漏 |
| **8 低** | `scripts/chunk-build.mjs:11` | 走 `vite` 构建 ⇒ esbuild / rolldown / lightningcss 的**原生二进制**按平台分发 | 升版换 vite / esbuild 版本时，要确认 win32 变体仍在锁文件里 | `pnpm-lock.yaml` 已含 52 处 `win32` 条目 ⇒ 锁文件层面 Windows 可解析 |

**第 1 项的实测机制（为什么它是静默退化而不是普通报错）。** 用 Windows 形状的 `require.resolve` 结果走一遍真实表达式：

- `lastIndexOf('/')` = −1 ⇒ `slice(0, -1)` 砍掉末字符 ⇒ 目录成 `…\dsh-client-modules\package.jso`；
- 拼出的 import 说明符是 `…\package.jso/lib/client.js` ⇒ 既不是合法 URL 也不是存在的文件；
- 失败被 `test/support/client-host.ts:158` 的 `isMissingModule`（`test/support/client-host.ts:89`，认 `ERR_MODULE_NOT_FOUND` / `MODULE_NOT_FOUND`）**吞掉** ⇒ 17 个 client bundle 一个都没注册；
- 直到 `test/support/client-host.ts:126` 才抛 `client-host: no registered module for "…"`。

后果：`test/host-client-t-seat.test.tsx` 的 4 条全红，而**根因离报错点很远**——与 `docs/research/2026-12-15-silent-degradation-inventory.md:22` 的「能力探测即降级」同形（把「装载失败」读成「这个包没有浏览器面」）。而且 `tsconfig.json:50` 把 `test/support/client-host.ts` 排除在 typecheck 之外（`tsconfig.json:46` 的排除表），所以**编译也看不见**。仓内已有正确写法：`vitest.config.ts:40` 用 `pathToFileURL(path).href`。

**惰性项（不是平台假设，别误改）：**

- `src/control/http-client.ts:153` 的 `endsWith('/')` 与 `test/host-wiring.test.ts` 里的 `'/agent-atelier/…'` 是 **URL 路由**，不是文件路径（#113 已点名警告）。
- `registry-*` / `panel-*` / `prompt-preview-*` 里的 `'/work'` 是**快照夹具数据或不透明 scope 令牌**，不经文件系统（#114 已界定）。
- `src/catalog/roots.ts:76` 已同时认 `'~/'` 与 `'~\'`；`src/catalog/roots.ts:28` 用 `pathExists` 认 `.git`（文件或目录都行，worktree 形态也过）；`src/providers/fs/absence.ts:30` 的 `ENOENT` / `ENOTDIR` / `EISDIR` 集合跨平台。
- 全仓 `src/` 里 **0 处 `process.platform` 分支**——产品代码不按平台分叉，平台差异全部落在 `node:path` / `node:fs` 的语义里。这既是好事（没有散落的 if-win32），也是坏事（差异不可见，只能靠断言钉）。

## 6. Linux 能不能给出 Windows 信号（问题 5）

分三档，**A / B 两档今天就能产出信号**：

**A 档：能，且不需要任何 mock。** 纯字符串函数。`src/client/ui-core/workspace-scope.ts:105` 与 `src/client/ui-react/workspace-select.tsx:47` 都不 import `node:path` ⇒ 直接喂 `'F:\…'` 字面量就能断言 Windows 行为（§5 第 4 项已实测）。CRLF 同理：字符串就是字符串，§4 两条复现全部在 Linux 完成，用的是真实产品代码。

**B 档：能，但要把路径语义做成可注入。** `test/support/memory.ts:19` 从 `node:path` 取 `join` / `resolve` / `sep`，`test/support/memory.ts:68`、`test/support/memory.ts:75`、`test/support/memory.ts:80` 用它们。实测：在 Linux 上拿 `test/platform/windows.test.ts:40` 的键调**真实**的 `createMemoryFileSystem`：

| 调用 | Linux 结果 |
|---|---|
| `readTextFile('C:\proj\agents\alpha\a.md')` | `undefined` |
| `readTextFile('C:/proj/agents/alpha/a.md')` | `'x'`（被 `resolve` 拼成 cwd 下的 `…/C:/proj/…`） |
| `pathExists('C:\proj\agents')` | `false` |
| `listDirectory('C:\proj\agents')` | `undefined` |
| 对照：POSIX 键 `listDirectory('/dsh-proj/.dsh/agents')` | `[{ name: 'alpha', kind: 'directory' }]` |

所以 `test/platform/windows.test.ts:38` 那 3 条**不是「需要 Windows 操作系统」，是「需要 win32 路径语义」**——`node:path.win32` 在任何平台都提供（实测 `path.win32.resolve('C:/proj/agents/alpha/a.md')` = `C:\proj\agents\alpha\a.md`）。今天它们被 `runIf` 关在 win32 里，等于把 3 条本可在 Linux 跑的断言锁在了跑不到的平台上。

**C 档：不能。** 真盘 NTFS 位模式（`test/platform/windows.test.ts:26` / `test/platform/posix.test.ts:28`）、Windows tsc 的输出形状（H3 前提）、`resolve` 的盘符落点、原生二进制的实际装载。这些必须真机。

**仓内已有的先例（可以直接引用的 `path:line`）：**

| 手法 | 先例 |
|---|---|
| 显式门控 + 写明判据 | `test/platform/posix.test.ts:21`、`test/platform/windows.test.ts:26`、`test/platform/windows.test.ts:38`；判据在 `test/platform/posix.test.ts:4` |
| 分隔符归一 | `scripts/checklist/matrix.mjs:190`、`scripts/build-client.mjs:112` |
| 路径 → URL | `vitest.config.ts:40` |
| CRLF 感知切分 | `test/i18n-types.test.ts:46`、`test/i18n-types.test.ts:73`；产品侧 `src/catalog/registry-file.ts:541`、`src/catalog/frontmatter.ts:121` |
| 平台原生比较取代 POSIX 字面量 | `test/discovery.test.ts:615`、`test/discovery.test.ts:649`、`test/support/control-fixture.ts:62`、`test/support/memory.ts:68` |
| 双分隔符摄入 | `src/catalog/roots.ts:76` |
| CRLF 保真断言（读 + 正文块） | `test/control-core.test.ts:162`、`test/control-compose.test.ts:39` |

**仓内没有的：** 全仓 **0 处 mock `process.platform`**、**0 处 import `path.win32` / `path.posix`**。所以「Windows 跑不了」今天确实等于「零 Windows 信号」——但那是**门控与注入方式的选择**，不是能力上限。A / B 两档不需要 Windows 机器。

## 7. 对 #120 四个待裁决点的事实约束

只列事实与约束，**不裁决**。

**① 升版时 Windows 跑不跑 / 全量还是子集。**

- 「Windows 上全量 `check` 全绿」**今天不可达**：守卫三处 POSIX 假设（§3）与产品无关，会先红。
- 「Windows 上 `pnpm test` 全绿」是**可能可达**的子集：#113 五类构造残留为 0（§2），但 `test/support/client-host.ts:154` 会让 T 座位 4 条红（§5 第 1 项，机制已实测、Windows 未实测）。
- 平台专属集在 Linux 上只跑 **1/5** 条（posix 1 跑、windows 4 skip）；在 Windows 上跑 4/5（posix 那条 skip）。**任何单平台都拿不到全部 5 条的真值。**
- 若选「不跑 Windows」，A / B 两档（§6）是仍能产出信号的部分；C 档是真盲区。

**② 本仓在什么平台上开发 / 验收；Windows 是必须还是尽力。**

- 实测开发平台：Linux / WSL2（§0 表）。无 CI（`scripts/check.mjs:3`、`.githooks/pre-commit:2`），守卫只挂本地 pre-commit ⇒ **验收平台 = 提交者当时所在的平台**，没有第二道闸。
- 仓库里**没有**「Windows 必须支持 / 尽力支持」的成文声明。现有的平台边界声明只有两处：`GLOSSARY.md:127`（0600 仅 POSIX）与 `docs/agents/harness-facts.md:90`（vendor 档位的 NTFS 建议）。这是裁决要填的空白，不是能查到的事实。

**③ 升版引入的失败 vs 已存在的失败怎么区分。**

- **Linux 基线红灯 0**（§1）⇒ 在 Linux 上，升版后任何红都是新引入。这是最干净的差分起点。
- **Windows 基线不存在**：#113 的 96 是 2026-12-03 / `73d3ae6` 的旧数，五类已修、分母从 1100 变 1114（§2）⇒ **不能拿 96 当今天的「已存在」集合**。
- 已存在但**非平台专属**的产品缺陷：§4 两条 CRLF（Linux 可复现）。它们该归「已存在不阻塞」还是「必修」，是裁决点。
- 已存在的**守卫**缺陷（§3）会让 Windows 上的「新 vs 旧」差分从一开始就不可用——除非先修守卫或明确把静态段排除在 Windows 门之外。

**④ SOP 要不要加「记录当前平台红灯基线」一步。**

- 可 diff 的基线需要三件，缺一不可：**三步逐项结果**（§1）、**逐文件用例数**（§1.3 的 71 行）、**门控清单**（3 处 `runIf` + 4 条 skip）。只记「绿 / 红」不够——用例数与 skip 数变了也是信号（例如 windows 集从 4 skip 变 0 skip，意味着门被拆了）。
- 基线必须带 provenance：HEAD、平台、Node / pnpm / vitest / tsc 版本、pin、**工作树是否干净**（本次就不干净：`scripts/vendor-worktree.mjs` 有未提交改动）。
- 还要记 anchors 是**真解析**还是**未判定**（§1.1）：缺 DSH 源码树时它报 warn 不报 fail，绿可能是假的。
- 本文自身就是一次「记录基线」的样本：它的 §1 可以直接当下次升版的 diff 左值。

## 8. 统计与复现

- **红灯基线：0。** 静态 6/6 ✓、typecheck ✓、vitest **1110 passed / 0 failed / 4 skipped**（71 文件：70 passed / 1 skipped），5.34s。
- **#113 五类**：票面 96（75 + 1 + 17 + 2 + 1）→ 今日 Linux 可测的**构造残留 0**；Windows 实际红灯数**未测**，三项不可测理由见 §2。
- **平台门控**：3 处 `describe.runIf`，0 处 `skipIf` / `it.runIf` / `.skip` / `.todo`；`src/` 内 0 处 `process.platform` 分支。
- **新发现（票面没有的）3 组**：① 守卫 3 处 POSIX 假设（2 处机制本机实测）；② `test/support/client-host.ts:154` 的 POSIX 路径切割 + 静默吞错（机制本机实测，且被 typecheck 排除）；③ 产品写路径 2 条 CRLF 失败（**本机实测复现**，现有用例零覆盖）。
- **Linux 可得的 Windows 信号**：A 档（纯字符串函数，含 #114 两处与 CRLF）+ B 档（内存端口 3 条，需把 `node:path` 做成可注入）；C 档（NTFS 位模式、Windows tsc 形状、盘符落点、原生装载）必须真机。
- **复现命令**：全量 `pnpm run check`（一次即可，三步串行）。本文 §4 / §5 / §6 的实验都是 `node --input-type=module -e "…await import('<真实模块>')…"` 形状，**未落任何文件**；Windows 路径形状用 `path.win32` 构造，不需要 Windows 机器。