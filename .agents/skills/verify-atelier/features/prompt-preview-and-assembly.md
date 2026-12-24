# Prompt preview and assembly

用户打开某个 agent 的系统提示词预览页时，控制面先按需读取该 agent 的会话参数与模型链，再尝试运行宿主 `systemPrompt.assemble` 并返回可追溯的组装结果；若宿主面的前提不满足（例如还没有活跃会话），响应会明确降级并列出缺口，而不是伪装成完整组装。

## Sub-features

- `compose` 读文档：按 `agentName` 返回可编辑文档块（`frontmatter` / `prose` 原始文本、framing、path、baseText），与编辑页共用同一读面。
- `prompt-preview` 组装产物：成功档返回 `assembly`（`sections` / `contexts` / `variables` / `tools`）、`segments` 分段视图、`ledger` 注册账本、`plan` 本仓装配规划、`sideEffects` 与 `notes`。
- 降级与诊断可见：`degraded` 存在时携带 `tier`（`chain-exhausted` / `static` / `empty` / `plan-failed`，以 `PROMPT_PREVIEW_TIERS` 为准）、`reason`、`missing` 与可能的 `report` / `staticConfig`；`notes` 解释新鲜度、账本与掩码情况。
- 来源可追溯：`plan.sections` 的 persona 行、`ledger` 条目（`sectionName` / `source` / `layer` / `parts`）与 `segments` 来源组可相互核对；降级时 `segments` 是空骨架而不是「装配了但没贡献」。

## How to get to it (user POV)

- `POST /agent-atelier/compose`，body `{"agentName":"<name>","cwd":"<workspace>"}` → HTTP 200 `{cwd, document}`；未知 agent 为 404 `not-found`。
- `POST /agent-atelier/prompt-preview`，body `{"agentName":"<name>","cwd":"<workspace>"}` → HTTP 200 `PromptPreviewResponse`（契约见 `src/contract/prompt-preview-route.ts`）；未知 agent 为 404；宿主读面未提供服务时可为 503 `unavailable`。
- 文件入口：在 `$WORKSPACE/.dsh/agents/<name>/<name>.agent.md` 写 persona 正文、`modelOrder` 等字段；在 `$WORKSPACE/.dsh/agents/registry.yaml` 声明模型与别名。
- 面板「系统提示词」页与编辑器提示词预览消费同一 `prompt-preview` 响应；第一期只驱动本控制路由，不驱动 UI 点击。

## Driving it with verify-host

Preconditions: 已完成 [README.md](README.md) 基线前置条件（模型 `probe-chat` / `probe-off`，别名 `chat` / `off` / `pool`，基线 `probe` agent）。

1. 写入一个正常 agent 与一个必然耗尽的 agent，并失效重读：

```bash not-code
mkdir -p "$WORKSPACE/.dsh/agents/prompt-probe" "$WORKSPACE/.dsh/agents/prompt-empty"
cat > "$WORKSPACE/.dsh/agents/prompt-probe/prompt-probe.agent.md" <<'EOF'
---
name: prompt-probe
description: prompt preview probe
modelOrder: [chat]
requiredTools: [read_file]
---
PROMPT-PROBE-PERSONA-SENTINEL
EOF
cat > "$WORKSPACE/.dsh/agents/prompt-empty/prompt-empty.agent.md" <<'EOF'
---
name: prompt-empty
description: exhausted preview probe
modelOrder: [off]
---
PROMPT-EMPTY-PERSONA-SENTINEL
EOF
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' -d '{}' "$BASE_URL/agent-atelier/invalidate" | tee "$EVIDENCE/preview-invalidate.json"
```

2. 读取 compose 文档并核对原始块：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"agentName":"prompt-probe","cwd":"'"$WORKSPACE"'"}' \
  "$BASE_URL/agent-atelier/compose" | tee "$EVIDENCE/preview-compose.json"
```

预期：HTTP 200；`cwd` 等于 `$WORKSPACE`；`document.agentName` 为 `"prompt-probe"`；`document.path` 以 `/prompt-probe.agent.md` 结尾；`document.blocks` 同时含 `id:"frontmatter"` 与 `id:"prose"`，且 prose 或 `bodyText` 含 `PROMPT-PROBE-PERSONA-SENTINEL`；`baseText` 与磁盘文件内容一致。

3. 请求完整组装尝试并记录整个响应：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"agentName":"prompt-probe","cwd":"'"$WORKSPACE"'"}' \
  "$BASE_URL/agent-atelier/prompt-preview" | tee "$EVIDENCE/preview-full-attempt.json"
```

预期与判读（必须按实际响应记录，不得把「有 200」直接写成「组装完全健康」）：

