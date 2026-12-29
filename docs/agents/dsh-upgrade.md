# DSH 升版 SOP

本仓是 DSH 的 bundle：宿主连接器在 `src/dsh/host/` 做**结构镜像**（ADR-0001，不 import 宿主包），宿主 API 改名时镜像不会编译失败，而是静默退化成 `undefined`。本 SOP 把「拿到新 DSH RC 后怎么升版」固定为可重复流程，适用于跨 minor 与 RC 内两种模式。

- **真相源**：宿主版本以 gitlink 为准，即 `git ls-files --stage -- .vendor/deepseek-harness` 的 `160000 <commit>`。`.dsh-vendor-pin` 是物化标记，不是 pin 真相源。
- **验收口径**：`pnpm run check`（静态守卫 18 项 + `tsc --noEmit` + `vitest`）。
- **裁决来源**：#118（阶段划分）、#119（pin 守卫）、#120（平台口径）、#124（回退预案），实现见 #125 / #126 / #127。
- **配套文档**：`docs/agents/harness-facts.md`（宿主 API 事实）、`docs/research/2026-12-15-dsh-upgrade-lessons.md`（#115 实践）、`docs/research/2026-12-15-silent-degradation-inventory.md`（静默退化 15 项）、`docs/research/2026-12-15-platform-regression-baseline.md`（平台基线）、`docs/research/2026-12-16-host-api-surface-diff.md`（采集通道）。

## 1. 四阶段与退出条件

| 阶段 | 干什么 | 退出条件（可执行判定） |
| --- | --- | --- |
| **P1 落位** | vendor 检出到目标 tag → gitlink → `package.json` 精确 pin + `engines.dsh` 范围 → `pnpm-workspace.yaml` → `pnpm-lock.yaml` → `pnpm install` | `pnpm install` 成功 **且** 静态 `deps` 步绿 **且** `node_modules/@deepseek-ai/*` 实际版本 == 目标版本 |
| **P2 采集** | 跨 pin catalog diff + 镜像依赖对过滤，产出变更清单，每条标「静默退化 / 机械改名 / 无影响」 | 硬层：`removed services` / `removed methods` ∩ 本仓依赖对 = 空集，且清单每条都有归属、无「待定」；软层：`changed methods` ∩ 本仓依赖对逐条人看，允许写「看了，判定无影响」，不允许留空 |
| **P3 修复** | 按 P2 分类批处理，每修一项静默退化补一条负面断言；`src/dsh/host/` 里新增的 `typeof x.method` 探测点要么 fail-closed（分支里紧邻 `throw`），要么进 `SHAPE_ALLOWLIST` 并写明理由（见 §2.1——加名单等于动棘轮，是显式裁决点） | `pnpm run typecheck` 绿 **且** 受影响的定向用例绿 **且** `check` 的形状规则步骤绿 |
| **P4 收口** | 全量 `pnpm run check`、平台信号、文档、基线记录 | 全量 `pnpm run check` 绿 **且** 记录宿主 API 形状的文档已更新 **且** 基线已写入 |

**P2 可以提前**：P2 只走 git 对象，不依赖 `pnpm install` 与 P1 完成；P1 卡住时可以直接先跑 P2。默认顺序仍是 P1 → P2 → P3 → P4。

### 1.1 P1 落位的可执行步骤

先固定升级前状态并备份用户数据（#124：P1 必须备份 `agent.md` 根目录与 registry）：

```sh not-code
OLD_PIN=$(git ls-files --stage -- .vendor/deepseek-harness | awk '/^160000/ {print $2}')
printf 'old pin: %s\n' "$OLD_PIN"

BACKUP_DIR="${TMPDIR:-/tmp}/dsh-upgrade-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR/workspace-dsh" "$BACKUP_DIR/workspace-dotagents" "$BACKUP_DIR/global"
[ -d .dsh/agents ] && cp -a .dsh/agents/. "$BACKUP_DIR/workspace-dsh/"
[ -d .agents/agents ] && cp -a .agents/agents/. "$BACKUP_DIR/workspace-dotagents/"
[ -d "${DSH_HOME:-$HOME/.dsh}/agents" ] && cp -a "${DSH_HOME:-$HOME/.dsh}/agents/." "$BACKUP_DIR/global/"
printf 'backup: %s\n' "$BACKUP_DIR"
```

