# pin 一致性守卫的前提核验（#121）

> 日期：2026-12-15。调研对象：研究票 #121（地图 #116「DSH 升版例行化」／裁决票 #119 的 `Blocked by` 前提核验）。
> 范围：gitlink pin（`.vendor/deepseek-harness`）→ commit → vendor 树 tag → `package.json` 宿主包版本这条链路上，**实际存在的形态、可用的 git 通道、脚本入口行为、守卫挂载契约**。
> 性质：**前提核验与挂载约定，不是裁决**。五个待裁决点（见第 7 节）只给事实与可执行命令，不替人拍板。
> 方法：**`agent-lsp` MCP 可用且已初始化，但 `scripts/**` 不在 `tsconfig.json` 的 `include` 内（仅 `src`、`test`）**：对 `scripts/vendor-worktree.mjs` 等脚本，`list_symbols` 返回空、工作区 `find_symbol` 报 `No Project`，符号级验证受索引边界限制，故脚本事实改为直接读文件并跑只读探针（已对 `scripts/vendor-worktree.mjs` 调用 `get_diagnostics`：服务器未发布诊断，不等于文件干净）；未跑 `pnpm run check` / `tsc` / `vitest`（另一路研究并发，避免缓存碰撞）；未改任何源文件；环境 `git version 2.47.3`、Node v24.22.3，`DSH_SOURCE` / `DSH_HOME` 均未设置。`scripts/vendor-worktree.mjs` 的行号按本工作树**含未提交改动**的内容计（见第 9 节）。

## 0. 一句话结论

**方向可执行，但「commit → tag」必须在拥有 DSH 对象库的仓库里做，不能对着 `.vendor/deepseek-harness` 跑 `git -C`。** 本机多数形态（硬链接农场 / 独立副本）没有 `.git`，`git -C <vendor>` 会静默向上走到**外层仓库**（本仓），返回空或错误答案；`git tag --points-at` 对「对象不存在」和「对象无 tag」都返回空且 **exit 0**，是双重静默通道。可用的响亮组合是「对象存在性前置门 + `describe --tags --exact-match`」，或干脆用 `git show <pin>:package.json` 绕过 tag。

## 1. 守卫会面对的 vendor 形态（census）

本机 6 个 worktree 实测（2026-12-15）：

| worktree | `.git` | `packages/` | `package.json` nlink | `.dsh-vendor-pin` | gitlink pin | vendor 根 `package.json` 版本 |
| --- | --- | --- | --- | --- | --- | --- |
| 主工作区 `agents-manager` | 真目录（共享克隆） | 有 | 2 | `3c8592f5…` | `3c8592f5…` | `0.3.0-rc.2` |
| `0.3.x-migrate`（本树） | 无（farm） | 有 | 2 | `3c8592f5…` | `3c8592f5…` | `0.3.0-rc.2` |
| `fixer` | 无（farm） | 有 | 3 | **NONE** | `66491b05…` | `0.2.2-rc.1` |
| `research/host-observability` | 整个 `.vendor` 不存在 | — | — | — | **索引里没有 gitlink** | — |
| `research/prompt-assembly-attribution` | 无（farm） | 有 | 3 | **NONE** | `66491b05…` | `0.2.2-rc.1` |
| `research/prompt-source-enumeration` | 无（farm） | 有 | 3 | **NONE** | `66491b05…` | `0.2.2-rc.1` |

关键读法：

- **「无 marker」不等于「pin 不一致」。** 三个无 `.dsh-vendor-pin` 的 farm，其 `66491b05…` 恰好等于 tag `dsh-v0.2.2-rc.1`，树内容字节也对得上。脚本把缺 marker 视为 stale 并按保守策略重物化（`scripts/vendor-worktree.mjs:617` 注释），那是脚本的决策，不是一致性结论。
- **第五种形态真实存在：索引里根本没有 gitlink。** 早于 gitlink 引入 commit 的工作树，`pinnedRef()` 返回 `undefined`，`ref` 回落成 `'HEAD'`（`scripts/vendor-worktree.mjs:120`、`scripts/vendor-worktree.mjs:103`）。守卫必须显式处理「没有 pin 可查」这一档，不能把 `pinnedRef()` 的空值当成 `HEAD`。
- **主工作区的 `.vendor/deepseek-harness` 是唯一带真 `.git` 的形态**（共享克隆：`bare = false`、`origin = /home/gg/repo/deepseek-harness`、HEAD detached 于 pin `3c8592f5…`、`objects/info/alternates` 指向规范检出的 objects、含 49 个 tag）。
- 规范检出 `/home/gg/repo/deepseek-harness`：真 `.git` 目录，HEAD `5cbf6b8d…`（master，**领先 pin**），根 `package.json` 版本 `0.3.0-rc.2`，49 个 tag，无 shallow、无 alternates。托管克隆 `~/.dsh/.dsh-agent-atelier/vendor/deepseek-harness` **不存在**。
- pin（gitlink）在本树实测：`160000 3c8592f5417a5cb74e52832ac656260f3a3b58ee 0 .vendor/deepseek-harness`。`.gitmodules` 配 `update = none`、`ignore = untracked`、url 为 GitHub 远端。
- tag 命名：49 个全部匹配 `^dsh-v\d+\.\d+\.\d+`（如 `dsh-v0.3.0-rc.2`），**全为 lightweight tag**（`git cat-file -t refs/tags/dsh-v0.3.0-rc.2` → `commit`）。版本映射 = 去掉 `dsh-v` 前缀。

