# Quick start：在 Node.js 里调用公开库入口

状态：**现行指南（2026-12-17）**。

## 你会得到

在 Node.js ≥ 24 里导入公开入口 [`inspectAliasRegistry`](../../reference/catalog.md#inspectaliasregistry)，对一份内存中的模型 / 别名快照做跨层检查，输出 `[]`。

## 假设

- Node.js ≥ 24 与 pnpm 可用。
- 已检出本仓库并在仓库根执行过 `pnpm run build`；或者在已有项目里把本包作为依赖安装并完成构建。
- 不需要先读 Learn；这是最小可运行调用。

## 步骤

1. 在仓库根构建：

   ```bash
   pnpm run build
   ```

2. 在仓库根新建 `inspect.mjs`：

   ```js
   import { inspectAliasRegistry } from 'dsh-agent-atelier'

   const snapshot = {
     models: [
       {
         modelName: 'ds-chat',
         provider: 'deepseek',
         model: 'deepseek-chat',
         available: true,
         source: 'user-dsh',
       },
     ],
     aliases: [{ alias: 'fast', targets: ['ds-chat'], source: 'user-dsh' }],
   }

   const findings = inspectAliasRegistry(snapshot)
   console.log(findings)
   ```

3. 在同一个目录运行：

   ```bash
   node inspect.mjs
   ```

4. 看到输出：

   ```text
   []
   ```

   把 `aliases` 改成指向不存在的模型（例如 `targets: ['ghost']`）再运行，会得到一条 `unknown-model-target` 的 finding 数据，而不是异常。

## 完整结果

完整的 `inspect.mjs` 如下；它没有文件 I/O，只消费传入的快照：

```js
import { inspectAliasRegistry } from 'dsh-agent-atelier'

const snapshot = {
  models: [
    {
      modelName: 'ds-chat',
      provider: 'deepseek',
      model: 'deepseek-chat',
      available: true,
      source: 'user-dsh',
    },
  ],
  aliases: [{ alias: 'fast', targets: ['ds-chat'], source: 'user-dsh' }],
}

const findings = inspectAliasRegistry(snapshot)
console.log(findings)
```

运行输出为 `[]`。导入失败时先检查两件事：是否在仓库根（或安装该依赖的项目）运行，以及是否已经执行过 `pnpm run build` 生成 `lib/`（仓库外直接运行会报 `ERR_MODULE_NOT_FOUND`）。

## 接下来

- 想理解检查器在查什么：[模型与别名](../../learn/models.md)
- 检查器在真实文件上的输入从哪来：[新增模型条目与别名](../add-model-alias.md)
- 完整契约与行为：[`inspectAliasRegistry`](../../reference/catalog.md#inspectaliasregistry)