解析目标 tag 到 commit（需要一台拥有 DSH 对象库的源 checkout，例如该项目的 managed clone（`$DSH_HOME/.dsh-agent-atelier/vendor/deepseek-harness`）；不要对 farm 形态的 `.vendor/deepseek-harness` 跑 `git -C`，那会向上走到本仓并返回错误答案）：

```sh not-code
TARGET_TAG=dsh-v0.3.0-rc.2
DSH_REPO="${DSH_REPO:-$DSH_HOME/.dsh-agent-atelier/vendor/deepseek-harness}"
TARGET_PIN=$(git -C "$DSH_REPO" rev-parse --verify "${TARGET_TAG}^{commit}")
TARGET_VERSION=${TARGET_TAG#dsh-v}
printf 'target pin: %s\ntarget version: %s\n' "$TARGET_PIN" "$TARGET_VERSION"
```

把 gitlink 指向目标 commit 并重新物化（首选 `--switch`：解析 tag/commit、校验 DSH 树、拒绝祖先降级——降级须 `--force`、更新 gitlink、重新物化，失败回滚索引；手工等价步骤用于只读源；`git submodule status` 在农场上有假性前导 `-`，不作为判据）：

```sh not-code
node scripts/vendor-worktree.mjs --switch "$TARGET_TAG"
# 手工等价步骤：
# git update-index --cacheinfo "160000,${TARGET_PIN},.vendor/deepseek-harness"
# node scripts/vendor-worktree.mjs
git ls-files --stage -- .vendor/deepseek-harness
cat .vendor/deepseek-harness/.dsh-vendor-pin
```

修改 `package.json`：把所有宿主 `@deepseek-ai/*` 的精确 pin 改为 `TARGET_VERSION`，peer 与 dev 分层保持现状（运行时消费的宿主包进 `peerDependencies`，测试专用包只进 `devDependencies`；仅 type-only 消费的宿主包——如取 slot 声明的 `dsh-client-ui-sidebar` 及其传递类型依赖——与浏览器产物运行期 require 的宿主**平台模块**——如 `dsh-client-ui-primitives`，由宿主加载器解析、不进 `dsh.client.inject`——都只进 `devDependencies`，分层依据见 [ADR-0012](../adr/0012-browser-wing-host-type-access.md)）；`@deepseek-ai/cordis`、`@deepseek-ai/schemastery`、`@deepseek-ai/cordis-plugin-include`、`@deepseek-ai/cordis-plugin-loader` 四个独立版本谱系保持独立范围，并与 vendor 的 `vendor/<dir>/package.json` 对齐。同时在 `engines.dsh` 写 `^TARGET_VERSION`（如 `^0.3.0-rc.3`）：DSH 的兼容检查在 `engines.dsh` 存在时只按它判定，0.3.x 的后续 RC 不再被精确 pin 拒绝；精确 pin 继续服务编译、测试与安装对齐，预发布下界须带与运行版本相同的后缀（`^0.3.0` 匹配不到 `0.3.0-rc.3`）。同步修改 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 条目版本号。

安装并核对（统一用脚本控制 store，不再手传旧 `--store-dir "$PWD/.pnpm-store"`）：

```sh not-code
node scripts/pnpm-worktree.mjs run -- install --no-frozen-lockfile
TARGET_VERSION="$TARGET_VERSION" node --input-type=module -e '
import { readFileSync } from "node:fs"
const pkg = JSON.parse(readFileSync("package.json", "utf8"))
const family = new Set(["@deepseek-ai/cordis","@deepseek-ai/schemastery","@deepseek-ai/cordis-plugin-include","@deepseek-ai/cordis-plugin-loader"])
const names = [...new Set([...Object.keys(pkg.peerDependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})])]
  .filter((n) => n.startsWith("@deepseek-ai/") && !family.has(n))
const target = process.env.TARGET_VERSION
const bad = names.filter((n) => JSON.parse(readFileSync(`node_modules/${n}/package.json`, "utf8")).version !== target)
console.log(bad.length ? bad.join("\n") : "all match")
process.exit(bad.length ? 1 : 0)
'
```

P1 末尾跑一次全量 `pnpm run check`（全套只在 P1 末与 P4 末各跑一次）：

```sh not-code
pnpm run check
```

