/**
 * 手写声明：`scripts/` 是 .mjs 构建侧代码，不在 `tsconfig.json` 的 include 里，也没有开
 * `allowJs`；但产物守卫（`test/client-build.test.ts`）要读这份清单，把「构建配置的
 * external 集合」与「产物里真的出现的 require」对上（同 `jsx-runtime.d.mts` 的理由）。
 */
export declare const PRIMITIVES_EXTERNALS: string[]
export declare const PLATFORM_EXTERNALS: string[]
