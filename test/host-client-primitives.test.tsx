// @vitest-environment jsdom
/**
 * #151（核实结果 C-1）：测试宿主桩**真实加载**宿主原语，不再用桩顶替。
 *
 * `ui-primitives` 的 `lib/client.js` 在同一个文件里注册 5 个模块——入口，加上
 * `client.rolldown-runtime.js` / `client.typescript.js` / `client.shellscript.js` /
 * `client.json.js` 四个内联 chunk。宿主加载器把包内 chunk 登记为
 * `<模块 id>/<chunk 文件名>`；`test/support/client-host.ts` 的 shim 曾按 `id` 存
 * factory，五个模块互相覆盖，入口里的 `require('./client.json.js')` 落空——
 * `PRIMITIVE_STUBS` 就是为绕开这个 bug 才存在的。
 *
 * 这条用例守的是传输层事实，不是任何被测行为：经 shim 取到的 `ui-primitives` 必须
 * 是真实物化的那个（后续把控件换成宿主原语的用例都靠它在 jsdom 里可渲染）。断言的
 * 导出名来自 #151 复验清单（九项替换目标与四个字符图标），不取导出总数——那是
 * 宿主版本的事实，不是本仓的契约。
 */
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'
import { hostRequire, installSlotBenchRuntime } from './support/client-host.ts'

import type { ComponentType } from 'react'

/** 宿主平台模块的两个说明符写法；宿主加载器把它们归一到同一个模块表条目。 */
const BARE = '@deepseek-ai/dsh-client-ui-primitives'
const CLIENT = `${BARE}/client`

/** 四个字符图标（#151 复验清单）；控件的渲染断言直接点名。 */
const ICONS = [
  'IconRefreshOutlineRegular',
  'IconCloseOutlineRegular',
  'IconChevronDownOutlineRegular',
  'IconCheckOutlineRegular',
] as const

beforeAll(async () => {
  await installSlotBenchRuntime()
})

describe('测试宿主桩真实加载宿主原语', () => {
  it('bare 与 /client 两个说明符归一到同一个模块实例', () => {
    expect(hostRequire(CLIENT)).toBe(hostRequire(BARE))
  })

  it('Button / Checkbox / PathLabel / SegmentedTabs 能真实渲染', () => {
    const primitives = hostRequire(BARE) as Record<string, (props: never) => unknown>
    // 期望取自宿主声明：Button 渲染原生 button；Checkbox 带 label；PathLabel 拆出文件名；
    // SegmentedTabs 只渲染 tablist，面板归调用方。
    const button = renderToStaticMarkup(<primitives.Button>保存</primitives.Button>)
    expect(button).toContain('<button')
    expect(button).toContain('保存')

    const checkbox = renderToStaticMarkup(<primitives.Checkbox checked onChange={() => {}} label="启用" />)
    expect(checkbox).toContain('type="checkbox"')
    expect(checkbox).toContain('启用')

    const pathLabel = renderToStaticMarkup(<primitives.PathLabel path="/home/me/agent.md" />)
    expect(pathLabel).toContain('agent.md')

    const tabs = renderToStaticMarkup(
      <primitives.SegmentedTabs
        label="视图"
        value="agents"
        onChange={() => {}}
        items={[
          { value: 'agents', label: '智能体', id: 'tab-agents', panelId: 'panel-view-agents' },
          { value: 'models', label: '模型', id: 'tab-models', panelId: 'panel-view-models' },
        ]}
      />,
    )
    expect(tabs).toContain('role="tablist"')
    expect(tabs.match(/role="tab"/g)?.length).toBe(2)
    expect(tabs).toContain('智能体')
    expect(tabs).toContain('模型')
  })

  it('四个字符图标渲染成 svg', () => {
    const primitives = hostRequire(BARE) as Record<string, ComponentType<Record<string, never>>>
    for (const name of ICONS) {
      const icon = renderToStaticMarkup(React.createElement(primitives[name]!))
      expect(icon, name).toContain('<svg')
    }
  })
})