## 2. 修复顺序

修复顺序固化在 **P2 而不是 P3**：P2 采集时必须先把静默退化挑出来，`docs/research/2026-12-15-silent-degradation-inventory.md` 的 15 项是枚举输入；P3 再按以下批次处理：

1. **静默退化**：逐项核对 15 项清单，并在 P3 每修一项补一条负面断言（判据是「一条非法输入会不会被拒绝」，不是「函数返回什么」）。15 项**已全部修完并各配正对照**，清单从「待修列表」变成了「回归枚举」——RC 内升版时它是回归清单，不是待办清单。改到 `src/dsh/host/` 的探测点时，`check` 的形状规则步骤会立刻报新出现的裸探测点；修法要么 fail-closed，要么按 §2.1 走裁决。**fail-closed 的边界**：只有「这次创建仍然是我们的」时抛错才等于 fail-closed；对已存在的 Agent 抛错会连带拿掉工具与监听器（更糟的静默），改记录 + 读面呈现——见「回退记录」2026-12-17 条。
2. **机械改名**：`tsc` 直接报错的签名/改名漂移。
3. **测试 fixture**：挂载链、provider 形状、chunk 装载等测试基建适配。

顺序的理由是「哪个先被看见」：机械改名会让 `tsc` 报错，静默退化即使全绿也不会被发现。

### 2.1 形状规则守卫：常驻闸门，加名单要裁决

`check` 的形状规则步骤（`scripts/checklist/shape-rule.mjs`）扫 `src/dsh/host/` 的 `typeof x.method === 'function'` 探测点，要求每个探测点**要么紧邻 `throw`（fail-closed），要么在 `SHAPE_ALLOWLIST` 里**。它守的是「代码有没有承认自己在降级」——宿主改名时镜像不会编译失败，只会静默退化成 `undefined`，而探测点旁边有没有 `throw` 决定了这次退化是响的还是哑的。

它与宿主依赖守卫（原 pin 一致性守卫的 (d) 面；不比较 pin 版本与声明版本）是**两条不同的扫描**，不要混用：

| | 宿主依赖 (d) 面 | 形状规则 |
| --- | --- | --- |
| 查什么 | 探测到的 (服务键, 方法名) 对在 pin 的 catalog 里还在不在 | 探测点的代码形状是 fail-closed 还是静默降级 |
| 依赖 | `.vendor`（查不到就降 warn） | 零外部输入（无 `.vendor` 也能跑） |
| 覆盖 | 只覆盖归属得到服务键的探测点 | 覆盖全部探测点 |
| 棘轮 | `DEPENDENCY_ALLOWLIST` / `ALLOWLIST_CEILING = 1` | `SHAPE_ALLOWLIST` / `ALLOWLIST_CEILING = 9` |

**加一条名单条目 = 动棘轮 = 显式裁决点。** 棘轮只许降不许增（与 `ui-copy` 的基线同法）：名单每多一条，就多一个守卫看不见的角落。所以升级时碰到新报的探测点，默认动作是**改代码 fail-closed**，不是加名单；确实不能抛错时（可选能力、产品语义就是「没有」、缺口机制另有承载），才加一条并写清「为什么这里不能抛错」，同时把 `ALLOWLIST_CEILING` 一并上调——这一次上调要在升版记录里留痕，作为裁决而不是顺手改。

守卫自己还会校验三件事，加名单时都会被撞到：条目必须能对上**真实存在的探测点**（键 = `相对路径#函数名`，成员列在 `members` 里），对不上就报「名单成了注释」；每条必须有非空理由；`members` 不能空（否则整个函数被豁免）。这些不是形式主义——没有它们，名单会在删代码后静默失效。

口径细节：判定只看 `if` / 三元的分支里有没有 `throw`，**嵌在函数 / 箭头函数里的 `throw` 不算**（不在执行路径上）；`then` 与 `else` 任一侧含 `throw` 都算合规（`===` 抛 else 是正确形状）。已知漏报：`summon.ts` 的 `resolveParentCwd.ensure` 严格口径下通过，但它的 `throw` 是 `catch` 里的条件重抛——`check` 的 detail 会把它单独标出来，看到这条 note 不要当成「已加固」。

## 3. 校验节奏

