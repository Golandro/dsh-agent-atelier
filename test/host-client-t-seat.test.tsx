// @vitest-environment jsdom
/**
 * #115: the `T` seat contract, proven through the production renderer.
 *
 * `createTransText(t)` caches its bound component **by the `t` reference**; the
 * host mints a NEW `t` per locale revision, so the cache misses and the leaf
 * text re-renders. Until now that contract was backed only by a stub-seat unit
 * test (`test/trans-text.test.tsx`, which swaps `testT` → `testTEn` by hand).
 * This suite drives the real `SlotRegistry` + `createSlotRenderer` +
 * `LocaleRuntime`, so the whole chain is executable:
 *
 *     locale.setLocale('en') → host mints a new `t` → `T` re-binds → copy changes
 *
 * ## The two ownership paths
 *
 * The renderer composes a locale seat differently for an ordinary slot entry and
 * for a Factory occurrence, and a regression in either path is a real product
 * regression. Both are covered here:
 *
 * - **slot entry**: registered under a `locale:` declaration; the renderer hands
 *   `t` to the component as a prop.
 * - **Factory occurrence**: the definition is registered with `locale:`, and the
 *   component reaches it through `renderFactorySlot` — the same call a production
 *   frame makes for a Factory it declared.
 *
 * ## What is deliberately NOT asserted
 *
 * The `WeakMap` cache identity, the number of re-binds, and the component type's
 * identity. Those are implementation details of `T`, already pinned by its own
 * unit test; the only observable here is the rendered text.
 */
