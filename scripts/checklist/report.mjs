/**
 * pre-commit 上下文与失败收尾：分支/暂存文件、按问题类别给修复建议。
 */
import { execFileSync } from 'node:child_process'
import { ROOT } from './paths.mjs'
import { cyan, dim, yellow } from './ui.mjs'

/** 修复建议：按问题类别给 pre-commit 模式收尾。 */
export const HINTS = {
  'self-test': '守卫自身的判定失灵：先修 `scripts/checklist/self-test.mjs` 的自测，别绕过。',
  scratch: '删除残留探针目录（例如 `.probe/`，它被 .gitignore 隐藏）。这一项只在显式 `--scratch` 时运行，默认 `pnpm run check` 不查它。',
  bundle: '把 `@deepseek-ai/*` 从 `dependencies` 移到 `peerDependencies` + `devDependencies`（ADR-0001）。',
  deps: '安装缺失的 devDependency：`node scripts/pnpm-worktree.mjs sync`（主 store 不可写时自动降级到本 worktree 的 `.pnpm/store`；不要再传旧 `--store-dir "$PWD/.pnpm-store"`）。',
  'pnpm-store': 'node_modules 的 store 归属不合法或仍在用降级 store：先跑 `node scripts/pnpm-worktree.mjs status` 看原因；修复用 `node scripts/pnpm-worktree.mjs sync --relink`（当前 worktree）或 `node scripts/pnpm-worktree.mjs migrate --dry-run` / `--apply`（全量清理旧 `.pnpm-store`、软链与跨 worktree 引用）。',
  'pin-guard': '宿主依赖按 pin 的 catalog 判定（只 warn，不比较 pin 版本与 package.json 声明版本）。补全 `scripts/checklist/pin-guard.mjs` 的允许名单时须写明理由并接受棘轮。',
  'shape-rule': '`src/dsh/host/` 的 `typeof x.method === \'function\'` 探测点必须 fail-closed：探测失败就抛错，或按形状进 `scripts/checklist/shape-rule.mjs` 的 `SHAPE_ALLOWLIST`（每条写明理由，棘轮只许降）。形状规则守「代码有没有承认自己在降级」，pin 守卫 (d) 面守「宿主 API 还在不在」，两条互补。',
  matrix: '跨层 import 只走公共入口；浏览器翼（client 主壳 `src/client/`、dsh/client 与三个 chunk 子层）放开 type-only 的 `@deepseek-ai/*`，运行期只许宿主平台模块 `@deepseek-ai/dsh-client-ui-primitives`（bare 与 `/client`），且只在 client 主壳与 list / registry chunk——dsh/client、editor chunk 与其余宿主包的运行期 import 仍禁止；平台 external 清单的唯一来源是 `scripts/platform-runtime.mjs`（React 运行时 `react` + `react/jsx-runtime`，加 `ui-primitives`）。client 主壳读 contract、control（含浏览器安全窄子入口）与 dsh/client 的 chunk-contracts / chunk-loader / slot-contracts 窄入口；三个 chunk 子层源码各自封口，只读 control（公共入口与浏览器安全窄子入口）与 chunk-contracts，不得回流主壳、互相引用或引入 node:*；产物层共享 chunk 由 Vite 自然拆分并通过注册头 deps 先注册。',
  'ui-copy': '输出位的文案必须走翻译键（`t(…)`），不许写死中英文。**TSX/JSX 是一等写法**（文本子节点、texty 属性及其 `{表达式}` 容器、子节点表达式容器；非 texty 属性如 `className` / `onClick` 与 `h()` props 同判据，不是输出位）；`h()` 保留但**非推荐**，判据与 JSX 完全相同，不是豁免通道。新文件必须 0 条；基线内文件只许降不许升。迁移批次改完文案后跑 `node scripts/check.mjs --write-ui-copy-baseline` 把基线改小。',
  'doc-coverage': 'Tier A/B 公共导出必须各有一个 docs/reference 条目；条目必须绑定公共导出或列入 `scripts/checklist/doc-coverage.mjs` 的显式白名单（同名按域消歧义）；修完跑 `node scripts/check.mjs --write-doc-coverage-baseline`。',
  'doc-examples': '每个 fenced code block 必须显式分类：`ts` / `tsx` / `js` 块由 TypeScript 按当前源码检查（不得标 `not-code`）；其余语言块必须带 `not-code`。修完跑 `node scripts/check.mjs --write-doc-examples-baseline`。',
  'doc-crosslinks': 'Learn / Guides 围栏外的 inline-code 公共导出提及必须链到该导出绑定的 `docs/reference/` 条目（同名按域消歧义）；每个 reference 条目（h2–h4，含白名单）至少链一个 `docs/learn/` heading 锚点。修完跑 `node scripts/check.mjs --write-doc-crosslinks-baseline`。',
  'doc-links': '相对 Markdown 链接必须能解析（现行文档范围见 `scripts/checklist/doc-utils.mjs`；research / archive 冻结快照不扫）。修链接，或按 docs/README.md「守卫与基线更新 SOP」跑 `node scripts/check.mjs --write-doc-links-baseline` 并在同提交更新基线。',
  'doc-urls': '已发布 URL 清单必须是仓库相对路径（不写 base URI），页面 / 锚点离开清单要分别补 `redirects` / `aliases`（永久保留，目标须存在可链式解析）；文档里的路径只用开发根、DSH 参考根（默认 `.vendor/deepseek-harness`）与 `$DSH_HOME` 根。修完跑 `node scripts/check.mjs --write-doc-urls-baseline`。',
  'doc-domains': '每个 `src/<domain>/` 必须有 `docs/<domain>/README.md` 且在 `docs/README.md` 能力域表登记一行（状态列与 README 状态行一致）；补齐后跑 `node scripts/check.mjs --write-doc-domains-baseline`。',
  'doc-index': '`docs/README.md` 是唯一显式索引：登记的表行必须存在，现行文档（根入口 / 模块 AGENTS / 专题 / 协作文档 / ADR）必须逐篇登记，reference 与归档状态行必须合法且与索引一致；修完跑 `node scripts/check.mjs --write-doc-index-baseline`。',
  'doc-sections': '能力域 README 必须紧接 H1 写合法状态行（写实 / 骨架 / 归档 + 日期），并按固定顺序包含「职责 / 概念地图 / 心智模型与不变量 / 何时用 / 何时不用 / 公共入口与链接」五个固定小节；修完跑 `node scripts/check.mjs --write-doc-sections-baseline`。',
  anchors: '修正文档里的 `path:line` 或裸 `src/...` 路径，或先跑 `pnpm run check:static` 看解析详情；`.scratch/` 是本地内部文件，默认不扫，加 `--scratch` 才做增量检查。',
}