| 时点 | 跑什么 |
| --- | --- |
| P1 末 | `pnpm run check`（全量一次） |
| P2 | 不跑测试（只读采集） |
| P3 | `pnpm run typecheck` + 定向 `pnpm exec vitest run <file>`（脚本测试用 `pnpm run test:script`，默认与 hook 跳过） |
| P4 末 | `pnpm run check`（全量一次） |

```sh not-code
pnpm run typecheck
pnpm exec vitest run test/platform/posix.test.ts
pnpm run test:script
```

**P3 的定向用例通过 ≠ 可以提交**。提交闸门唯一地留在 P4：全量 `pnpm run check` 绿是提交的唯一前提。

## 4. 失败回退（三类）

| 失败点 | 动作 |
| --- | --- |
| **P1**（包未发布 / 装不上） | 回退 pin，**四面对齐**一起回：gitlink、`package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml` |
| **P2 / P3**（发现改不动的大坑） | **不回退**，停在原地记录；已拿到的信息是净收益 |
| **P4**（判定不可修） | 整体退回上一个 pin，四面对齐，并在「回退记录」小节留一条记录 |

P1 回退命令（`OLD_PIN` 来自 §1.1 第一步）：

```sh not-code
git checkout -- package.json pnpm-workspace.yaml pnpm-lock.yaml
git update-index --cacheinfo "160000,${OLD_PIN},.vendor/deepseek-harness"
node scripts/vendor-worktree.mjs --rebuild
```

## 5. 模式参数（RC 内 vs 跨 minor）

一套流程 + 一个模式参数，**不写两份文档**。判据是风险面，不是版本号格式：

| 步骤 | 跨 minor（如 `0.2.x → 0.3.x`） | RC 内（如 `0.3.0-rc.1 → 0.3.0-rc.2`） |
| --- | --- | --- |
| P1 落位 | 全做 | 全做 |
| P2 采集 | **全量**跨 pin diff（§6 命令） | 只跑**已知变更点**（上一轮变更清单 + #117 的 15 项静默退化枚举） |
| P3 修复 | 按清单批处理 | 按清单批处理 |
| P4 收口 | 全量 `check` + 平台 A/B/C 三档 + 文档 + 基线 | 全量 `check` + 平台 A/B 档（C 档记「未测」）+ 基线 |

RC 内的 P2 是**回归式采集**，不是省略采集：上一轮修过的东西被改回去是主要风险。

## 6. P2 入口

采集脚本在 #125 落地：`scripts/host-surface-diff.mjs`。在**主工作区**（或带 `--repo` 指向拥有对象库的 checkout）执行：

```sh not-code
node scripts/host-surface-diff.mjs --old "$OLD_PIN" --new "$TARGET_PIN"
node scripts/host-surface-diff.mjs --old "$OLD_PIN" --new "$TARGET_PIN" --json
```

参数：`--old <rev>` / `--new <rev>` 必填，接受 pin（commit sha）或 tag 名；推荐传 pin（pin 不一定落在 tag 上）。`--repo <path>` 覆盖主工作区自动解析；`--json` 输出机器可读结果，schema 为：

```json not-code
{ "old": "<sha>", "new": "<sha>",
  "services": { "removed": [], "added": [] },
  "methods":  { "removed": [], "added": [], "changed": [] },
  "events":   { "removed": [], "added": [] } }
```

退出码严格区分「需要处理」与「脚本没能判定」：

| 退出码 | 含义 | 处理 |
| --- | --- | --- |
| 0 | 无删除、无签名变化 | 打印计数摘要 |
| 1 | 有删除或签名变化 | 按分组清单进入 P2 硬层/软层判定 |
| 2 | 脚本没能判定（rev 不可解析 / 对象不在库 / catalog discover 0 或多于 1 条 / 农场形态 / AST 解析失败） | **停下修复环境**，不得当绿；看 stderr 给出的下一步 |

P2 的硬层/软层判定按 §1 的退出条件执行：把清单逐条对照本仓 `src/dsh/host/` 的宿主依赖（服务键、方法名），硬层交集必须为空且每条有归属，软层每条人看。

本脚本**不进** `check`：`check` 守「现在没漂」，本脚本查「这次升版漂了什么」，只在 P2 手工调用。

## 7. P2 末尾的盲区声明

