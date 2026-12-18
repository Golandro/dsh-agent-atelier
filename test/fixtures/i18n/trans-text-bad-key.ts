/**
 * 未注册键的编译期诊断：保留 TS 的近似键建议，
 * 同时把 620 多个合法键收成一个可读的别名，不再摊开成员列表。
 */
import type { BoundTransTextProps } from '../../../src/client/ui-react/trans-text.tsx'

export const bad: BoundTransTextProps<'panel.editor.plann'> = { k: 'panel.editor.plann' }