- 状态码为 200 时，响应必须含 `cwd`、`scanId`、`assembledAt`、`segments`、`ledger`、`sideEffects`、`notes`；`cwd` 等于 `$WORKSPACE`。
- 若没有 `degraded` 字段：说明本次运行了完整组装；核对 `assembly` 存在且含 `sections` / `contexts` / `variables` / `tools`；`plan.sections` 中 persona 行文本包含 `PROMPT-PROBE-PERSONA-SENTINEL`；`ledger` 的 `sectionName` 与 `assembly.sections` 的名字可对齐；`segments` 非空。完整组装需要活跃 agent（`live-agent`）与宿主 `systemPrompt` / `tools` 服务同时在场；不能仅凭控制面 HTTP 就制造活跃 agent，若本次未满足，会落到下一档。
- 若 `degraded.tier` 为 `"static"`（没有活跃会话时的预期档位）：核对 `degraded.missing` 非空并逐项读取（常见 `item:"live-agent"`，原因说明当前无活跃会话），`segments` 为空骨架，`ledger` 为空数组，`notes` 与 `sideEffects` 存在；若 `plan` 存在，核对其 `sections` 中 persona 行仍含 `PROMPT-PROBE-PERSONA-SENTINEL`。此结果只证明降级契约与规划，不证明完整装配。
- 若 `degraded.tier` 为 `"empty"`：记录 `degraded.reason` 与 `degraded.missing`；这通常意味着 registry/agent 读面异常，按 Gotchas 排查而不是记为通过。
- 若响应为 503：服务未挂载的宿主差距，记录 `verified-unreachable`，给出请求命令与缺失服务原因，不要换入口冒充已验证。

4. 用必然耗尽的 agent 触发确定性降级档：

```bash not-code
curl -sS -H "cookie: $COOKIE" -H 'content-type: application/json' -H 'x-dsh-agent-atelier: 1' \
  -d '{"agentName":"prompt-empty","cwd":"'"$WORKSPACE"'"}' \
  "$BASE_URL/agent-atelier/prompt-preview" | tee "$EVIDENCE/preview-chain-exhausted.json"
```

预期：HTTP 200；`cwd` 等于 `$WORKSPACE`；`degraded.tier` 为 `"chain-exhausted"`；`degraded.missing` 含 `item:"session"`；`degraded.report` 是链解析报告（候选含 `probe-off` 且 `skipped:"unavailable"`）；`assembly` 与 `plan` 缺席；`segments` 为空骨架；`ledger` 为空数组；`sideEffects` 与 `notes` 存在；不是 HTTP 500。

5. 还原种子：删除 `prompt-probe` / `prompt-empty` 目录，执行一次 `invalidate`，复查 `doctor`。

## Gotchas

- `prompt-preview` 依赖宿主 `systemPrompt` 与活跃 agent；在隔离 profile 中若部分宿主能力未挂载或尚无活跃会话，返回的 `degraded` 与 `notes` 必须如实解读并写进报告，绝不能把「HTTP 200」直接当成「组装完全健康」。完整组装档位只应在 `degraded` 缺席且 `assembly` 在场时声称已验证。
- `prompt-preview` 虽然是 POST 路由且不改文档/registry/会话，但它在完整档会真实执行 `system-prompt/assemble` waterfall（任意 handler 可做 IO 或缓存写入）；响应自身用 `sideEffects` 声明了这一点。只在隔离实例上调用；对生产实例调用不是「纯读」。
- 本 feature 当前证明的是 `compose` 文档读面与 `prompt-preview` 的组装/降级契约；预览不替代真实会话召唤，persona / 模型链 / 工具过滤在真实 summon 后是否按计划生效属于后续真实会话驱动范围，不在本期结论里声称。
- `requiredTools` 由发现侧记录为提示，工具声明是否出现取决于宿主本次解析的工具面；核对 `assembly.tools` / `toolStep` 实际名字与解析结果，不要预设 `read_file` 一定在列表里。
- `degraded.tier === "plan-failed"` 是「装配真的发生了，只有本仓规划算不出来」：此时 `assembly` / `ledger` / `segments` 仍是真数据，`degraded.missing` 含 `item:"plan"`；不要把它误读成宿主面不可用，也不要因为没有 `plan` 就否定 `assembly`。
- 无 `degraded` 档时不要依赖 `notes` 里的固定文案字符串做断言（文案可能本地化/键化）；优先断言结构化字段与 `PROMPT_PREVIEW_TIERS` 成员。
- `compose` 返回的 `baseText` 是编辑提交的冲突基准；不要拿 `body` 去比较字节（它可能被裁剪或投影），字节真相在 block/baseText 与磁盘文件。