以下六类不在 catalog diff 的覆盖内，P4 真机走查必须逐条执行对应验证动作：

| 盲区 | P4 真机走查时的验证动作 |
| --- | --- |
| 签名不变而语义变 | 对每个 `changed methods` 命中项，读 catalog 的 `description` 字段，不只看签名 |
| 注入链变化（catalog 不记 `static inject`） | `ctx.get('<服务键>')` 返回 `undefined` 时，不得当成「宿主没有这个能力」；去该 pin 的 catalog 查这个键在不在 |
| cordis 家族 4 包（不在 harness catalog） | 读 `vendor/cordis/package.json`、`vendor/schemastery/package.json`、`vendor/include/package.json`、`vendor/loader/package.json`，或用已装包 `node_modules/@deepseek-ai/<pkg>/package.json` |
| 类成员（`TYPE_API` 里 `Agent` 只有 `readonly id` 一行） | 对用到的类成员查已装 `node_modules/@deepseek-ai/<pkg>/lib/types/*.d.ts` |
| 事件负载字段增删 | 对依赖的事件逐条比对 catalog 中 `EVENT_API` 的 listener 契约 |
| **注入未满足导致 cordis 静默挂起** | 任何静态扫描都抓不到；必须执行真机走查。现象是 `ctx.get('x')` 为 `undefined` 且 fiber 未激活；测试中直接用 testkit 的 `mountAgentLoopTestDependencies` 挂全链，不手拼挂载前缀 |

## 8. 平台口径

- **Linux 是验收平台**：升版以 Linux 全绿为准。
- **Windows 上 `pnpm test` 应当可达，但不阻塞升版**；**Windows 上全量 `check` 明确不可达**（守卫自身 POSIX 缺陷，不是产品缺陷），不作为升版判据。
- 升版时 Windows **只跑 `pnpm test` 不跑 `check`**：跨 minor 跑一次并记进基线，红了不阻塞；RC 内不跑 Windows，只在 Linux 上跑 A/B 档。
- **C 档永远标注「未测」**，不假装测过。Windows 发行版 CI 以后另开 effort，不在本 SOP 范围。

三档信号：

| 档 | 内容 | 获取方式 |
| --- | --- | --- |
| A 档 | 纯字符串函数（#114 两处分隔符、两条 CRLF） | Linux 直接运行对应用例 |
| B 档 | 内存端口 3 条（只需注入 `node:path.win32`） | 升版时若 B 档相关代码被改动，必须把对应 `runIf` 改成可注入 |
| C 档 | NTFS 位模式、Windows `tsc` 输出形状、盘符落点、原生装载 | 必须真机；Linux 上标「未测」 |

差分规则：

- **Linux**：基线红灯 0（`docs/research/2026-12-15-platform-regression-baseline.md`；#127 实施时见 P4 记录）⇒ 升版后任何红 = 新引入 = **阻塞**。
- **Windows**：无基线 ⇒ 记录「本次 N 红」并与下次比；**第一次记录即基线的建立**，第一次的红不阻塞，但要逐条归类为「平台专属 / 守卫缺陷 / 产品缺陷」。
- **已存在但非平台专属的产品缺陷**（两条 CRLF，Linux 可复现）：归「已存在不阻塞」，但必须记录在案。

平台命令（Linux 与 Windows 都只对 `pnpm test` 记录；Linux 额外跑全量 `check`）：

```sh not-code
pnpm test
pnpm exec vitest run test/platform/posix.test.ts
pnpm exec vitest run test/platform/windows.test.ts
```

## 9. 平台基线记录：三件套 + provenance 五要素

基线不是只记「绿 / 红」，必须包含以下五要素，否则下次升版没有可比性：

1. **三步逐项**：静态各步 / `tsc` / `vitest` 分别的结果与计数（`pnpm run check` 只打印 `check:` 与 `vitest:` 两行摘要；逐项取 `node scripts/check.mjs --verbose`、`pnpm run typecheck` 与 `pnpm exec vitest run --reporter=verbose` 的输出）；
2. **逐文件用例数**：可 diff 的文件 → 用例数 → 状态表（含 skip 数；来自 `vitest --reporter=verbose`）；
3. **门控清单**：3 处 `describe.runIf`（`test/platform/posix.test.ts` 1 处、`test/platform/windows.test.ts` 2 处）与 4 条 skip；
4. **provenance**：HEAD、平台、Node 版本、pnpm 版本、vitest 版本、tsc 版本、pin、工作树是否干净；
5. **anchors 真伪**：anchors 步是「真解析」还是「未判定」（缺 DSH 源码树时它报 warn 不报 fail，绿可能是假的）。