可复用的形态判定函数（全在 `scripts/vendor-worktree.mjs`，**均未 export**）：`isGitCheckout` @159、`isDshCheckout` @168、`isBareDshTree` @223、`sharesInodes` @306、`targetState` @343（返回 `missing | symlink | checkout | farm | copy | empty-directory | unrelated-directory` 七态）、`readPinMarker` @265、`mainWorktreeVendor` @318、`sourceRepoForPin` @247、`pinnedRef` @120。另有 `hasRef` @398、`isAtRev` @539 可参考。

## 2. commit → tag 解析：通道与修正前提

### 2.1 静默读空（双重）

农场 / 副本上所有 `git -C .vendor/deepseek-harness …` 都跑进了**外层仓库**（本 worktree 根）：

```sh
git -C .vendor/deepseek-harness rev-parse --show-toplevel
# → /home/gg/dsh-plugin/agents-manager/.agents/worktrees/0.3.x-migrate（本仓根）
git -C .vendor/deepseek-harness rev-parse HEAD
# → 44d82a3c…（本仓 HEAD，不是 pin）
git -C .vendor/deepseek-harness rev-parse --absolute-git-dir
# → …/.git/worktrees/0.3.x-migrate
git -C .vendor/deepseek-harness tag -l | wc -l
# → 0
```

外层仓库有 **0 个 tag**。于是：

- `git -C <farm> tag -l` → 空，**exit 0**。
- `git -C <farm> tag --points-at <pin>` → 空，**exit 0**。
- **即使仓库有对象**，`git -C <canonical> tag --points-at <未知 sha>` → 空，**也 exit 0**。即「pin 不在对象库里」与「pin 没有 tag」在 `--points-at` 下不可区分，且都不报错。

### 2.2 可用通道（响亮）

在**拥有 DSH 对象库的仓库**（规范检出或主工作区 vendor 共享克隆）上：

```sh
PIN=$(git ls-files --stage -- .vendor/deepseek-harness | awk '/^160000/ {print $2}')

# 前置门：对象是否存在（存在 exit 0；不存在 exit 1，静默但非零）
git -C "$REPO" rev-parse --verify --quiet "${PIN}^{commit}" >/dev/null

# 精确 tag：pin 在 tag 上 → 输出 tag 且 exit 0；pin 存在但无 tag → exit 128；
# 对象不存在（或 farm 向上走）→ 也 exit 128，但报错文案不同
git -C "$REPO" describe --tags --exact-match "$PIN"

# 交叉核对（可选）
git -C "$REPO" name-rev --tags --name-only "$PIN"
git -C "$REPO" for-each-ref --format='%(refname:short) %(objectname) %(*objectname)' "refs/tags/$TAG"
```

实测输出要点：

- 对象存在但 `describe --exact-match` 的失败文案是「致命错误：没有标签准确匹配 '…'」，**exit 128**。
- farm 上（对象不存在、walk up）失败文案是「致命错误：没有发现名称，无法描述任何东西。」，**exit 128**。配合前置门可做三态区分（存在有 tag / 存在无 tag / 对象不存在）。
- **不要**把非精确的 `describe --tags` 当精确 tag：有近邻 tag 时它会输出 `dsh-v0.3.0-rc.2-40-g5cbf6b8d61` 这种描述串。
- lightweight tag 的 `%(objectname)` 就是 commit，`%(*objectname)` 为空。

### 2.3 可用的「带 tag 仓库」按优先级

1. **主工作区 vendor**：`git worktree list --porcelain` 第一行 `worktree <path>` → `<path>/.vendor/deepseek-harness`，需 `existsSync(join(repo, '.git'))`。本机实测该路径是真共享克隆：`tag --points-at` 得 `dsh-v0.3.0-rc.2`，`describe --exact-match` 成功。
2. **外部 checkout 候选**（顺序见 `scripts/vendor-worktree.mjs:193`，取第一个 `isDshCheckout` 的，见 `scripts/vendor-worktree.mjs:199`）：`--source` → `$DSH_SOURCE` → 托管克隆 `$DSH_HOME/.<PROJECT>/vendor/deepseek-harness` → 历史默认 `~/repo/deepseek-harness`。
3. 若主工作区 vendor 本身也是 farm（可能），只能靠第 2 档外部 checkout 兜底。

### 2.4 完全不需要 tag 的路线

```sh
git -C "$REPO" show "${PIN}:package.json"
```

