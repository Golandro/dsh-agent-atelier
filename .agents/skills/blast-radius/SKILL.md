---
name: blast-radius
description: "Use when 合并或交付前需要排查 diff 之外的破坏、查 grep 看不到的风险，或在怀疑评审结论时补证改动安全所依赖的关键事实。"
disable-model-invocation: false
---

# 爆炸半径与安全事实实证（blast-radius）

**定位**：在合并或交付前找出 diff 之外可能被弄坏的地方，并用实跑代码证明改动安全所依赖的关键事实。

**边界**：列调用方不是目的，grep 很快；目的是找到 grep 看不到的破坏。本技能不替代 `code-review` 的 Standards / Spec 双轴评审：需要双轴结论时先由 `code-review` 给出结果，不合并两轴；本技能只在需要排查 diff 外破坏或怀疑评审结论时补充。验证由当前执行代理直接完成，不委派子代理；可在本地 commit，不代为 push，不自动创建 PR。

## 确信度阶梯（1→5）

说明每个安全事实最终停在哪一级：

1. 自己口述（单独无价值）。
2. 指出具体代码行 `file:line` 或依赖库源码。
3. 逐步走查证明坏情况不可达。
4. 写脚本或测试调用真实代码实跑，错了会响亮失败。
5. 在运行中的应用里复现。

通常第 4 级是导入与产品同版本依赖并调用担心函数的小脚本。

## 步骤

1. 读 diff、增改删的符号，以及 diff 未明写的行为变化。
2. 找出「它之所以安全靠的是哪一个关键事实」：一个事实成立能清掉一大片表面风险。
3. 看 grep 停下来的地方：读被调库源码、pin 版本与本地 patch；检查运行时序（微任务、卸载/清理、不同渲染运行时差异）、JSON/API 返回、wire 格式、跨模块/跨进程读同一字节、特性开关、三跳下游。
4. 诚实给出风险的真实概率与代价，确认的与已排除的分列，引用真实 `file:line`，不得编造调用方或 API。
5. 写脚本或测试实跑证明那一个关键事实，并贴运行结果。

## 本仓库专属检查点

1. **测试面 ≠ 宿主运行面**：`vitest.config.ts` 的 `hostSourcePlane` 把测试中的部分宿主客户端/接口包解析到宿主 `src` 源码面，而真实宿主加载发布或构建的 `lib/` 产物（客户端模块是 `window.__ModuleLoader__` 工厂形态）。测试全绿不能单独证明宿主加载路径无误。
2. **构建产物时效**：宿主 profile 链接本仓库 `lib/`；改 `src/` 后不重跑 `pnpm run build`，宿主运行的仍是旧 `lib/`。
3. **非符号契约面**：固定 HTTP 路由与只读围栏（`src/dsh/host/wire.ts` 的路由表与 `READ_ONLY_ROUTES`）、RPC wire 方法与 codec 元数据表、`docs/adr/0010-diagnostic-wire-keys.md` 的诊断 wire 键、`cordis.patch.yml` 的行配置（含裸包名行与 `role: 'ui-host'` 行的客户端扫描语义，见 `README.md` 的 Row config compatibility 节）不会被普通符号引用查找完整覆盖。

## 输出契约

回复五段齐全：

- **What it does**：改了什么，含不显然的变化。
- **The one fact it's safe because of**：关键事实、停在哪一级确信度、实跑证据；证不出就写 `unproven`。
- **Risks**：怎么坏、`file:line`、概率与代价、怎么查；重要项附证明。
- **Cleared**：查了什么以及为何没事。
- **Before you merge**：最便宜能抓住真 bug 的测试或 repro，含写的脚本路径；清理临时验证脚本或说明留存位置，不污染仓库未跟踪区。

```bash not-code
pnpm run check
```
