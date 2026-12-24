# Model chain and alias resolution

用户通过 `registry.yaml` 声明模型条目与别名池，并让 agent 的 `modelOrder` 引用别名或模型名；解析结果会按优先级报告每个候选项、被跳过的原因与最终胜者，链耗尽时也返回可读的报告而不是崩溃。

## Sub-features

- `registry.yaml` 模型条目（`provider`、`model`、`sysPrompt`、`available`、`modelGroup`、`effort`）与别名（有序目标池，纯指针，不是内联模型定义）。
- 层覆盖：工作区层 `<workspace>/.dsh/agents/registry.yaml` 优先于用户全局层 `<DSH_HOME>/agents/registry.yaml`；同名条目由工作区声明胜出。
- 可用性与停用影响：`available:false` 的条目被跳过并继续走后续候选；别名池按声明顺序逐个目标尝试。
- 耗尽态：所有候选都不可用时，`POST /agent-atelier/chain` 仍返回 HTTP 200，`exhausted` 为 `true`，报告保留每个候选的跳过原因。

## How to get to it (user POV)

- `POST /agent-atelier/chain`，body `{"agentName":"<name>","cwd":"<workspace>"}` → `{cwd, report, exhausted, healthObservation}`；`report` 是链解析报告（`candidates`、`aliasChain`、`selectedBy`、`rawFallbackUsed` 等，形状见 `src/contract/types.ts` 的 `ChainResolutionReport`）。
- 文件入口：写 `$WORKSPACE/.dsh/agents/registry.yaml`（工作区层）与 `$DSH_HOME_ISOLATED/agents/registry.yaml`（用户层），并在工作区写 agent 的 `modelOrder`。
- 读入口 `GET /agent-atelier/state?cwd=<workspace>` 的 `snapshot.models` / `snapshot.aliases` 是合并后的生效条目；`GET /agent-atelier/registry-view?space=merged&kind=model&cwd=<workspace>` 关系投影显示层关系与可用性。面板「模型关联」与提示词页消费这些读面；第一期只驱动控制路由与文件入口。

## Driving it with verify-host

Preconditions: 已完成 [README.md](README.md) 基线前置条件（工作区 `registry.yaml` 含 `probe-chat` / `probe-off` 与 `chat` / `off` / `pool` 别名，工作区 agent `probe` 使用 `modelOrder: [chat]`）。

1. 写入用户层同名覆盖与额外模型，并创建两个 agent：

```bash not-code
mkdir -p "$DSH_HOME_ISOLATED/agents" "$WORKSPACE/.dsh/agents/chain-probe" "$WORKSPACE/.dsh/agents/chain-empty"
cat > "$DSH_HOME_ISOLATED/agents/registry.yaml" <<'EOF'
models:
  probe-chat:
    provider: global
    model: global-chat
  global-only:
    provider: global
    model: global-only
EOF
cat > "$WORKSPACE/.dsh/agents/chain-probe/chain-probe.agent.md" <<'EOF'
---
name: chain-probe
description: chain resolution probe
modelOrder: [pool]
---
Chain probe body.
EOF
cat > "$WORKSPACE/.dsh/agents/chain-empty/chain-empty.agent.md" <<'EOF'
---
name: chain-empty
description: exhausted chain probe
modelOrder: [off]
---
Exhausted probe body.
EOF
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' -d '{}' "$BASE_URL/agent-atelier/invalidate" | tee "$EVIDENCE/chain-invalidate.json"
curl -sS -H "cookie: $COOKIE" "$BASE_URL/agent-atelier/state?cwd=$WORKSPACE" | tee "$EVIDENCE/chain-state.json"
```

预期：`state` HTTP 200；`snapshot.models` 中 `probe-chat` 的 `source` 为 `"project-dsh"`、`provider` 为 `"local"`、`model` 为 `"probe-chat-model"`（工作区层压过用户层同名条目）；`global-only` 存在且 `source` 为 `"user-dsh"`；`snapshot.aliases` 含 `chat` / `off` / `pool`，它们在 `source` 为 `"project-dsh"` 的别名池中。