规范检出实测输出根包 `@deepseek-ai/dsh-root 0.3.0-rc.2`——**pin 不在任何 tag 上也成立**。farm 上该命令 exit **128**，文案「致命错误：路径 'package.json' 在磁盘上，但是不在 '<pin>' 中」。这条路线把「版本」从「tag 映射」里解耦出来，但只回答根包版本，不回答「pin 是否正好落在某个 tag 上」。

### 2.5 不要用的通道

- **`git -C .vendor/deepseek-harness …` 任何命令**（farm / copy）：会向上走到本仓，要么空要么答非所问。尤其危险的是 `docs/research/2026-12-15-dsh-upgrade-lessons.md:22` 推荐的 `git -C .vendor/deepseek-harness checkout --detach <tag>`——本机因本仓没有该 tag 实测 `rev-parse --verify dsh-v0.3.0-rc.2` exit 1（因此会报错而非静默切错），但仍是走错仓库的写法，必须标示。
- **`git submodule status`**：主工作区（真克隆）输出带空格前缀、括注是 `(dsh-v0.2.1-alpha.2-10287-g3c8592f541)`——**不是**精确 tag；farm 输出**恒有前导 `-`**（即使已物化且停在该 pin 上）；无 gitlink 的 worktree 输出**空、exit 0**。`README.md:187` 的「should print the new commit, no leading `-` or `+`」对 farm / copy 不成立。`git -C <repo> describe --tags <pin>` 在克隆里明明能得 `dsh-v0.3.0-rc.2`，说明括注来源不可靠（机制未追，记为「不要用」事实）。
- **`git check-ignore -v .vendor/deepseek-harness/.dsh-vendor-pin`**：`致命错误：路径规格 … 在子模组 '.vendor/deepseek-harness' 中`，**exit 128**。
- **`docs/agents/harness-facts.md:82` 的「摘掉 `.git` 后 `git -C` 在该 vendor 里失效」**：不准确，它并不失效，而是向上走到外层仓并成功返回错误答案（`scripts/vendor-worktree.mjs:280` 的注释才是对的）。

## 3. 版本面 census

- atelier `package.json`：`peerDependencies` @67（17 个 `@deepseek-ai/*`）、`devDependencies` @86（54 个 `@deepseek-ai/*` + 14 个非宿主）、`dependencies` @156（无 `@deepseek-ai/*`）。peer 集合 ⊆ dev 集合。
- 54 个去重宿主键里：**50 个精确 `0.3.0-rc.2`**；**4 个不是**：`@deepseek-ai/cordis ~4.2.0`、`@deepseek-ai/schemastery ~3.20.0`、`@deepseek-ai/cordis-plugin-include ~1.2.0`、`@deepseek-ai/cordis-plugin-loader ~1.2.0`。这 4 个是独立版本的 vendored 库（RC 期精确 pin 规则见 `docs/research/2026-12-15-dsh-upgrade-lessons.md:113`）。
- vendor 树版本分布（pin 处）：
  - `packages/*/*/package.json` 共 **443** 个，**全部** `0.3.0-rc.2`。
  - `apps/*` 共 6 个，全部 `0.3.0-rc.2`。
  - 根 `@deepseek-ai/dsh-root` = `0.3.0-rc.2`。
  - **`vendor/*`（不在 `packages/` 下）** 18 个独立版本 cordis 家族：cordis 4.2.0、schemastery 3.20.0、cordis-plugin-include 1.2.0、cordis-plugin-loader 1.2.0、cosmokit 1.10.0、element 0.3.1、fetch-file 1.0.4、group 1.2.0、hmr 1.2.0、http 1.6.1、im/adapter-lark 4.0.1、im/adapter-qq 4.0.1、im/adapter-telegram 4.0.1、im/core 5.0.1、im/element 4.0.1、im/markdown 4.0.1、logger-console 1.2.0、timer 1.3.0。
  - 这 4 个非 lockstep 依赖在 vendor 树里**可查**（`vendor/cordis/package.json` 等），但与 `packages/` 不同目录；`anchors.mjs` 的 DSH 回退只 `find <dshSource>/packages`（`scripts/checklist/anchors.mjs:39`），所以指向 `vendor/cordis/...` 的锚点**不会**经该回退解析。
- **第三 / 第四个 pin 面**（裁决比对粒度时必须知道）：
  - `pnpm-workspace.yaml:13` 的 `minimumReleaseAgeExclude`：**98 条**，全 `@deepseek-ai/*@0.3.0-rc.2`；其中 **48 个包未在 `package.json` 声明**，而 4 个 cordis 家族包不在这个清单里。
  - `pnpm-lock.yaml`：`0.3.0-rc.2` 出现 **1884 次**；`0.2.2-rc.1` 0 次。
  - `pnpm-workspace.yaml:11` 的 `overrides`（`vitest: ^5.0.5`）不是版本 pin 面。
- 已装 `node_modules` 实测：cordis 4.2.0、schemastery 3.20.0、dsh-agent 0.3.0-rc.2、dsh-tools 0.3.0-rc.2、dsh-client-test-runtime 0.3.0-rc.2、cordis-plugin-loader 1.2.0。