采集 provenance 的命令：

```sh not-code
git rev-parse HEAD
node -p "process.platform + ' ' + process.arch + ' ' + process.version"
pnpm -v
pnpm exec vitest --version
pnpm exec tsc --version
git ls-files --stage -- .vendor/deepseek-harness
git status --porcelain
echo "${DSH_SOURCE:-}"
```

anchors 的判定读取 `node scripts/check.mjs` 输出中的 anchors 行（`pnpm run check` 的摘要不含该行）：出现「全解析」记为真解析；出现「未判定」或「缺少 DSH 源码树」记为未判定。要让 anchors 走到真解析，先确认 DSH 源码树存在：

```sh not-code
test -d "${DSH_SOURCE:-.vendor/deepseek-harness}/packages" && echo resolvable || echo unverified
```

## 10. 已知限制

- **Windows 上全量 `check` 不可达**：`scripts/checklist/files.mjs` 的 `relative()` 在 Windows 产反斜杠，`scripts/checklist/matrix.mjs` 与 `scripts/checklist/ui-copy.mjs` 拿它与 POSIX 字面量比较；`scripts/checklist/anchors.mjs` 依赖的 `find` 也不是 Windows 的文本查找工具。**不要把它当成升版失败。**
- **`test/support/client-host.ts` 的路径切割**：用 `lastIndexOf('/')` 切目录并在 Windows 下静默吞掉装载失败（被 typecheck 排除）。
- **产品写路径两条 CRLF 缺陷**（Linux 可复现，现有用例零覆盖）：`src/control/write-kernel/registry-edit.ts` 对 CRLF 误报「model not in file」；`src/control/document/frontmatter-edit.ts` 对 CRLF 自造重复键。
- **`.githooks`** 依赖 POSIX shell 与 coreutils（`mktemp` / `grep` / `sed` / `tr`），在 Windows 的接线与 `TMPDIR` 落点未核实。

以上限制属守卫或既有缺陷，不在升版流程内修；升版时按 §8 记录并继续。

## 11. 回退预案

触发点在 SOP 之外：升版**已宣告成功后**、已运行一段时间发现致命问题。它不同于 §4 的升版过程回退。

### 11.1 致命判据（按是否需要紧急动作二分）

| 类别 | 例子 | 处置 |
| --- | --- | --- |
| **甲类：立即回退** | 数据被写坏（`agent.md` 误改/丢字段）、安全面失效（授权/围栏不生效）、静默退化导致用户看到错的结果 | 不讨论、不评估，直接回退 |
| **乙类：记录不阻塞** | 某功能不可用但有明确报错、性能退化、新 API 用不上 | 记进回退记录，下个版本修 |

判据是「用户会不会在不知情的情况下拿到错的东西」。

### 11.2 决定权与记录

回退由单人决定（无需审批），但**回退动作与触发它的现象必须同时写进「回退记录」**，格式固定为：

> 现象 → 归类（甲/乙）→ 动了哪几面 → 验证结果

### 11.3 回退六面

| 面 | 动作 |
| --- | --- |
| gitlink / `package.json` / `pnpm-workspace.yaml` / `pnpm-lock.yaml` | 四面对齐回旧 pin 与旧版本 |
| 主工作区已物化的 `.vendor` 树 | 重新物化到旧 pin |
| **各 worktree 的农场** | **逐个 worktree 重跑 `--rebuild`**（必须写成显式命令；农场断开是静默的） |
| 已构建的 `lib/` 产物 | `pnpm run build` 重建 |
| 已装到 profile 的 bundle | 经 `plugin_manager` 重新 `install_bundle`（不手写 profile 文件） |

回退命令：