/** 当前 git 上下文；不在仓库里返回 null。读不到的分支/HEAD 返回空串。 */
export function gitContext(root = ROOT) {
  const run = (...args) => {
    try {
      return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return ''
    }
  }
  if (run('rev-parse', '--is-inside-work-tree') !== 'true') return null
  return {
    branch: run('branch', '--show-current'),
    head: run('rev-parse', '--short', 'HEAD'),
    hooksPath: run('config', 'core.hooksPath'),
    staged: run('diff', '--cached', '--name-only', '--diff-filter=ACMR').split('\n').filter(Boolean),
  }
}

export function reportHookContext(context) {
  if (context === null) {
    console.log(`  ${yellow('!')} 不在 git 仓库中，跳过 pre-commit 上下文`)
    return
  }
  console.log(`  ${dim('分支')} ${context.branch || '(detached)'}  ${dim('HEAD')} ${context.head || '(初始提交)'}  ${dim('暂存')} ${context.staged.length} 个文件`)
  console.log(`  ${dim('钩子路径')} ${context.hooksPath || '(未配置 core.hooksPath)'}`)
  if (context.staged.length > 0) {
    const shown = context.staged.slice(0, 10).join(', ')
    console.log(`  ${dim('暂存文件')} ${shown}${context.staged.length > 10 ? ` … 另有 ${context.staged.length - 10} 个` : ''}`)
  }
}

export function reportHookFailure(problems, context) {
  if (context !== null && context.staged.length === 0) {
    console.error('  暂存区为空（可能是手动触发钩子）。')
  } else if (context !== null) {
    const touched = context.staged.filter((file) => problems.some((problem) => problem.text.includes(file)))
    if (touched.length > 0) {
      console.error(`  其中 ${touched.length} 个暂存文件直接涉及上述问题：`)
      for (const file of touched) console.error(`    ${yellow('•')} ${file}`)
    } else {
      console.error(`  上述问题不在本次暂存的 ${context.staged.length} 个文件中（可能是仓库级配置或既有漂移）。`)
    }
  }
  const kinds = [...new Set(problems.map((problem) => problem.kind))]
  console.error('  修复建议：')
  for (const kind of kinds) console.error(`    ${yellow('•')} ${HINTS[kind] ?? kind}`)
  console.error(`  复现命令：${cyan('pnpm run check:static')}  |  全量：${cyan('pnpm run check')}`)
  console.error(`  ${dim('提交已中止；如确认误报，先修守卫而不是 --no-verify。')}`)
}
