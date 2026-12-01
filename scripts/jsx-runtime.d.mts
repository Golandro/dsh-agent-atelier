/**
 * 手写声明：`scripts/` 是 .mjs 构建侧代码，不在 `tsconfig.json` 的 include 里，
 * 也没有开 `allowJs`；但产物守卫（`test/client-build.test.ts`）要 import 这份
 * 口径，把「构建配置的 external 集合」与「产物里真的出现的 require」对上。
 */
export declare const JSX_RUNTIME: 'automatic'
export declare const JSX_IMPORT_SOURCE: string
export declare const esbuildJsx: { jsx: 'automatic'; jsxImportSource: string; jsxDev: false }
export declare const REACT_EXTERNALS: string[]