2. 查询池解析结果：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"agentName":"chain-probe","cwd":"'"$WORKSPACE"'"}' \
  "$BASE_URL/agent-atelier/chain" | tee "$EVIDENCE/chain-pool.json"
```

预期：HTTP 200；`cwd` 等于 `$WORKSPACE`；`exhausted` 为 `false`；`healthObservation` 存在；`report.selectedBy` 为 `"alias"`（若实现报告提供该字段则核对）；`report.candidates` 按声明顺序至少含：先 `probe-off`（`skipped` 为 `"unavailable"`、`route.model` 为 `"probe-off-model"`），后 `probe-chat`（无 `skipped`、`route.provider` 为 `"local"`、`route.model` 为 `"probe-chat-model"`、`origin` 为 `"alias"`）；`report.aliasChain` 的记录指向 `pool` 的两个目标。若响应没有按预期解析到 `local` 而出现 `global`，按 Gotchas 核对是否落到了别的 `DSH_HOME` 或旧的 registry 层。

3. 查询耗尽路径：

```bash not-code
curl -sS -o "$EVIDENCE/chain-exhausted.json" -w '%{http_code}' -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"agentName":"chain-empty","cwd":"'"$WORKSPACE"'"}' \
  "$BASE_URL/agent-atelier/chain" | tee "$EVIDENCE/chain-exhausted.status"
```

预期：状态码 `200`（不是 500）；`exhausted` 为 `true`；`report.candidates` 含 `probe-off` 且 `skipped:"unavailable"`；响应体仍含 `cwd` 与 `healthObservation`；没有抛出 HTTP 错误页。

4. 可选核对层投影：`GET /agent-atelier/registry-view?space=merged&kind=model&cwd=$WORKSPACE` 返回模型行与层关系（`source` / `layer` / `available` 等），并保存到 `$EVIDENCE/chain-registry-view.json`。

5. 还原种子：删除 `chain-probe` / `chain-empty` 目录与用户层 `registry.yaml`（或恢复基线），执行一次 `invalidate` 并复查 `doctor`。

## Gotchas

- 绝不能让请求落到真实全局 `registry.yaml`：所有 `chain` / `state` / `registry-view` 请求都带 `cwd=$WORKSPACE`，并核对响应 `cwd` 与 `scope.projectRoot`；隔离环境变量只在 `verify-host up` 启动的实例里生效，不要在自己的普通 shell 里直接调 `dsh` 代替。
- `cwd` 缺失或不是绝对路径会软退化为用户全局（`cwd: null`），那时看不到工作区层，解析结果看起来「丢了一层」；先检查请求参数与响应 `cwd`。
- 别名是指针列表而不是内联模型条目：`aliases: {pool: [a, b]}` 必须指向 `models` 中声明的名字；拼错字段（如 `alias:` 代替 `aliases:`）会让整层被拒绝并出现在 `snapshot.aliasDiagnostics` / `registry-view.availability` 中，别只看空列表。
- 别名池与模型条目共享名字空间时注意区分：`models` 下的 `probe-chat` 是模型条目，`aliases` 下的 `chat` 是别名；agent `modelOrder` 写的是别名或模型名，解析报告会回显实际命中的 `modelName`。
- `exhausted` 是数据返回（HTTP 200 的标志位），不是 500 或异常崩溃；断言要看 `exhausted` 与每个候选的 `skipped` 原因，不要等待 HTTP 错误码。
- 工作区层覆盖全局层只在同名条目上生效；全局独有的 `global-only` 仍会在合并快照里可见，这不是覆盖失败。
- 直接改 `registry.yaml` 后必须 `POST /agent-atelier/invalidate`；通过 `POST /agent-atelier/registry` 做的编辑成功后会自行推进读面失效令牌，但也要重新读回确认。
