# DSH 升版的经验教训（#115 实践沉淀）

> 日期：2026-12-15。来源：一次完整的升版（`0.2.2-rc.1` → `0.3.0-rc.2`），commit `21a6fff`。
> 性质：**过程性经验**，不是 API 事实。API 事实在 `docs/agents/harness-facts.md`；本文记的是「这次怎么走的、哪里绕了远路、下次怎么省时间」。

## 0. 一句话总结

升版的**主体工作量不是修 API**，而是**发现 API 变了**。结构镜像的设计让改名不报错，于是每一处漂移都要靠「跑起来发现行为不对」来暴露——这才是时间黑洞。本文的每条教训都指向同一件事：**让漂移尽早、尽可能响地暴露**。

---

## 1. 先同步 vendor，再动手

**教训**：一开始 pin 树停在 `rc.1`，而 `package.json` 要升到 `rc.2`。我按「读 pin 树」的方式核实 API 形状，读到的是**旧 API**——如果照着做，会修出错的代码。

**正确顺序**：

```sh
# 1. 先确认 vendor 里有目标 tag
git -C .vendor/deepseek-harness tag -l 'dsh-v0.3.0*'
# 2. 检出目标 tag（detached HEAD 是正常的）
git -C .vendor/deepseek-harness checkout --detach dsh-v0.3.0-rc.2
# 3. 更新 pin 标记 + 让 git 记录新 gitlink
printf '%s\n' "$(git -C .vendor/deepseek-harness rev-parse HEAD)" > .vendor/deepseek-harness/.dsh-vendor-pin
git add .vendor/deepseek-harness
```

**为什么容易错**：`.vendor/deepseek-harness` 是 gitlink（160000），不是普通目录。`git status` 只会显示「modified」，看不出具体 commit。而 `.dsh-vendor-pin` **不被跟踪**，它只是脚本用的提示文件——真相源是 gitlink。

**下次怎么省**：升版第一步就跑上面的命令，不要先读代码。

---

## 2. 「服务是 undefined」几乎总是注入链断了，不是镜像写错了

**教训**：`SystemPrompt` 在 rc.2 里新增了 `inject: ['sessionProjections']`，后者又 `inject: ['sessionData']`，而 `ToolRuntime` 又 `inject: ['systemPrompt']`。手工拼挂载前缀的测试因此**静默挂起**：cordis 让 fiber 停在未激活状态，`ctx.get('systemPrompt')` 返回 `undefined`，测试报的是 `Cannot read properties of undefined (reading 'register')`——一个完全指错方向的错误。

我在这上面花了很久：先怀疑插件形状、再怀疑重复实例、最后才想到注入链。

**诊断口诀**：

- `ctx.get('x')` 返回 `undefined` → 先查 `x` 的 `static inject` / `inject` 数组，把它的依赖也挂上
- 插件 `fiber.state === 0` 且 `await` 不报错 → 就是注入未满足（挂起，不是失败）
- 真实服务链可以用 `node -e` 查：`grep -n "static inject" node_modules/@deepseek-ai/<pkg>/lib/index.js`

**下次怎么省**：测试里**不要手拼挂载前缀**，直接用 testkit 的 `mountAgentLoopTestDependencies(ctx)`——它按正确顺序挂全链。这条已经写进 `harness-facts.md`。

---

## 3. 静默退化必须用「行为断言」钉住，不能靠「编译通过」

**教训**：允许列表与认证围栏这两项，修完之后 typecheck 是绿的、原有测试也绿——因为原有测试根本没断言「非法路由被拒绝」。如果没有专门写断言，这次「修复」和「没修」在测试层面无法区分。

**两项的正确钉法**：

- **允许列表**：宿主对「enabled 但空列表」**抛错**。这个错误必须**传播**——吞掉它就等于把「坏掉的允许列表」变成「没有允许列表」，即所有路由放行。断言：`expect(() => optionalSelectionPolicy(broken)).toThrow(/requires at least one allowed model/)`。
- **认证围栏**：`admit()` 返回联合类型（`{peer}` 或 `{rejection}`）。实现改成 **fail-closed**：挂了 `connection` 就必须拿到 `peer`，任何其他形状（含畸形响应）一律 403。断言要覆盖四条：peer 放行、401/403 拒绝、畸形 fail-closed、服务完全缺席才放行。

**关键点**：判据不是「这个函数返回什么」，而是「**一条非法输入会不会被拒绝**」。负面断言比正面断言有价值得多。

---

## 4. 测试基建的路，先试最轻的

**教训**：为了让 `T` 座位跑在生产渲染器上，我先后试了三条路：

1. **源码平面**（把 `@deepseek-ai/*` 解析到各包的 `src/`）——失败。test-runtime 的源码闭包会拖进约 80 个传递包（shiki、katex、micromark……），且其中若干根本没装。
2. **浏览器 bundle + `__ModuleLoader__` shim**——成功。这是宿主的真实装载路径，只需预注册 17 个 client bundle。
3. **混合**——最终方案：shim 走 bundle，但 `dsh-client-store` 这类无 `dsh.client` 标记的包走普通 ESM。

