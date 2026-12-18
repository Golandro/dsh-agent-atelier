/**
 * 手写声明：守卫脚本是 .mjs、不在 `tsconfig.json` 的 include 里、没开 `allowJs`；产物守卫
 * （`test/client-build.test.ts`）复用它的 import 判定（type-only / 运行期），免得测试
 * 另抄一份判据。
 */
export declare function scanImports(fileName: string, text: string): { line: number; source: string; runtime: boolean }[]
