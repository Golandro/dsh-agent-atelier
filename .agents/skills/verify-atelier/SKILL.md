---
name: verify-atelier
description: "Use when 需要验证本仓库 dsh-agent-atelier 智能体层（控制面、agent 发现与持久化、模型链与别名解析、提示词预览组装，以及后续面板 UI）的真实行为、采集行为证据，或驱动 verify-atelier feature map 中指定功能；通过 verify-host 在隔离 DSH_HOME 的真实宿主上启动、doctor 体检、经 HTTP 控制路由与文件核对取证，并保留证据。"
disable-model-invocation: false
---

# verify-atelier：用隔离宿主验证 Agent Atelier 的真实行为

本技能面向第一次接触本应用的代理：每次验证都从隔离的真实宿主开始，先 doctor，再驱动可观察入口，采集「动作 + 结果 + 副作用」证据，最后清理并保留证据。不要用猜测、内部 setter 或只读源码替代真实驱动。

## Launch

前置条件：

- Node.js ≥ 24 与 pnpm 可用；在仓库根目录执行命令。
- 构建产物 `lib/` 必须最新：`pnpm run build` 会生成 `lib/`。下面的 `up` 命令带 `--build`，只在 `lib/` 缺失或旧于 `src/` 等关键输入时执行 `pnpm run build`；不带 `--build` 时若发现过期会直接拒绝启动。
- 一次验证使用一组明确的临时路径。先设置本轮的 shell 变量（后续所有节都复用它们）：

```bash not-code
STATE="$(mktemp -d -t atelier-verify-run-XXXXXX)/instance.json"
EVIDENCE="$(dirname "$STATE")/evidence"
```

启动隔离实例：

```bash not-code
node scripts/verify-host.mjs up --state "$STATE" --evidence "$EVIDENCE" --build
```

`up` 在临时目录下新建全新 `DSH_HOME` 与 `DSH_AGENTS_HOME`，绝不触碰维护者真实宿主目录；用自带 `web` 模板创建独立 profile（默认 `atelier-verify`），执行 `dsh plugin --profile <profile> add <仓库路径> --store-dir <临时目录>` 安装当前 checkout，以空闲回环端口（默认 `127.0.0.1`，`--port 0` 或省略即自动挑选）和临时工作目录启动真实宿主，并把实例元数据（pid、pgid、端口、临时 `DSH_HOME`、工作区、启动时间、构建标识、认证 cookie 等）写到 `$STATE`。可用 `--workspace <目录>` 指定已有测试工作区，或用 `--profile`、`--host`、`--port`、`--timeout-ms`、`--interval-ms` 覆盖默认值；`--probe` 会在 `<工作区>/.dsh/agents/probe/probe.agent.md` 放一个最小 probe。完整参数表见 Helpers 或 `node scripts/verify-host.mjs up --help`。

**就绪判据是「可用」而非进程应答**：`up` 自身会等待 doctor 通过（进程存活、端口响应、控制读路由可用、隔离工作区数据可读、构建与版本一致）；命令打印 `verify-host up: ready` 才算启动成功。`up` 超时会自动调用 `cleanup` 清理已起进程并以非零退出。

启动成功后，从元数据读取后续驱动变量（不要手写猜测值）：

```bash not-code
PORT="$(node -e 'const m=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(m.port))' "$STATE")"
WORKSPACE="$(node -e 'const m=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(m.workspace)' "$STATE")"
DSH_HOME_ISOLATED="$(node -e 'const m=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(m.dshHome)' "$STATE")"
BASE_URL="http://127.0.0.1:${PORT}"
COOKIE="$(node -e 'const m=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(m.cookie)' "$STATE")"
```

