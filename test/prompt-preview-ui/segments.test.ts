/**
 * UI 侧两个小函数的逐例口径（票 85，票 #99 改口径）。
 *
 * 为什么 UI 侧自带一份：`promptSegmentParts` 住在 `src/assembly/segments.ts`，而
 * 发布 chunk 按 import 矩阵 `CHUNK_ENTRIES` 只能读 `control` 与 `chunk-contracts`
 * ——chunk 读不到装配层。所以 UI 侧只能自带一份判定。
 *
 * 段内块判定仍然与装配侧**真函数**对拍（`promptSegmentParts` 在两边都活着）。
 * 遮蔽文案不一样了：`promptShadowLabel` 是零消费者的服务端副本，票 #99 删掉了它
 * （它那 2 条中文正是裁决 #91 里「删掉即 568」的那 2 条），只剩 chunk 里这份。
 * 所以这里改成**字面量口径**——断言的仍是「opaque 不猜遮蔽者、visible 原样点名」。
 */
import { describe, expect, it } from 'vitest'

import { promptSegmentParts } from '../../src/assembly/index.ts'
import { previewPartsOf, previewShadowText } from '../../src/client/chunks/registry/prompt-preview-model.ts'
import { testT } from '../support/i18n.ts'

import type { PromptSegmentBase, PromptShadow } from '../../src/contract/index.ts'

/** 对拍的段样本：覆盖 0 块 / 1 块 / 2 块 / 多块 / 空文本。 */
const SEGMENTS: readonly PromptSegmentBase[] = [
  { name: 'atelier:model-sys', surface: 'section', text: 'whole text' },
  { name: 'atelier:empty', surface: 'section', text: '' },
  { name: 'tools:single', surface: 'section', text: 'one', parts: [{ name: 'only', text: 'one' }] },
  { name: 'tools:two', surface: 'section', text: 'a\nb', parts: [{ name: 'a', text: 'a' }, { name: 'b', text: 'b' }] },
  {
    name: 'tools:many',
    surface: 'section',
    text: 'x',
    parts: [
      { name: 'x', text: 'x' },
      { name: 'y', text: 'y' },
      { name: 'z', text: 'z' },
    ],
  },
  { name: 'runtime:cwd', surface: 'context', text: 'cwd=/work' },
  { name: 'bash', surface: 'tool', text: 'Run a command.' },
]

const SHADOWS: readonly PromptShadow[] = [
  { visibility: 'opaque' },
  { visibility: 'visible', displaced: 'preset scope' },
  { visibility: 'visible', displaced: '' },
]

describe('段内块判定与装配侧同结果', () => {
  it('每一例的 expandable 与 parts 都一致（含 0 块 / 1 块 / 多块）', () => {
    for (const segment of SEGMENTS) {
      expect(previewPartsOf(segment), segment.name).toEqual(promptSegmentParts(segment))
    }
  })

  it('单块与空表都退回整段文本：内容不丢', () => {
    for (const segment of SEGMENTS) {
      const parts = previewPartsOf(segment)
      if (parts.expandable) continue
      expect(parts.parts).toHaveLength(1)
      expect(parts.parts[0]?.text).toBe(segment.text)
    }
  })
})

describe('遮蔽文案（字面量口径，服务端副本已删）', () => {
  it('三例各说各的：opaque 不猜，visible 原样点名（含空串）', () => {
    expect(SHADOWS.map((shadow) => previewShadowText(testT, shadow))).toEqual([
      '遮蔽关系不可见',
      '遮蔽了同名注册（preset scope）',
      '遮蔽了同名注册（）',
    ])
  })

  it('opaque 永远只说「遮蔽关系不可见」', () => {
    expect(previewShadowText(testT, { visibility: 'opaque' })).toBe('遮蔽关系不可见')
  })
})