## 4. 物化脚本入口行为（`scripts/vendor-worktree.mjs`）

只读探针已实测 / 已读：

- 入口 `main()` @598：`state = targetState()` @599，首行输出 `target <TARGET> is <state>`。
- 失败分支与文案（可原样引用）：
  - `unrelated-directory` → `vendor-worktree: <TARGET> exists and is not a git checkout. Refusing to touch it; move it aside first.`（`scripts/vendor-worktree.mjs:603` 附近），exit 1。
  - 无源 → `no existing DSH checkout found. Pass --source <path> with a checkout you already have, or --clone to create one outside the workspace.`（`scripts/vendor-worktree.mjs:669` 附近），exit 1。
  - 其余 `fail`：`cannot hardlink … Use --copy instead.`（`scripts/vendor-worktree.mjs:452`）；`cp could not copy …`（`scripts/vendor-worktree.mjs:507`）；`git could not create a worktree …`（`scripts/vendor-worktree.mjs:527`）；`git could not create a shared clone …`（`scripts/vendor-worktree.mjs:573`）；`shared clone … could not check out …`（`scripts/vendor-worktree.mjs:578`）。
- 非致命降级：`resolveRef` @415 在源没有该 ref 时打印 `source <src> has no <ref>; falling back to its HEAD <short> (the pinned commit is not in this checkout — fetch it there to reproduce the pin)` 并回落 HEAD。**「pin 在源里不可解析」被降级成警告**，这是守卫不能直接照搬的语义。
- 已有 farm / copy 不在 pin 或**无 marker** → `existing farm carries no pin marker; re-materializing at <ref>` / `existing farm is at <x>, not <ref>; re-materializing`（`scripts/vendor-worktree.mjs:625` 附近）。
- 主工作区 vendor 不在 pin → `in-workspace checkout is at <x>, not <ref>; a hardlink farm would reproduce the wrong tree, so using a shared clone instead`（`scripts/vendor-worktree.mjs:699` 附近）。
- `--dry-run` 实测：
  - 本树：`is farm` → `reusing existing checkout /home/gg/repo/deepseek-harness` → `[dry-run] would link …/node_modules -> …` → `done (no-op: farm already materialized at <pin>)`，exit 0，无写盘，`git status` 前后一致。
  - `--dry-run --root <无 vendor 的 worktree>`：`is missing` → `reusing existing checkout …` → `would hardlink <主工作区 vendor> -> <target>, omitting its .git entry` → `would link node_modules` → `done`，exit 0，无目录创建。
  - `--dry-run --root <无 marker 的 farm>`：`is farm` → `existing farm carries no pin marker; re-materializing at 66491b05…` → `in-workspace checkout is at 3c8592f5…, not 66491b05…; … using a shared clone instead` → `would git clone --shared … and check out 66491b05…` → `would link node_modules` → `done`，exit 0。**跨 worktree pin 不同会逼出 232MB 共享克隆**——这是重物化的真实代价。
- **小坑**：`linkNodeModules` 因 `targetIsReal = !dryRun`，即便 `node_modules` 已存在，`dry-run` 也会打印 `[dry-run] would link …`（`scripts/vendor-worktree.mjs:635` 附近）。守卫若解析 dry-run 输出，别把这行读成「node_modules 缺失」。
- 脚本不提供「只看 pin 一致性」的只读子命令；`--dry-run` 输出是人读文本、无机器可读 JSON。
- 脚本已暴露但**均未 export** 的判定：`pinnedRef()`、`targetState()` 七态、`readPinMarker()`、`hasRef`、`isAtRev`、`mainWorktreeVendor()`、`sourceRepoForPin()`、`sharesInodes()`。单文件底部 `main()` 直接执行（`scripts/vendor-worktree.mjs:719`），复用要么复制逻辑、要么抽模块——实施票要定。

## 5. 守卫挂载契约（`scripts/check.mjs` 与 `scripts/checklist/`）