- `$WORKSPACE` 是临时测试工作区；`$DSH_HOME_ISOLATED` 是临时用户层根（用户级 agent 在 `$DSH_HOME_ISOLATED/agents`，用户级 `registry.yaml` 是 `$DSH_HOME_ISOLATED/agents/registry.yaml`）。
- `$COOKIE` 是启动时用启动日志里的 token URL 向宿主换取的真实会话 cookie；所有控制路由都带 `cookie: $COOKIE` 请求头。token URL 只出现在临时实例日志中，不要写入仓库或证据。
- 若 agent 模型或工具需要特定环境变量，只在该次启动命令前用环境变量前缀传入（例如 `SOME_VAR=value node scripts/verify-host.mjs up ...`），让它只存在于本进程环境；禁止把真实凭证写进工作区文件、`registry.yaml`、实例元数据或证据。
- 清理命令（Teardown）：`node scripts/verify-host.mjs cleanup --state "$STATE" --evidence "$EVIDENCE"`。只终止元数据记录的 PID / 进程组，随后清理临时数据并保留证据。

## Doctor

每次驱动前先跑只读体检：

```bash not-code
node scripts/verify-host.mjs doctor --state "$STATE" --json
```

doctor 只读检查以下全部条件，任一失败即拒绝驱动：

1. 元数据记录的进程仍在运行，且进程启动标识（pid 复用检测）与记录一致；
2. 目标回环端口有响应；
3. 带会话 cookie 请求 `GET /agent-atelier/state?cwd=<隔离工作区>` 返回 200，响应为 `{cwd, scanId, snapshot}` 结构，且 `snapshot` 含 `agents` / `models` / `aliases` / `scope`；
4. 响应 `cwd` 与 `snapshot.scope.cwd` 都等于本次隔离工作区（用于区分「别人的宿主实例碰巧也在跑」）；
5. `lib/` 构建标识与启动记录一致，`dsh --version` 与启动记录一致。

**何时必须先跑 doctor**：首次驱动前、任何一次令人意外的行为之后、任何失败的驱动之后、以及每段新会话或新实例驱动前。doctor 不通过时禁止继续驱动：先按 Doctor 与 Launch 排查实例，必要时 `cleanup` 后重启；绝不修改驱动断言去迎合异常实例。若返回 401/403，说明认证 cookie 不被该实例接受，按 Launch 重新 `up`，不要绕过认证探测。

## Drive

所有控制路由都在 `$BASE_URL`（即 `http://127.0.0.1:<port>`）下，并且需要 `cookie` 认证头。POST 路由还必须带 `content-type: application/json` 与 `x-dsh-agent-atelier: 1` 标记头；三条 GET 读路由（`state` / `registry-view` / `prompt-lineage`）不要求标记头、content-type 或 body，但仍然要 cookie。

固定路由清单（以 `src/dsh/host/wire.ts` 为准）：

| 方法 | 路径 | 请求 | 成功响应 |
| --- | --- | --- | --- |
| GET | `/agent-atelier/state?cwd=…` | 仅 `cwd`，可重复至多一次 | `{cwd, scanId, snapshot}` + `etag` 响应头 |
| GET | `/agent-atelier/registry-view` | 必填 `space`（`merged` / `project` / `user`）、`kind`（`alias` / `model`）；可选 `cwd`、`text`、`onlyIssues`、`sort`、`direction` | `RegistryView` + `etag` |
| GET | `/agent-atelier/prompt-lineage?cwd=…` | 仅 `cwd` | `PromptLineageView` + `etag` |
| POST | `/agent-atelier/compose` | JSON `{agentName, cwd}` | `{cwd, document}` |
| POST | `/agent-atelier/chain` | JSON `{agentName, cwd}` | `{cwd, report, exhausted, healthObservation}` |
| POST | `/agent-atelier/plan` | JSON `{edits, cwd}` | `{cwd, plan}`（逐条拒绝是 `plan.rejections` 数据） |
| POST | `/agent-atelier/commit` | JSON `{edits, cwd}` | `{cwd, report}`；计划被拒则 400 `{cwd, error, rejections}` |
| POST | `/agent-atelier/registry` | JSON `{edit, cwd}` | `{cwd, report}` |
| POST | `/agent-atelier/invalidate` | 空 JSON `{}` | `{ok: true, scanId}` |
| POST | `/agent-atelier/prompt-preview` | JSON `{agentName, cwd}` | `PromptPreviewResponse`（含 `degraded` 时按档位解读） |

`edits` 元素的合法 `kind` 只有两种（字段名来自 `FRONTMATTER_FIELDS`）：

