/**
 * 客户端构建脚本共用的路径基座（规格 #173 / 票 #174）。
 *
 * `ROOT` 是仓库根；`toPosix` 只用于模块 id / 虚拟路径 / 规则比较，物理 I/O
 * 仍走 Node 的本地路径。
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 仓库根（scripts/client-build 的上两级）。 */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** 把平台路径统一成 POSIX 斜杠形式。 */
export function toPosix(path: string): string {
  return path.replaceAll('\\', '/')
}
