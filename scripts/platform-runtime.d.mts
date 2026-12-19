/**
 * 手写声明：`scripts/platform-runtime.mjs` 是 .mjs（没开 `allowJs`，也不在
 * `tsconfig.json` 的 include 里）；`scripts/vite-client.config.ts` 等 TS 消费方
 * 经此声明读取同一份平台 external 清单（React 运行时面来自 `scripts/jsx-runtime.ts`）。
 */
export declare const PRIMITIVES_EXTERNALS: string[]
export declare const PLATFORM_EXTERNALS: string[]
