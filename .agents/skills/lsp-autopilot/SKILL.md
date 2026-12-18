---
name: lsp-autopilot
description: "傻瓜操作层（agent-lsp 可选升级技能，仅在 agent-lsp MCP 可用时生效）：用单次高层工具完成整段维护动作——单符号全景、文件级爆炸半径、安全编辑、服务端重构、零引用删除、变更集分析、跨仓引用、构建/测试入口。接口与返回格式以懒加载的 MCP 工具描述为准。"
user-invocable: true
license: MIT
---

# lsp-autopilot（傻瓜操作）

**定位**：agent-lsp 升级路径的第一层。一次高层调用能完成的事，不拆成底层工具循环。
**边界**：本文件只记选型、约束条件、升级条件与实测注意点；不复述总则中的通用纪律，也不复述工具 schema。

## 选型表

| 意图 | 首选工具 | 关键约束 |
| --- | --- | --- |
| 不熟符号，一次看全 | `explore_symbol`（别名 `explore`） | 一次拿签名、源码、调用方、引用数、测试调用数 |
| 改文件前的爆炸半径 | `blast_radius` | 导出面编辑前必做；`scope` 默认 exported，查死代码才 `all`；仅需二跳调用方才 `include_transitive=true` |
| 改函数但不放心 | `safe_apply_edit`（别名 `safe_edit`） | 仅 `net_delta==0` 才落盘；返回 `applied=false` 即停止，不得绕过 |
| 服务端提供的重构 | `refactor` | 先列动作或按 `option_queries`/`answers` 补答；先 `dry_run` 再执行；字段带 `error` 表示该答案被拒 |
| 删除符号 | `safe_delete_symbol` | 仅零引用时删除；删前用文本搜索复核注册表、反射、动态调用与公共 API |
| 未知变更集影响 | `detect_changes` | `git diff` + 导出符号影响一次给出 |
| 跨仓调用 | `get_cross_repo_references` | 结果按库内/消费仓分区；留意 `warnings` 中未索引的根 |
| 类型实现面 | `go_to_implementation` + `type_hierarchy` | `type_hierarchy` 可能不支持，缺失时跳过并在结论中注明 |
| 工具链文档 | `get_symbol_documentation` | 比读源码权威，适用于依赖/传递依赖符号 |
| 测试/构建入口 | `get_tests_for_file`、`run_tests`、`run_build` | 仅作便捷入口；失败或空结果不等于通过，最终以仓库自带校验命令为准 |

## 约束与升级

- **爆炸半径阈值**：0 引用可考虑清理（仍需复核）；1–5 低风险；6–20 中风险，分批；>20 高风险，先向用户确认或走弃用路径。
- **安全编辑**：`applied=false` 或预览 `net_delta>0` 时停下，报告引入错误，不得换工具硬写。
- **重构**：不要让模型手写服务端能算出的编辑（如接口实现、struct tag、提取声明）；有 `refactor` 就交给服务器，回答它的问题。
- **删除**：LSP 零引用是候选信号，不是许可；注册/反射/`__all__`/barrel export 场景宁可保留并标注。
- **升级到 `lsp-surgical`**：高层工具不可用或返回 partial；需要逐符号/多文件有序编辑、精确范围替换、重命名确认、诊断级修复或模拟会话；需要展开高层摘要或核对中间诊断变化。
- **回退**：若 agent-lsp 高层工具或本技能未注册，说明缺失及影响，按总则的基础工具与验证纪律处理，不得用文本搜索冒充影响分析。

## 实测注意点（TypeScript 项目已复现）

- `get_server_capabilities` 可能缺 `typeHierarchyProvider`：影响分析与实现面查询只能按 partial 处理，降级为引用 + 调用方。
- `get_tests_for_file` 对 TS 实测返回 0（即使测试文件存在）；测试验证以仓库命令（如 `pnpm run check`）为准。
- `run_build` 实测因 PATH 无 `tsc` 失败（项目本地有 `node_modules/.bin/tsc`）：环境不满足时直接改用仓库脚本，不反复重试。
- `preview_edit` / `safe_edit` 的 `net_delta=0` 可能附“未观测到诊断发布”CAVEAT：按未确认处理，仍需构建/测试兜底。