import { act, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'

import { createTransText } from '../src/client/ui-react/trans-text.tsx'
import { hostRequire, installSlotBenchRuntime } from './support/client-host.ts'

import type { ComponentType, ReactNode } from 'react'

/** The atelier namespace the dictionaries register under (#87). */
const NS = 'agentAtelier'

/** A minimal bilingual dictionary over the real seat keys. */
const ZH = { 'seat.hello': '你好，工坊', 'seat.count': '{count} 个智能体' }
const EN = { 'seat.hello': 'Hello, atelier', 'seat.count': '{count} agents' }

/** The `t` seat the renderer hands a locale-declaring entry. */
type SeatTranslator = (key: string, params?: Record<string, string>) => string

/** The slice of `LocaleRuntime` this suite drives. */
interface LocaleFace {
  setLocale(locale: string): void
  register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void
}

/** The renderer capabilities a slot component receives, as this suite uses them. */
interface RenderSeats {
  renderFactorySlot(name: string, input: object): ReactNode
}

/** One rendered slot's local view. */
interface SlotView {
  readonly container: HTMLElement
}

/** The slice of `SlotTestRuntime` this suite drives. */
interface Bench {
  readonly ctx: { provide(name: string, value: unknown): void }
  readonly slots: {
    installLocale(locale: unknown): void
    register(options: Record<string, unknown>, component: unknown): () => void
    registerFactory(options: Record<string, unknown>, component: unknown): () => void
  }
  declare(children: Record<string, unknown>): Promise<void>
  renderSlot(key: string, owner: object): SlotView
  dispose(): Promise<void>
}

/**
 * The Factory's own entry component: it renders a FIXED key, so the only way
 * the text can change is a new `t` reaching this component.
 */
function FactoryBody({ t }: { readonly t: SeatTranslator }): ReactNode {
  const T = createTransText(t)
  return <T k="seat.hello" as="b" />
}

afterEach(cleanup)

/**
 * Mount the bench with the atelier namespace registered.
 *
 * The starting language is pinned explicitly: a fresh `LocaleRuntime` with no
 * stored preference opens in whatever `navigator.language` reports, and jsdom
 * reports the runner's own `en-US`.
 */
async function mountBench(): Promise<{ readonly bench: Bench; readonly locale: LocaleFace }> {
  await installSlotBenchRuntime()
  const { SlotTestRuntime } = (await import('@deepseek-ai/dsh-client-test-runtime')) as {
    SlotTestRuntime: { create(): Promise<Bench> }
  }
  const { LocaleRuntime } = hostRequire('@deepseek-ai/dsh-client-locale') as {
    LocaleRuntime: new (ctx: unknown) => LocaleFace
  }

  const bench = await SlotTestRuntime.create()
  onTestFinished(() => bench.dispose())

  const locale = new LocaleRuntime(bench.ctx)
  bench.ctx.provide('locale', locale)
  locale.register(NS, { zh: ZH, en: EN })
  locale.setLocale('zh')
  bench.slots.installLocale(locale)
  return { bench, locale }
}

/** Read the rendered copy under one `[data-path]` anchor. */
function copyUnder(container: HTMLElement, path: string): string {
  return container.querySelector(`[data-path="${path}"]`)?.textContent ?? ''
}

describe('T 的译者座位契约（经生产渲染器）', () => {
  it('语言切换后，普通 slot 座位上的 T 换成新 t 并渲染新文案', async () => {
    const { bench, locale } = await mountBench()

    await bench.declare({ 'seat.slot': { kind: 'single', scope: 'root' } })
    bench.slots.register(
      { name: 'seat.slot', locale: NS },
      ({ t }: { readonly t: SeatTranslator }) => {
        const T = createTransText(t)
        return (
          <div data-path="slot">
            <T k="seat.hello" as="p" />
          </div>
        )
      },
    )

    const view = bench.renderSlot('seat.slot', {})
    expect(copyUnder(view.container, 'slot')).toContain('你好，工坊')

    // `setLocale` is what the host does when the user picks a language: it mints
    // a new revision, hence a new `t`. Wrapped in `act` because the renderer
    // subscribes to the revision through `useSyncExternalStore`.
    act(() => { locale.setLocale('en') })

    expect(copyUnder(view.container, 'slot')).toContain('Hello, atelier')
    expect(copyUnder(view.container, 'slot')).not.toContain('你好，工坊')
  })

  it('语言切换后，Factory 座位上的 T 同样换型并渲染新文案', async () => {
    const { bench, locale } = await mountBench()

    // A Factory claims no child slots of its own here; it renders a fixed key.
    bench.slots.registerFactory(
      { name: 'seat.factory', scope: 'root', locale: NS, children: {} },
      FactoryBody as unknown as ComponentType,
    )

    await bench.declare({ 'seat.factory.host': { kind: 'single', scope: 'root' } })
    // The host slot is what a production frame would be: it renders the Factory
    // occurrence through `renderFactorySlot`, which is the call that composes the
    // Factory's own locale seat.
    bench.slots.register(
      { name: 'seat.factory.host' },
      (props: RenderSeats) => (
        <div data-path="factory">{props.renderFactorySlot('seat.factory', {})}</div>
      ),
    )

    const view = bench.renderSlot('seat.factory.host', {})
    expect(copyUnder(view.container, 'factory')).toContain('你好，工坊')

    act(() => { locale.setLocale('en') })

    expect(copyUnder(view.container, 'factory')).toContain('Hello, atelier')
    expect(copyUnder(view.container, 'factory')).not.toContain('你好，工坊')
  })

  it('带参键的占位符由新 t 重新求值，不只是换模板', async () => {
    // A second axis: the seat must re-resolve PARAMS through the new `t`, not
    // just swap the template string. A stale bound component would keep
    // rendering the previous language's placeholder substitution.
    const { bench, locale } = await mountBench()

    await bench.declare({ 'seat.count': { kind: 'single', scope: 'root' } })
    bench.slots.register(
      { name: 'seat.count', locale: NS },
      ({ t }: { readonly t: SeatTranslator }) => {
        const T = createTransText(t)
        return (
          <div data-path="count">
            <T k="seat.count" params={{ count: '3' }} />
          </div>
        )
      },
    )

    const view = bench.renderSlot('seat.count', {})
    expect(copyUnder(view.container, 'count')).toBe('3 个智能体')

    act(() => { locale.setLocale('en') })

    expect(copyUnder(view.container, 'count')).toBe('3 agents')
  })

  it('同一语言下重复渲染不换文案，也不回退到键名', async () => {
    // The seat must be STABLE within one revision: a render that swapped the
    // binding on every pass would still "work" in the tests above while
    // remounting the leaf on every parent update. Re-rendering with the same
    // owner props must leave the copy untouched.
    const { bench } = await mountBench()

    await bench.declare({ 'seat.stable': { kind: 'single', scope: 'root' } })
    bench.slots.register(
      { name: 'seat.stable', locale: NS },
      ({ t }: { readonly t: SeatTranslator }) => {
        const T = createTransText(t)
        return (
          <div data-path="stable">
            <T k="seat.hello" as="p" />
          </div>
        )
      },
    )

    const view = bench.renderSlot('seat.stable', {})
    const before = copyUnder(view.container, 'stable')
    expect(before).toContain('你好，工坊')

    // A same-locale re-render: the view renders again, the revision does not move.
    act(() => { bench.renderSlot('seat.stable', {}) })

    expect(copyUnder(view.container, 'stable')).toBe(before)
    // An unregistered key would render as the key itself (the host's contract).
    expect(copyUnder(view.container, 'stable')).not.toContain('seat.hello')
  })
})
