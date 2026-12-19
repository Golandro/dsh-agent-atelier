/**
 * pnpm store 守卫：每个 worktree 的 node_modules 必须绑定到允许的 store。
 *
 * 允许的只有两个：主工作区根的规范 store（<main>/.pnpm/store/v11），以及
 * 当前 worktree 自己的降级 store（<worktree>/.pnpm/store/v11）。node_modules 是
 * 软链、指向全局 store 或其他 worktree 的 store，一律失败；主 store 在当前会话
 * 可写却仍使用本地降级 store 也失败（提示 sync --relink）。A 路径不可写时
 * （沙箱内子会话、Windows 等）本地降级是合法的，不阻止提交。
 *
 * 只读检查，不改文件、不装依赖；具体修复交给 scripts/pnpm-worktree.mjs。
 */
import { inspectWorkspace, judgeInspection } from '../pnpm-worktree.mjs'
import { ROOT } from './paths.mjs'

/** 纯判定入口；self-test 用合成状态驱动，不依赖真实文件系统或 pnpm。 */
export function judgePnpmStoreState(state) {
  return judgeInspection(state)
}

export function runPnpmStore({ root = ROOT } = {}) {
  try {
    const state = inspectWorkspace({ cwd: root })
    const violations = state.violations
    const ok = violations.length === 0
    const codes = [...new Set(violations.map((violation) => violation.code))].join(', ')
    return {
      kind: 'pnpm-store',
      status: ok ? 'ok' : 'fail',
      detail: ok
        ? 'node_modules 的 store 归属合法（' + state.worktrees.length + ' 个 worktree）'
        : violations.length + ' 个 store 归属问题（' + codes + '）',
      problems: violations.map((violation) => ({
        kind: 'pnpm-store',
        text: violation.worktree + ': ' + violation.message + ' [' + violation.code + ']',
      })),
    }
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    return {
      kind: 'pnpm-store',
      status: 'fail',
      detail: '无法检查 pnpm store 归属',
      problems: [{
        kind: 'pnpm-store',
        text: 'pnpm store 守卫无法运行：' + message + '（修复后执行 node scripts/pnpm-worktree.mjs status）',
      }],
    }
  }
}