```sh not-code
# 1) 四面对齐：package.json / pnpm-workspace.yaml / pnpm-lock.yaml 恢复到旧版本
git checkout <old-commit> -- package.json pnpm-workspace.yaml pnpm-lock.yaml

# 2) gitlink 与主工作区 vendor 回到旧 pin
git update-index --cacheinfo "160000,${OLD_PIN},.vendor/deepseek-harness"
node scripts/vendor-worktree.mjs --rebuild

# 3) 逐个 worktree 重建农场
git worktree list --porcelain | awk '/^worktree /{print $2}' | while read -r wt; do
  node scripts/vendor-worktree.mjs --root "$wt" --rebuild
done

# 4) 重建 lib/
pnpm run build
```

profile bundle 的重新安装只走文档约定的唯一通路：

```text not-code
plugin_manager { action: "install_bundle", target: "<workspace 绝对路径>" }
```

### 11.4 数据兼容

- **备份**：P1 阶段已备份 `agent.md` 根目录与 registry（§1.1 `BACKUP_DIR`），回退需要时用备份恢复。
- **纪律**：`frontmatter` **只增不改**——新增字段可以有，删除或改名不行。
- **不加 `schemaVersion`**：它是需要维护迁移路径的承诺，本仓无 CI 维护不动。

### 11.5 回退后的验证：四条全绿，缺一不可

1. `git ls-files --stage -- .vendor/deepseek-harness` == 旧 pin；
2. `node_modules/@deepseek-ai/*` 实际版本 == 旧版本；
3. 全量 `pnpm run check` 绿；
4. **每个 worktree 的 `.vendor/deepseek-harness/.dsh-vendor-pin` == 旧 pin**（专治农场静默断开）。

第 4 条的检查命令：

```sh not-code
git worktree list --porcelain | awk '/^worktree /{print $2}' | while read -r wt; do
  printf '%s: ' "$wt"
  cat "$wt/.vendor/deepseek-harness/.dsh-vendor-pin" 2>/dev/null || echo MISSING
done
```

### 11.6 回退记录写在哪

写进本文档固定小节「回退记录」，按时间倒序，一条一段；不单独建文档。

## 回退记录

（格式：现象 → 归类（甲/乙）→ 动了哪几面 → 验证结果。升版过程回退见 §4，升版后回退见 §11。）

### 2026-12-17 · P3「fail-closed」的边界：不是所有探测点都能用抛错收口（非升版回退，SOP 与实现不符）

- **现象**：按 §2 第 1 条「探测点要么 fail-closed（分支里紧邻 `throw`）」直接实施第 4、5 项时，把 `summon.ts` 的掩码失败一律改成抛错，实测出**更糟的静默**：抛错发生在 `agent/created` 注入回调里时，只让子 fiber FAILED，bundle 行仍 ACTIVE；回滚把 `summon_agent` 工具注册、`agent/created` 监听器与同一轮已施加的掩码一起拿掉，全程只剩一条 `logger.error`。另有一次实测：`summonRestriction` 在正常部署恒返回掩码，于是 `scoped tools` 形状漂移会让**每一次**创建（含根 Agent）reject，会话直接起不来。
- **归类**：**乙类**（记录不阻塞）。不改 SOP 结构；P3 的退出条件（`typecheck` + 定向用例 + 形状规则绿）不变。
- **修正**：fail-closed 的判据补一句——**只有当「这次创建仍然是我们的」时，抛错才等于 fail-closed**。本仓召唤出来的子 Agent（`pending` 命中）抛错；已存在的 Agent（根 Agent、原生委派、别的插件的 Agent）改为「记录进 `AGENT_SUMMON_HEALTH_SERVICE` + warn 一次」，并由读面（`prompt-preview` 的 `notes.summonMaskUnapplied`）呈现。落在 `src/dsh/host/summon.ts` 的 `installRestrictions` 两条路径说明里，形状规则名单不受影响（第 4 项仍因 reserved 分支的 `throw` 进严格口径）。
- **动了哪几面**：只动 `src/dsh/host/summon.ts`（新增 `src/dsh/host/summon-health.ts`）与 `src/dsh/host/prompt-preview.ts` 的读面，未动物化树 / pin / `lib/` / 已装 bundle。
- **验证结果**：`pnpm run typecheck` 绿；`test/summon.test.ts` 23 例、`test/host-prompt-preview.test.ts` 29 例绿（含端到端：真 `applySummon` + 真读面）；全量 `pnpm run check` 绿（静态守卫全过、vitest 1156 passed / 4 skipped）。变异验证：删掉分叉后两条断言变红，恢复即绿。