- **步骤表组装**：`const steps = [{ label: 'self-test', run: runSelfTest }, ...selectSteps(ARGS)]`（`scripts/check.mjs:64`）。
- **调用契约**：`step.run({ root: ROOT, dshSource: DSH_SOURCE, verbose })`（`scripts/check.mjs:75`）。
- **结果字段**：`{ kind, status: 'ok'|'warn'|'fail', detail, problems: [{kind,text}], preNotes?, notes?, errors? }`（消费点 `scripts/check.mjs:76`、`scripts/check.mjs:77`、`scripts/check.mjs:78`、`scripts/check.mjs:79`、`scripts/check.mjs:80`）。
- **退出码只认 `problems`**：`problems.length === 0` → 0（`scripts/check.mjs:92`）；否则 1（`scripts/check.mjs:100`）。`status === 'warn'` 本身不影响退出码（`reportStep` 只渲染黄色 `!`，`scripts/checklist/ui.mjs:22`）；`errors` 也只是逐行渲染。**所以「警告」若不想阻塞，就不能 push 进 `problems`，也不能指望 `status: 'warn'` 拦人。**
- **跳过的可选项提示**：`skippedNotes` 走 stdout、**不进 problems**（`scripts/check.mjs:89` 附近）；自述见 `scripts/check.mjs:87` 注释「不能影响退出码」。默认 6 项（self-test + 5 项，`scripts/check.mjs:16` 注释）；`--hook` 走同一表。
- **步骤表与开关**（`scripts/checklist/steps.mjs`）：
  - `STEPS` @23：`scratch`（`optional: true`）、`bundle`、`deps`、`import 矩阵`、`ui-copy`、`anchors`。项形状 = `{ label, run, optional? }`。
  - `OPT_IN = { scratch: '--scratch' }` @33；`selectSteps(args, steps)` @36 过滤 `!step.optional || args.has(OPT_IN[step.label])`。
  - `SCRATCH_SKIP_NOTE` @41；`skippedNotes(args)` @44 **硬编码只针对 scratch**（`args.has(OPT_IN.scratch) ? [] : [SCRATCH_SKIP_NOTE]`）。
  - **硬约束**：`scripts/checklist/self-test.mjs:62` 断言 `skippedNotes(new Set()).length === 1`。新增第二个 optional 步骤并在 `skippedNotes` 加文案会**直接打破这条既有自测**——要么并进现有文案、要么放宽/改写该断言（实施票的事）。
  - `docs/agents/harness-facts.md:80` 记「check 6/6 通过」——加默认步骤会让该数字漂移，属文档同步项。
- **`deps` 与 pin 比对无重叠**：`scripts/checklist/deps.mjs:7` 的 `missingDevDeps` 只按 `Object.keys(pkg.devDependencies)` 判 `node_modules/<dep>` 是否存在，**不查版本、不查 peerDependencies**；`runDeps` @11 返回 `{kind:'deps', status, detail, problems}`。
- **self-test**（`scripts/checklist/self-test.mjs`）：`selfTest()` @20、`check(name, condition)` @23 收集 `failures`；每条判定都要合成坏输入断言能报错（守卫的牙）；`runSelfTest()` @518 返回同形状结果，失败文案「守卫本身不可信」@525。新守卫要 import 进 self-test 并加坏输入用例（现有范式：scratch @50、anchors @64、ui-copy @183 附近）。
- **report HINTS**（`scripts/checklist/report.mjs`）：`HINTS` @9 按 `problem.kind` 给修复建议（每加一个新 kind 应补一条）；`gitContext` @20；`reportHookFailure` @50，`HINTS[kind] ?? kind` @64（缺 HINT 会原样打印 kind 名）。
- **其它**：`reportStep` @`scripts/checklist/ui.mjs:21` 每步渲染 `▸ i/total label ✓ detail · Nms`（warn → `!`）；`scripts/checklist/bundle.mjs:12` `hostRuntimeDeps`（仅供 self-test 引用）；`scripts/checklist/anchors.mjs:122` `runAnchors`；`scripts/checklist/paths.mjs:11` `ROOT`、`scripts/checklist/paths.mjs:12` `DSH_SOURCE = process.env.DSH_SOURCE ?? join(homedir(),'repo/deepseek-harness')`。

## 6. 文档锚点口径（写 docs 时必须遵守）

- `ANCHOR_RE` @`scripts/checklist/anchors.mjs:12`：只认**反引号包裹**的 `path:line`（可带 `-end`），扩展名白名单（ts/tsx/js/mjs/json/yml/yaml/md/html；无 `.gitmodules`、无 `.txt`、无 `.cjs`），范围取 `Math.max(start, end)` 作行号上界 @25。
- 裸路径 `BARE_PATH_RE` @18 只认 `src/` 前缀，先 `stripFencedBlocks` @59（**只有它剥围栏**；`ANCHOR_RE` 对 fenced 块**不**剥离——围栏里的 `` `path:line` `` 照样被当断言）。
- 扫描面 `collectAnchors` @111：`.scratch/**/*.md` + `docs/**/*.md` + `AGENTS.md` + `README.md`；`analyzeBarePaths` @93 同面（不含 `AGENTS.md`）。
- 解析顺序 `resolveAnchor` @35：① `join(root, path)` 直接存在 → ok；② 否则若存在 `<dshSource>/packages`，在 `<dshSource>/packages` 后缀唯一匹配，多命中 → `ambiguous`；③ 否则 `$DSH_HOME/<path>`；④ `missing`。行号 > 总行数 → `out-of-range`。
- `runAnchors` @122：`dshMissing = !existsSync(dshSource)`（@125）时，`missing` 只记 `anchorUnverified` 并把 status 降为 `warn`（@133、@153）；其余失败进 problems → fail。注意 `dshMissing` 看的是 `DSH_SOURCE`（默认 `~/repo/deepseek-harness`），**不看** `.vendor`。
- 本 doc 自查：写完后用 `parseAnchors` / `resolveAnchor` / `parseBarePaths` 跑一遍（不跑 `pnpm run check`）。**不新增任何指向 `.vendor/...` 的带行号锚点**（`docs/adr/0009-prompt-preview-data-source.md:7` 目前仍是全仓唯一一处）。