- `{"kind":"setBlockText","agentName":"<name>","blockId":"frontmatter"|"prose","text":"<raw text>"}`
- `{"kind":"setFrontmatterField","agentName":"<name>","field":"name"|"description"|"color"|"emoji"|"spawn"|"reasoningEffort"|"modelOrder"|"requiredTools"|"skills","value":"<string>"|["<string>"]|null}`（JSON `null` 等价于移除字段；数组字段传数组，标量字段传字符串）。

`registry` 路由的 `edit` 支持 `setAvailable` / `setSysPrompt` / `remapAlias` / `deleteAlias` / `deleteModel` / `addAlias` / `addModel`（形状见 `src/control/types.ts` 与 `src/dsh/host/wire.ts`）；文件层的 `registry.yaml` 直接放在临时工作区或临时 `DSH_HOME` 里也属于可驱动入口。

读取状态的完整示例（后续 feature 复用 `$BASE_URL` / `$COOKIE` / `$WORKSPACE`）：

```bash not-code
curl -sS -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$WORKSPACE" | tee "$EVIDENCE/state.json"
curl -sS -D "$EVIDENCE/state.headers" -o /dev/null -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$WORKSPACE"
```

写入类请求示例（`POST /plan`）：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"cwd":"'"$WORKSPACE"'","edits":[{"kind":"setFrontmatterField","agentName":"probe","field":"description","value":"descriptor"}]}' \
  "$BASE_URL/agent-atelier/plan" | tee "$EVIDENCE/plan.json"
```

**临时测试工作区准备与恢复**：

- 项目 discovery 根是临时工作区下的 `.dsh/agents` 与 `.agents/agents`；agent 文档唯一合法路径是 `<根>/<agent-name>/<agent-name>.agent.md`（目录名即 agent 名，kebab-case，保留名 `default` 不可用；见 ADR-0002）。不要写平铺文件。
- 用 shell 直接写文件后，必须调用 `POST /agent-atelier/invalidate` 触发下一次读取重新扫描；只调用 `GET` 会看到缓存的旧快照。HTTP `commit` / `registry` 成功会自行推进读面失效令牌与 `scanId`。
- 每轮结束时把本轮新增或修改的测试文件删除/还原，再 `invalidate`；HTTP 失败的写请求不落盘，也应检查磁盘哈希未变。绝不在 `$DSH_HOME_ISOLATED` 之外写文件。

驱动细节见 `features/README.md` 与四个 feature 文件的 `Driving it` 小节。

## Evidence

所有验证都要留下可复核证据。证据目录由 Launch 的 `--evidence` 指定（默认也是每实例独立目录，记录在元数据的 `evidenceDir` 字段），`cleanup` 会在删除临时数据前把固定证据写入该目录，并且**绝不删除该目录**；你在驱动过程中也可直接把原始响应、请求 URL、命令输出写入 `$EVIDENCE`，`cleanup` 不会清除既有文件。

`cleanup` 固定采集并保留：`doctor.json`（清理时 doctor 结果）、`state.json`（最后一次 `GET /state` 响应）、`workspace-snapshot.json`（工作区文件的路径、大小、mtime、sha256，以及 ≤64 KiB 且非二进制的文件内容）、`host.log`（宿主启动与运行日志）。`smoke` 还会写 `smoke.json`。除此之外，请把每次关键驱动响应（如 `chain.json`、`plan.json`、`commit.json`、`prompt-preview.json`）和 command 记录写到 `$EVIDENCE` 下的具名文件。

**证明标准**（每条 feature 证据都要满足）：

1. 走真实用户/公开控制路径（本技能中的 HTTP 控制路由与工作区文件入口），不走内部 setter、仅供测试的后门端点或绕过认证的直连；
2. 同时捕获「动作」和「动作后的状态」：例如 `commit` 响应 + 随后 `GET /state` 读回结果 + 磁盘文件内容，不只截最后一张图或最后一行；
3. 副作用核验：磁盘写入的 `.agent.md` / `registry.yaml` 字节变化、缓存失效后的 `scanId` / `ETag` 变化、写后读回内容，与可见响应一起核对；
4. mock 只允许用于生产已有接缝隔离的外部系统；本技能第一期的 HTTP 面原则上不 mock 被测 bundle 自身，也不 mock 宿主控制路由；
5. 若用 dry-run 或只读模式，用实际观察（文件哈希/list、git 引用、网络请求计数）核实它确实没做副作用，不轻信名字；
6. 不可达路径必须记录已尝试的完整命令与未满足前置条件，**不把「从别的入口测通了」报成「这个入口已验证」**；按 `verified-unreachable` 记录（定义见 `references/maintenance.md`）。

证据写入示例：

```bash not-code
mkdir -p "$EVIDENCE"
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"agentName":"probe","cwd":"'"$WORKSPACE"'"}' \
  "$BASE_URL/agent-atelier/chain" | tee "$EVIDENCE/chain-probe.json"
