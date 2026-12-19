/**
 * 手写声明：守卫脚本是 .mjs、不在 `tsconfig.json` 的 include 里、没开 `allowJs`；
 * 供 TS 侧按需导入它的 import 判定（type-only / 运行期）时复用同一份判据，免得另抄一份。
 */
export declare function scanImports(fileName: string, text: string): { line: number; source: string; runtime: boolean }[]
