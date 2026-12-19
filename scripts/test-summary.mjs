#!/usr/bin/env node
/**
 * Run Vitest for `pnpm run check` and keep success output to one summary line.
 *
 * Passing per-file output and test console output stay buffered; a failing run
 * prints the complete captured log to stderr with the original exit code.
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const extra = process.argv.slice(2)

const result = spawnSync(
  process.execPath,
  [vitest, 'run', '--reporter=minimal', ...extra],
  { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } },
)

const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
if (result.error !== undefined || result.status !== 0) {
  if (result.error !== undefined) process.stderr.write(`test-summary: ${result.error.message}\n`)
  if (output !== '') process.stderr.write(output)
  process.exit(result.status === null || result.status === undefined ? 1 : result.status)
}

const clean = (line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim().replace(/\s+/g, ' ')
const summary = output
  .split('\n')
  .map(clean)
  .filter((line) => /^(Test Files|Tests)\s/.test(line))
process.stdout.write(summary.length > 0 ? `vitest: ${summary.join(' · ')}\n` : 'vitest: passed\n')