sha256sum "$WORKSPACE/.dsh/agents/probe/probe.agent.md" > "$EVIDENCE/probe.after.sha256"
```

## Cleanup

结束本轮（无论成功或失败）都执行：

```bash not-code
node scripts/verify-host.mjs cleanup --state "$STATE" --evidence "$EVIDENCE"
```

`cleanup` 的行为约定：

- 只读取 `$STATE` 元数据并只终止其中记录的 PID / 进程组；没有元数据、`--expect-pid` 不匹配、或进程启动标识变化时拒绝执行，绝不按进程名 `pkill`。
- 先采集证据，再终止进程，确认进程退出与端口释放；随后把证据文件校验为非空，最后才删除临时 `DSH_HOME` / 工作区 / 运行根目录。
- 证据复制或校验失败时**不删除原始临时数据**并返回非零；修正问题后可对同一 `$STATE` 重试 `cleanup`。
- 幂等：对已清理的实例再次执行 `cleanup` 会确认证据仍存在且非空并返回成功，不会删除证据、不会重复发送信号。
- 「清理绝不删证据」：证据最终保留在 `$EVIDENCE`（或 `up` 元数据记录的 `evidenceDir`）；清理只删除临时数据，不删除证据目录。
- 每次失败迭代后同样先执行 `cleanup` 再分析或重试，防止坏尝试遗留进程与端口；不要手工删除临时目录或忽略失败的 `cleanup`。

## Helpers

验证 harness 脚本：`scripts/verify-host.mjs`（用 Node 执行，无额外可执行位要求）：

```bash not-code
node scripts/verify-host.mjs --help
node scripts/verify-host.mjs up      --state <file> --evidence <dir> [--build] [--probe] [--workspace <dir>] [--profile <name>] [--host <addr>] [--port <n>] [--timeout-ms <n>] [--interval-ms <n>] [--bundle-root <dir>]
node scripts/verify-host.mjs doctor  --state <file> [--json]
node scripts/verify-host.mjs cleanup --state <file> [--evidence <dir>] [--expect-pid <n>] [--json]
node scripts/verify-host.mjs smoke   --state <file> [--evidence <dir>] [--build] [--profile <name>] [--host <addr>] [--port <n>] [--timeout-ms <n>] [--interval-ms <n>] [--bundle-root <dir>] [--json]
```

- `smoke` 会构造含 `probe.agent.md` 的临时工作区，串起 `up` → `doctor` → 真实 `GET /agent-atelier/state` 核对 probe 出现在返回的 `snapshot.agents` 中（来源 `project-dsh`）→ `cleanup` 保留证据 → 打印证据目录与 `PASS` / `FAIL`。只把 `smoke` 的 `PASS` 当作该最小闭环通过，不要外推到未驱动的 feature。
- 默认状态文件是 `<tmpdir>/atelier-verify-state/instance.json`；多实例并行时用不同 `--state`。
- 本技能当前没有自带辅助脚本；所有命令都是仓库已有 Node 脚本，直接以 `node scripts/verify-host.mjs …` 调用。若未来增加脚本，写清解释器与可执行位要求后再加入本节。
- 本技能驱动配方与 feature 索引：[features/README.md](features/README.md)。

## 维护本技能与 feature map

当应用代码变更后需要核对本验证技能与 feature map 是否仍然属实时，先读取 [references/maintenance.md](references/maintenance.md)，按其中的维护规程执行。