## 7. 五个待裁决点的事实约束（逐点，不裁决）

### 7.1 裁决点 1：vendor 缺失时守卫跳过 / 报错 / 降级

**事实**：

- 缺失是常态而非异常：一个 worktree 整个 `.vendor` 不存在（`research/host-observability`），`README.md:164` 明说新克隆拿到的是空目录，`docs/agents/harness-facts.md:80` 实测「第 2 档真的可用」。
- 现有各步对缺失的处理不统一：`deps` 把缺装的 devDependency 记进 `problems`（fail）；`anchors` 把缺 `DSH_SOURCE` 的缺失降成 `warn` 且只提示「未判定」（`scripts/checklist/anchors.mjs:133`）。
- `check` 已有「不跑就明说」的机制：`skippedNotes` 走 stdout、不影响退出码（`scripts/check.mjs:89`）。
- 「跳过」与「无 pin 可查」（第五形态，索引无 gitlink，`pinnedRef()` 返回 `undefined`）是两个不同情形：前者是树不在，后者是 pin 不在。
- `.vendor` 完全缺失且 `DSH_SOURCE` 也不存在时，对象库不可得，tag 路线无从谈起。

**可执行命令**：

```sh
test -e .vendor/deepseek-harness && echo present || echo missing
test -e .vendor/deepseek-harness/.git && echo git-checkout || echo no-git
git ls-files --stage -- .vendor/deepseek-harness
```

**不裁决**：跳过 / 报错 / 降级三选一由 #119 定。

### 7.2 裁决点 2：tag 解析失败算通过还是失败

**事实**：

- 失败形态至少三种，且必须可区分：① pin 不在对象库里（前置门 exit 1）；② pin 在库里但没有精确 tag（`describe --exact-match` exit 128，文案「没有标签准确匹配」）；③ 命令跑在错误仓库上（farm walk-up 也会 exit 128，文案「没有发现名称」）。
- `tag --points-at` 对 ①② 都是空 + exit 0，**不能作为判定通道**。
- `scripts/vendor-worktree.mjs:415` 的既有先例是把「源里没有 pin 的 ref」降级为警告并回落 HEAD（非致命）。
- 版本比对可绕过 tag：`git show <pin>:package.json` 在 pin 处成立（只要对象库有该对象），不需要 tag 存在。但 tag 是否存在本身可能被视为「pin 是否对着发布点」的断言。
- 仓库本地状态影响通道：规范检出 HEAD 领先 pin；主工作区 vendor HEAD detached 于 pin。

**可执行命令**：

```sh
REPO=/home/gg/repo/deepseek-harness
PIN=$(git ls-files --stage -- .vendor/deepseek-harness | awk '/^160000/ {print $2}')
git -C "$REPO" rev-parse --verify --quiet "${PIN}^{commit}"; echo "gate=$?"
git -C "$REPO" describe --tags --exact-match "$PIN"; echo "describe=$?"
git -C "$REPO" show "${PIN}:package.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))'
```

**不裁决**：解析失败是通过、警告还是硬失败由 #119 定。

### 7.3 裁决点 3：比对粒度

**事实**（四个可选粒度各自的实际数据面）：

- **宿主包版本 == vendor tag 映射的版本**：tag 名去掉 `dsh-v` 即版本（49 个 tag 全匹配 `dsh-v\d+\.\d+\.\d+`）。atelier `package.json` 54 个去重宿主键里 **50 个是 `0.3.0-rc.2`，4 个是 `~` 区间且版本不同**（cordis / schemastery / cordis-plugin-include / cordis-plugin-loader）。peer 17 个全在 dev 里。
- **所有宿主包彼此一致**：vendor `packages/*/*` 443 个 + `apps/*` 6 个 + 根全部 lockstep 于 `0.3.0-rc.2`；但 `vendor/*` 下 18 个 cordis 家族包是独立版本，不能纳入同一断言。
- **cordis**：独立版本谱系（`@deepseek-ai/cordis ~4.2.0` 对 vendor 4.2.0，已装 4.2.0），3 个插件/库同理；`vendor/cordis/package.json` 可查，但不在 `packages/` 下，anchors 回退不覆盖。它们也不在 `pnpm-workspace.yaml:13` 的 98 条 `minimumReleaseAgeExclude` 里。
- **第三 / 第四 pin 面**：`pnpm-workspace.yaml:13` 98 条（48 个未在 `package.json` 声明）与 `pnpm-lock.yaml` 1884 处 `0.3.0-rc.2`。只比对 `package.json` 会漏掉这两个面；只比对 root version 又会漏掉 4 个独立版本包。
- 比对对象也可以是 vendor 树版本：根 `package.json`、`packages/*/*`（443 个）、`apps/*`（6 个）、`vendor/*`（18 个）。