**怎么判断走哪条**：看包有没有 `dsh.client` 字段。有 = 浏览器 bundle（要 shim）；没有 = 普通 ESM（直接 import）。

**踩到的坑**：

- `ui-primitives` 的惰性分块（`client.json.js` 等）**不随包发布**，是宿主打包器生成的。加载它的 `lib/client.js` 会死在 `./client.json.js`。用最小替身顶上即可（只影响传输层）。
- `server.deps.inline` 如果写成 `[/@deepseek-ai\//]`，会把服务端宿主包的浏览器 bundle 也交给 Vite 处理，**直接搞坏所有 `host-*` 测试**。要收窄到 `dsh-client-` 前缀。
- vitest 配置里的块注释**不能含 `*/`**（比如写 `packages/client/*/src` 会提前闭合注释），会报莫名其妙的 PARSE_ERROR。

---

## 5. vitest 单实例必须显式钉住

**教训**：`dsh-client-test-runtime` 把 `vitest` 当**真实 dependency**（不是 peer），并在运行时取值（序列化器、`vi`、钩子）。pnpm 会因此装两个 vitest 实例，值导入注册到错误的 runner 上下文。

**解法**：`pnpm-workspace.yaml` 里加 override（pnpm 11 不再读 `package.json` 的 `pnpm` 字段）：

```yaml
overrides:
  vitest: ^5.0.5
```

**验证门**（升版时必跑）：`node -e "console.log(require.resolve('vitest', {paths:['./node_modules/@deepseek-ai/dsh-client-test-runtime']}))"`，确认与根 `node_modules/vitest` 是同一个路径。

---

## 6. peer 与 dev 的分层，要按「宿主是否需要它存在」切

**教训**：一开始把全部 45 个 `@deepseek-ai/*` 都放进 `peerDependencies`，用户纠正：**测试专用包不该进 peer**——`install_bundle` 会因此要求宿主上存在 testkit、test-runtime、remote-mock，这些宿主根本不需要。

**正确切法**：

- **peer**：运行时消费的宿主包（服务提供者、`dsh.client.inject` 声明的客户端包）+ `cordis` + `schemastery`
- **dev only**：testkit、test-runtime、remote-mock、jsonl 持久化、fixtures

**当前限制**：没有 `optionalPeerDependencies`，所以「可选 peer」（有则用、无则降级）只能靠 devDeps 表达，语义上是丢失的。分包时需重议。

---

## 7. 版本号用精确 pin，不用 `^`

**教训**：`^0.2.2-rc.1` 这种写法在 RC 期是**危险**的：`^` 允许升到 `0.2.x` 的任何更高版本，而 RC 之间会破 API。表面上是「自动跟新」，实际是「静默漂移」。

**规则**：RC 期一律精确 pin（`0.3.0-rc.2`）。稳定版之后才考虑 `~`（patch 级）。

---

## 8. 文档要跟着升版一起改，否则下次被自己的旧文档误导

**教训**：`harness-facts.md` 里记着「rc.1 的激活 spec 是嵌套 `request` 对象」。升版后这条**变成错的**，而下次会话会照着它做。这次改掉了四份文档（harness-facts + 三份 research）。

**规则**：升版的完成条件包括「所有记录宿主 API 形状的文档已更新」。带版本号的断言要显式写版本，让读者知道它可能过期。

---

## 9. 时间花在哪：一次诚实的分账

| 阶段 | 大致占比 | 说明 |
| --- | --- | --- |
| 摸清 API 真实形状 | 20% | 读 vendor + 读已装包 + 对比 |
| 修连接器代码 | 15% | 九项漂移，都是小改动 |
| 修测试 fixture | 25% | 注入链、provider 形状、adapter 注册 |
| 测试基建（slot bench） | 30% | 三条路试错，最费时 |
| 文档与守卫 | 10% | |

**结论**：真正的 API 适配只占 15%。**升版流程要优化的不是「怎么改代码」，而是「怎么更快发现要改什么」和「怎么不用每次重建测试基建」。** 后者正是测试基建应当一次建好、长期复用的理由。

---

## 10. 给下次升版的检查清单（草稿）

这份草稿是给 map「DSH 升版例行化」的输入，不是最终 SOP：

1. `git -C .vendor/deepseek-harness tag -l` 确认目标 tag 存在 → 检出 → 更新 gitlink
2. `npm view @deepseek-ai/<pkg>@<version>` 逐个确认要升的包**确实已发布**（RC 常有个别包没跟上）
3. 改 `package.json`：精确 pin、peer/dev 分层、新依赖
4. `pnpm install --no-frozen-lockfile`（沙箱内要 `--store-dir "$PWD/.pnpm-store"`）
5. **先跑一遍现有测试**，看哪些红——这些是「已知会破」的，不要和「新引入的问题」混在一起
6. 按「静默退化 → 机械改名 → 测试 fixture」的顺序修
7. 每修一项静默退化，补一条**负面断言**
8. `pnpm run check` 全绿
9. 更新所有记录宿主 API 形状的文档
10. 记录「当前平台红灯基线」，供下次对比
