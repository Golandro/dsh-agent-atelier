/**
 * 票 #95 的类型层验收：六类错误必须在**编译期**报出，且正向对照不报错。
 *
 * 做法是把每个坏输入写成 `test/fixtures/i18n/*.ts` 里的独立模块，用它们自己的
 * tsconfig 编一遍，断言「该文件恰好报出预期错误码」。这些 fixture 被主
 * `tsconfig.json` 排除，所以 `tsc --noEmit` 与 `vitest` 都照常绿。
 *
 * 为什么不用 `@ts-expect-error`：它只能断言「这里报错了」，断不了**错误码**
 * 与**报错文件**。本票要区分的恰恰是错误码（错键 `TS2345`、参数名错 `TS2561`、
 * 英文缺键 `TS1360`、英文多键 `TS2353`、座位缺失 `TS2339`），
 * 而且要证明「报错位置在调用方」。
 */
import { execFileSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TSCONFIG = 'test/fixtures/i18n/tsconfig.json'

interface Diagnostic {
  readonly file: string
  readonly code: string
  readonly message: string
}

/**
 * Compile the probe fixtures once and return their diagnostics.
 *
 * tsc exits non-zero whenever any probe reports — that is the expected state
 * here, so the exit code is ignored and only stdout is parsed.
 */
function compileProbes(): readonly Diagnostic[] {
  let output = ''
  try {
    output = execFileSync(
      process.execPath,
      ['node_modules/typescript/bin/tsc', '-p', TSCONFIG, '--pretty', 'false'],
      { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' },
    )
  } catch (error) {
    const failure = error as { stdout?: string }
    output = failure.stdout ?? ''
  }
  return output
    .split(/\r?\n/)
    .map((line) => /^(test\/fixtures\/i18n\/[\w-]+\.ts)\(\d+,\d+\): error (TS\d+): (.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({ file: match[1] as string, code: match[2] as string, message: match[3] as string }))
}

/**
 * Every probe file the program actually compiled.
 *
 * Parsed from `--listFiles` rather than inferred from diagnostics: a file with
 * no errors never appears in the diagnostic stream, so "no error" and "not
 * compiled" would be indistinguishable — exactly the silent-green failure
 * this suite exists to prevent.
 */
function programFiles(): readonly string[] {
  let output = ''
  try {
    output = execFileSync(
      process.execPath,
      ['node_modules/typescript/bin/tsc', '-p', TSCONFIG, '--listFiles', '--pretty', 'false'],
      { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' },
    )
  } catch (error) {
    const failure = error as { stdout?: string }
    output = failure.stdout ?? ''
  }
  return output
    .split(/\r?\n/)
    .filter((line) => line.includes('test/fixtures/i18n/') && line.endsWith('.ts'))
    .map((line) => line.slice(line.lastIndexOf('/') + 1))
}

const diagnostics = compileProbes()
const compiled = programFiles()

/** 某个探针文件报出的错误码集合（去重排序）。 */
function codesOf(file: string): readonly string[] {
  return [...new Set(diagnostics.filter((d) => d.file.endsWith('/' + file)).map((d) => d.code))].sort()
}

describe('类型层验收：坏输入在编译期报错', () => {
  it('错键 → TS2345（报错位置在调用方）', () => {
    expect(codesOf('wrong-key.ts')).toEqual(['TS2345'])
  })

  it('带占位符的键漏传参数 → TS2345（该键不属于无参族）', () => {
    expect(codesOf('missing-param.ts')).toEqual(['TS2345'])
  })

  it('占位符参数名写错（typo）→ TS2561', () => {
    expect(codesOf('wrong-param-name.ts')).toEqual(['TS2561'])
  })

  it('占位符参数名写错（毫不相近）→ TS2353', () => {
    expect(codesOf('wrong-param-name-far.ts')).toEqual(['TS2353'])
  })

  it('无占位符的键却给了参数 → TS2345', () => {
    expect(codesOf('no-param-key-with-params.ts')).toEqual(['TS2345'])
  })

  it('英文缺键 → TS1360', () => {
    expect(codesOf('en-missing-key.ts')).toEqual(['TS1360'])
  })

  it('英文多键 → TS2353', () => {
    expect(codesOf('en-extra-key.ts')).toEqual(['TS2353'])
  })

  it('不声明 locale 却解构 t → TS2339（座位不在 props 上）', () => {
    expect(codesOf('seat-without-locale.ts')).toEqual(['TS2339'])
  })

  it('组件要求 t 但注册没声明 locale → TS2769（宿主真实注册面报错，不再合成 t）', () => {
    expect(codesOf('seat-component-needs-t.ts')).toEqual(['TS2769'])
  })

  it('不合并 LocaleNamespaceMap：locale 写成 agentAtelier → TS2769', () => {
    expect(codesOf('seat-wrong-namespace.ts')).toEqual(['TS2769'])
  })

  it('声明了 locale 但键域写错 → TS2345', () => {
    expect(codesOf('seat-key-domain.ts')).toEqual(['TS2345'])
  })

  it('AgentControlPageProps 不再有由 locale 座位合成的 t → TS2339', () => {
    expect(codesOf('panel-props-no-t.ts')).toEqual(['TS2339'])
  })
})

describe('诊断键闭集：键必须落在闭集里（票 #98）', () => {
  // 闭集把「错键」与「1:N 族漏 slot」压成同一件事：两者都是「该字面量不在联合里」。
  // TS2820 是 TS2322 的「你是不是想写 X」变体——只要拼写与某个合法键相近就会升级，
  // 所以这里同时接受两种码，断的是**报错存在且位置在字面量上**，不是码的措辞。
  it('闭集外的键 → 编译期报错（错拼 / 漏 slot / 没这个族）', () => {
    expect(codesOf('diag-unknown-key.ts').length).toBeGreaterThan(0)
    for (const code of codesOf('diag-unknown-key.ts')) expect(['TS2322', 'TS2820']).toContain(code)
  })

  it('1:N 族漏写 slot 或 slot 拼错 → 编译期报错', () => {
    expect(codesOf('diag-missing-slot.ts').length).toBeGreaterThan(0)
    for (const code of codesOf('diag-missing-slot.ts')) expect(['TS2322', 'TS2820']).toContain(code)
  })

  it('明确不键化的 code 给了键 → 编译期报错（拼接型消息不可键化）', () => {
    expect(codesOf('diag-never-key.ts').length).toBeGreaterThan(0)
    for (const code of codesOf('diag-never-key.ts')) expect(['TS2322', 'TS2820']).toContain(code)
  })

  it('八处消息类型的合法键 → 零错误（证明闭集不是把所有输入都拒掉）', () => {
    expect(codesOf('diag-ok.ts')).toEqual([])
  })
})

describe('类型层验收：变长元组写法被证伪（设计依据）', () => {
  it('同一句错键，变长元组报 TS2554（参数个数），本仓双重重载报 TS2345（键错）', () => {
    // 这条断言的作用是钉住选型依据：两种写法对同一句错键给出不同诊断，
    // 而 TS2554 会把排查引向「参数少了」。它同时是本仓不用变长元组的回归锁。
    expect(codesOf('variadic-form-misreports.ts')).toEqual(['TS2554'])
    expect(codesOf('wrong-key.ts')).toEqual(['TS2345'])
  })
})

describe('类型层验收：正向对照', () => {
  it('声明 locale 且键域正确 → 零错误（证明探针本身没坏）', () => {
    expect(codesOf('seat-ok.ts')).toEqual([])
  })

  it('宿主真实座位可赋给组件声明的座位类型（宽签名能当 prop 用）', () => {
    expect(codesOf('host-seat-compat.ts')).toEqual([])
  })

  it('每个探针文件都在程序里（防止 include 漂移导致的假绿）', () => {
    const expected = [
      'en-extra-key.ts', 'en-missing-key.ts', 'host-seat-compat.ts', 'missing-param.ts',
      'no-param-key-with-params.ts', 'seat-component-needs-t.ts', 'seat-key-domain.ts', 'seat-ok.ts',
      'seat-without-locale.ts', 'seat-wrong-namespace.ts', 'variadic-form-misreports.ts', 'wrong-key.ts',
      'wrong-param-name-far.ts', 'wrong-param-name.ts',
      'panel-props-no-t.ts',
      'diag-ok.ts', 'diag-unknown-key.ts', 'diag-missing-slot.ts', 'diag-never-key.ts',
      'trans-text-bad-key.ts',
    ]
    expect([...compiled].sort()).toEqual([...expected].sort())
    // 负向探针除了「被编译」还要「真的报错」；正向对照反之。
    const errored = new Set(diagnostics.map((d) => d.file.split('/').pop()))
    for (const file of expected) {
      if (file === 'seat-ok.ts' || file === 'host-seat-compat.ts' || file === 'diag-ok.ts') {
        expect(errored.has(file), file + ' 不该报错').toBe(false)
      } else {
        expect(errored.has(file), file + ' 应报错').toBe(true)
      }
    }
  })
})

describe('类型层验收：TransText 键诊断', () => {
  it('未注册键 → TS2820，保留建议且不展开全部成员', () => {
    const bad = diagnostics.filter((diagnostic) => diagnostic.file.endsWith('/trans-text-bad-key.ts'))
    expect(bad.map((diagnostic) => diagnostic.code)).toEqual(['TS2820'])
    expect(bad[0]?.message).toContain('AtelierKeyUnion')
    expect(bad[0]?.message).toContain('Did you mean')
    expect(bad[0]?.message).toContain('panel.editor.planning')
    expect(bad[0]?.message).not.toContain('more ...')
  })
})
