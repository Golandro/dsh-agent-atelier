/**
 * 产物守卫的 JSX 探针（票 110 用，不属于产品代码）。
 *
 * 三个真实发布 chunk 目前都**不含 JSX 节点**（AST 实测 0 个），所以「含 JSX 的
 * chunk 会把 `react/jsx-runtime` 留在外部、不内联第二份运行时」这条验收在真实
 * 产物上无从观察。这个探针用**同一份构建配置**（`scripts/jsx-runtime.mjs`）走
 * 一遍 chunk 构建，把那条形状钉在真正构建出来的文件上，而不是钉在手写常量上。
 *
 * 放在 `test/fixtures/` 下：`tsconfig.json` 已 exclude 该目录（同 i18n 的坏样本
 * 探针），不会污染类型检查；它也不在 `src/` 下，不进 import 矩阵与 ui-copy 扫描。
 */
import { useState } from 'react'

export function JsxProbe(): unknown {
  const [count] = useState(0)
  return <div className="jsx-probe">{count}</div>
}