**可执行命令**：

```sh
node -e 'const p=require("./package.json");const all={...p.peerDependencies,...p.devDependencies};const host=Object.fromEntries(Object.entries(all).filter(([k])=>k.startsWith("@deepseek-ai/")));console.log(Object.keys(host).length, [...new Set(Object.values(host))].sort())'
git -C .vendor/deepseek-harness show "$(git ls-files --stage -- .vendor/deepseek-harness | awk '/^160000/{print $2}'):package.json" | grep '"version"'
grep -c 'minimumReleaseAgeExclude' pnpm-workspace.yaml
```

**不裁决**：比对哪一个面（host 包 == tag？彼此一致？cordis 是否单独？是否含 lockfile / minimumReleaseAgeExclude）由 #119 定。

### 7.4 裁决点 4：失败形态（硬失败 vs 警告）

**事实**：

- 当前编排层只有 `problems` 决定退出码（`scripts/check.mjs:92`、`scripts/check.mjs:100`）；`status: 'warn'` 仅渲染黄色 `!`（`scripts/checklist/ui.mjs:22`），不阻塞。
- 想要「警告但不阻塞」：不 push 进 `problems`；想要「硬失败」：push 进 `problems`。
- `--hook` 与全量 `pnpm run check` 共用同一表，所以「只在 hook 硬失败、全量仅警告」这种分叉当前不存在，除非加参数或改编排。
- `HINTS` 按 `problem.kind` 渲染修复建议（`scripts/checklist/report.mjs:9`、`scripts/checklist/report.mjs:64`），新 kind 缺 HINT 会打印 kind 名。
- 既有先例：`anchors` 在缺 DSH 源码时是 `warn`（未判定），其余 `missing` 是 fail；`resolveRef` 把「pin 不可解析」降级为警告。

**可执行命令**：

```sh
node scripts/check.mjs --verbose   # 观察现有步骤 status/detail/problems 形状；本研究未运行
```

**不裁决**：硬失败 / 警告由 #119 定（注意 warn 不会阻断 `pnpm run check` 与 pre-commit）。

### 7.5 裁决点 5：并入 `deps.mjs` 还是独立一项

**事实**：

- `deps` 的职责是「devDependency 是否已装」，只检查目录存在（`scripts/checklist/deps.mjs:7`），不查版本、不查 peer、不碰 git；与 pin 版本比对**语义不重叠**。
- 并入 `deps` 的收益：不加默认步骤，`scripts/check.mjs:16` 的「6 项」与 `docs/agents/harness-facts.md:80` 的「6/6」不漂移，也不触发 `skippedNotes` 自测约束。
- 独立一项的代价 / 好处：新默认步骤会改「6 项」计数；若设为 `optional` 需新增 `OPT_IN` 项并处理 `scripts/checklist/self-test.mjs:62` 对 `skippedNotes().length === 1` 的硬断言；独立 step 有独立 label / detail / kind，便于单独 HINT 与诊断。
- 无论并入还是独立，新判定都要进 `scripts/checklist/self-test.mjs` 并配坏输入断言；新 problem kind 要在 `scripts/checklist/report.mjs:9` 补 HINT。
- 判定逻辑若要复用 `scripts/vendor-worktree.mjs` 的 `pinnedRef` / `targetState` / `readPinMarker` 等，当前均未 export，需复制、抽模块或在脚本上开只读出口。

**可执行命令**：

```sh
grep -n "STEPS\|OPT_IN\|skippedNotes" scripts/checklist/steps.mjs
grep -n "export" scripts/checklist/deps.mjs scripts/vendor-worktree.mjs
```

**不裁决**：并入 `deps` 还是独立步骤由 #119 定。

## 8. #119 已知事实逐条核验

| 票面陈述 | 结论 | 证据与补充 |
| --- | --- | --- |
| 「gitlink 是 `160000 <commit> .vendor/deepseek-harness`，`git ls-files --stage` 可读」 | **真** | 本树实测 `160000 3c8592f5417a5cb74e52832ac656260f3a3b58ee 0 .vendor/deepseek-harness`；`scripts/vendor-worktree.mjs:120` 正是这样读取的。 |
| 「`.dsh-vendor-pin` 不被跟踪，不能作为真相源」 | **真，但需补半句** | 外层仓与 DSH 仓内 `git ls-files --error-unmatch` 均 exit 1。**但**它是 farm / copy 上**唯一**能回答「物化出来的是哪个 commit」的证据（`scripts/vendor-worktree.mjs:621` 正是靠它）；且本机 3 个 farm 没有 marker 却与 pin 字节一致。 |
| 「vendor 树里有全部 tag」 | **已在票面划掉；本文补全实测** | farm 上 `git -C .vendor/deepseek-harness tag -l` 与 `tag --points-at <pin>` 都**空且 exit 0**；tag 只在拥有对象库的 checkout（规范检出 / 主工作区共享克隆）里可解析。49 个 tag 全为 lightweight。 |
| 「守卫挂在 `scripts/check.mjs` 步骤表，每项要配 self-test」 | **真** | 见第 5 节：步骤表 `scripts/checklist/steps.mjs:23`、调用 `scripts/check.mjs:75`、退出码 `scripts/check.mjs:92`、自测 `scripts/checklist/self-test.mjs:20` 与 `scripts/checklist/self-test.mjs:518`。 |

