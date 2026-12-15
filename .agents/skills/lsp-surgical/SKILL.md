---
name: lsp-surgical
description: "细致微操层（agent-lsp 可选升级技能，仅在 agent-lsp MCP 可用时生效）：当 lsp-autopilot 不可用/partial，或需要逐步控制与精确落盘时，用原子工具完成导航、影响核对、预览/模拟、符号级编辑、重命名、诊断与代码动作。接口细节以懒加载的 MCP 工具描述为准。"
user-invocable: true
license: MIT
---

# lsp-surgical（细致微操）

**定位**：agent-lsp 升级路径的第二层。仅在 `lsp-autopilot` 不满足需求时加载；用原子工具逐项控制并核对每一步。
**边界**：不复述总则中的通用规则与工具 schema；只补充从 schema 推不出来的选择、顺序、坐标与实测注意点。

## 何时用本层（否则留在 lsp-autopilot）

- 傻瓜层工具缺失、返回 partial，或需要多文件有序编辑、重命名确认、单函数体替换、模拟会话。
- 需要查看每一步的诊断变化、精确选择 quickfix，或在落盘前确认“安全到第几步”。

## 阅读与定位

- 文件内：`list_symbols` → `get_document_highlights`（比全工作区引用快）→ `inspect_symbol`。
- 跨文件：`find_references`；调用关系：`find_callers`（incoming/outgoing/both）；跳转：`go_to_definition` / `go_to_declaration` / `go_to_implementation` / `go_to_type_definition`。
- 类型层级：`type_hierarchy` 仅作可选；服务器未声明 `typeHierarchyProvider` 时跳过并注明“不支持”，不得当作 0 个实现。
- 文档三阶：`inspect_symbol` (hover) → `get_symbol_documentation` (工具链) → `go_to_definition` + `get_symbol_source` (源码)。
- 前置：文件未打开先 `open_document`；索引可能未热，先用已知活跃符号确认有引用，再采信零引用或影响数据。

## 预览与模拟

- **单处编辑**：`preview_edit` → 仅当 `net_delta<=0` 再落盘。签名/接口变更用 `scope="workspace"`，并确保相关调用方已打开（未打开的文件不保证被检查）。
- **有序多步**：`simulate_chain` 返回 `safe_to_apply_through_step` 与 `cumulative_delta`；只应用安全前缀，超出部分先复核。
- **完整会话**：`create_simulation_session` → `simulate_edit`* → `evaluate_session` → `commit_session(apply=false 取补丁 / true 写盘)` 或 `discard_session` → **无论如何都要 `destroy_session`**。
  - 状态 `dirty` 不可恢复，只能销毁。
  - 会话只存在服务端内存；重启会失效，需要保留就先 `commit_session(apply=false)` 拿补丁。
- 服务器提示“未发布诊断/与慢分析不可区分”时，把 `net_delta=0` 当“未发现新错”，不是“已验证”；落盘后按总则完成构建与测试验证。

## 编辑工具怎么选

| 场景 | 工具 | 要点 |
| --- | --- | --- |
| 整段函数/方法/类型体替换 | `replace_symbol_body` | 按符号名解析范围，免位置计算 |
| 在符号前/后插入 | `insert_before_symbol` / `insert_after_symbol` | 符号名解析，优于手算行号 |
| 精确文本/范围编辑 | `apply_edit` | 文本匹配模式免坐标；不同区域分开多次，禁止一次批量跨区；`workspace_edit` 为 0-based，位置参数为 1-based |
| 重命名 | `prepare_rename` → `rename_symbol(dry_run=true)` → 用户确认 → `rename_symbol` | 不带 `dry_run` 会直接写盘；不得将返回编辑经 `apply_edit` 重建。`dry_run` 提示某文件未加载时，等待或打开后重跑 |
| 删除 | `safe_delete_symbol` | 仅零引用；仍要人工复核动态引用与公共 API |
| 服务端重构 | `refactor` | 支持选项问答与 `dry_run`；有字段 `error` 就修正答案重试 |

## 诊断、代码动作与格式化

- `get_diagnostics` 可用 `group_by="symbol"` 定位归属符号。
- 引入错误后：`suggest_fixes` 取动作；仅应用与错误直接相关的 `quickfix*` 或 `source.organizeImports`，不要批量套 `refactor*`；动作带 `command` 时用 `execute_command`，带 `edit` 时用 `apply_edit`。
- `format_document` / `format_range` 只返回 `TextEdit[]`，按工具说明经 `apply_edit` 应用；只作用本次改动范围。

## 非显然约定与实测注意点

- 坐标：`list_symbols` / LSP 工具位置为 **1-based**；`apply_edit` 的 `workspace_edit` 为 **0-based**；`position_pattern` 的 `@@` 紧跟目标符号首字符。
- 重命名后不得重建编辑；直接让 `rename_symbol` 落盘，再对受影响文件取诊断对比。
- 索引时效：`rename_symbol` 的 dry-run 实测会提示“某文件未加载，可能漏引用”；先打开/等待再重跑，不要立即落盘。
- 诊断 diff 按 `(file, line, message)` 匹配，区分 error/warning 与“引入/解决”。
- TS 项目以仓库命令（如 `pnpm run check`）作为构建/测试权威；`run_build`、`get_tests_for_file` 在环境不满足时可能失败或漏报。
