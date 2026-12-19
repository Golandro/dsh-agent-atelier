/**
 * 平台注入的 React 运行时面：`react` 本体 + automatic JSX 转换合成的
 * `react/jsx-runtime`。
 *
 * 唯一来源：import 矩阵（`scripts/checklist/matrix.mjs`）与客户端 Vite 构建
 * （`scripts/vite-client.config.ts`）都经 `scripts/platform-runtime.mjs` 读取它，
 * 不另抄第二份名单。JSX 的生产 automatic runtime 由 Vite/Oxc 配置显式钉死。
 */
export const REACT_EXTERNALS = ['react', 'react/jsx-runtime']