## 9. 文档漂移清单（只记录，不改）

- `docs/agents/harness-facts.md:55` 写的 gitlink 是 `160000 bb6cdc3826…`（`dsh-v0.3.0-rc.1`），**已过期**；现为 `3c8592f5…`（`dsh-v0.3.0-rc.2`）。
- `docs/agents/harness-facts.md:82` 说 farm 摘掉 `.git` 后「`git -C` 在该 vendor 里失效」——不准确：它向上走到外层仓库并成功返回错误答案（`scripts/vendor-worktree.mjs:280` 的注释才是对的）。
- `README.md:187` 的「`git submodule status` 不带前导 `-`/`+`」对 farm / copy 不成立（本机实测恒有前导 `-`）。
- `docs/research/2026-12-15-dsh-upgrade-lessons.md:20` 与 `:22` 的 `git -C .vendor/deepseek-harness tag -l` / `checkout --detach` 在 farm 上走错仓库。
- `scripts/vendor-worktree.mjs` 存在**未提交改动**（18+/13-）：`linkFarm` 改为遍历时跳过 `.git`（不再 `rmSync`），`copyCheckout` 改 `rmSync(..., {recursive:true})`，`mkdirSync(TARGET)` 而非 `dirname(TARGET)`，dry-run 文案改「omitting its .git entry」。本文对脚本的行号引用均按该工作树当前内容计。
- `docs/agents/harness-facts.md:88` 升 pin 流程里的核验步骤（`git submodule status`）同样带有上述 farm 假 `-` 问题，留待文档同步时一并修。

## 10. 探针复现清单（只读）

以下命令均在 worktree 根执行，不写盘：

```sh
# 形态
git ls-files --stage -- .vendor/deepseek-harness
ls -la .vendor/deepseek-harness/.git 2>&1 | head -1
cat .vendor/deepseek-harness/.dsh-vendor-pin 2>&1
stat -c '%h' .vendor/deepseek-harness/package.json

# 错误通道（farm 会向上走）
git -C .vendor/deepseek-harness rev-parse --show-toplevel
git -C .vendor/deepseek-harness tag -l | wc -l
git -C .vendor/deepseek-harness tag --points-at <pin>; echo "exit=$?"

# 响亮通道（在对象库仓库上）
PIN=$(git ls-files --stage -- .vendor/deepseek-harness | awk '/^160000/ {print $2}')
git -C /home/gg/repo/deepseek-harness rev-parse --verify --quiet "${PIN}^{commit}"; echo "gate=$?"
git -C /home/gg/repo/deepseek-harness describe --tags --exact-match "$PIN"; echo "describe=$?"
git -C /home/gg/repo/deepseek-harness show "${PIN}:package.json" | head -5

# 主工作区 vendor（共享克隆）
MAIN=$(git worktree list --porcelain | awk 'NR==1{sub(/^worktree /,"");print}')
git -C "$MAIN/.vendor/deepseek-harness" tag --points-at "$PIN"

# tag 属性
git -C /home/gg/repo/deepseek-harness tag -l | grep -cE '^dsh-v[0-9]+\.[0-9]+\.[0-9]+'
git -C /home/gg/repo/deepseek-harness cat-file -t refs/tags/dsh-v0.3.0-rc.2

# submodule status 三种形态
git -C "$MAIN" submodule status
git -C /home/gg/dsh-plugin/agents-manager/.agents/worktrees/0.3.x-migrate submodule status

# dry-run（只读）
node scripts/vendor-worktree.mjs --dry-run
```

## 11. 统计

- 实测 worktree 形态：**6 个**（真共享克隆 1、硬链接农场 4、无 `.vendor` 1）；其中 **3 个农场无 `.dsh-vendor-pin`**、1 个 worktree 的索引**没有 gitlink**。
- 49 个 DSH tag，全部 lightweight，命名全部 `dsh-v\d+\.\d+\.\d+`。
- 宿主包键：去重 **54 个**；精确 `0.3.0-rc.2` **50 个**；独立版本区间 **4 个**（cordis / schemastery / cordis-plugin-include / cordis-plugin-loader）。
- vendor 树版本面：`packages/*/*` **443 个** + `apps/*` **6 个** + 根 **1 个** 全部 `0.3.0-rc.2`；`vendor/*` **18 个**独立版本包。
- 其它 pin 面：`pnpm-workspace.yaml:13` **98 条**（48 个未在 `package.json` 声明）；`pnpm-lock.yaml` **1884 处** `0.3.0-rc.2`。
- 文档漂移：**5 条**（含 1 条脚本未提交改动备注）。
