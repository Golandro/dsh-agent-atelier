/**
 * JSX 运行时口径（票 110）：**automatic runtime**，`react/jsx-runtime` 由宿主
 * 平台提供（宿主 `packages/client/web/src/seed.ts` 里有该 platform seed）。
 *
 * 这是构建链与产物守卫共用的**唯一一份**决定：
 *   - `scripts/build-chunks.mjs` 把它交给 esbuild；chunk 的 external 集合是
 *     `scripts/platform-runtime.mjs` 的 `PLATFORM_EXTERNALS`（本面的 React 运行时面加宿主平台模块）；
 *   - `test/client-build.test.ts` 用同一份配置跑一个含 JSX 的探针构建，断言
 *     jsx-runtime 真的是 external require、没有被内联成第二份运行时。
 *
 * `tsconfig.json`（`jsx: "react-jsx"`）与 `scripts/build-client.mjs`
 * （`ts.JsxEmit.ReactJSX`）表达的是同一个口径，只是各自走 TypeScript 的枚举面。
 */
export const JSX_RUNTIME = 'automatic'
export const JSX_IMPORT_SOURCE = 'react'

/**
 * esbuild / vite 的 JSX 选项。
 *
 * `jsxDev: false` 是必需的：esbuild 在 `NODE_ENV !== 'production'` 时会改用
 * `react/jsx-dev-runtime` 的 `jsxDEV`，而 external 名单里只有发布用的
 * `react/jsx-runtime`——于是 dev 分支的运行时会被**内联**进产物。构建产物是浏览器
 * 发布件（`define` 里也钉死了 production），与进程的 NODE_ENV 无关，所以这里显式
 * 关掉 dev 分支：不论谁在什么 NODE_ENV 下调用构建，产物形状都一致。
 */
export const esbuildJsx = { jsx: JSX_RUNTIME, jsxImportSource: JSX_IMPORT_SOURCE, jsxDev: false }

/** 平台注入的 react 运行时面：`react` 本体 + automatic 转换合成的 jsx-runtime。 */
export const REACT_EXTERNALS = ['react', 'react/jsx-runtime']
