/**
 * Dictionary barrel and the one registration site (spec #94, ticket #95).
 *
 * Registration uses the host's **three-argument** `register(namespace, locale,
 * dict)` once per language: the typed two-argument form needs the namespace
 * merged into the host's `LocaleNamespaceMap`, which the structural-mirror
 * route deliberately does not do (#92 甲) — there the namespace parameter
 * degenerates to `never` (`TS2345`). The zh+en balance is held by `en.ts`'s
 * `as const satisfies` instead of by the host.
 */
import en from './en.ts'
import zh from './zh.ts'

import type { AtelierT } from '../../contract/index.ts'

export { default as en } from './en.ts'
export { default as zh } from './zh.ts'
export type { AtelierT, NoParamKeys, Placeholders, WithParamKeys } from '../../contract/index.ts'

/**
 * Every UI key the atelier ships (derived from the Chinese dictionary, the
 * single key truth; never hand-maintained).
 */
export type AtelierKey = keyof typeof zh

/**
 * The dictionary type handed to the translator seat: the `as const` literal
 * object, **not** `Record<AtelierKey, string>`.
 *
 * The widening matters: placeholder extraction (`Placeholders`) reads the
 * template literal type of each value, and `string` has none — a widened
 * dictionary would silently collapse every key into the no-parameter family
 * and make the parameter overload unreachable.
 */
export type AtelierDict = typeof zh


/** The single namespace every atelier dictionary registers under (#87). */
export const ATELIER_NS = 'agentAtelier'

/** Locale snapshot slice the translator runtime reads (host carries active / locales too). */
export interface AtelierLocaleSnapshot {
  /** Monotonic change counter bumped on every active-locale or dictionary change. */
  readonly revision: number
}

/**
 * The slice of the host `ctx.locale` service this bundle uses, structurally
 * mirrored so no layer imports a host package (import matrix, ADR-0003).
 *
 * `bind` is declared with the typed seat: the host returns an untyped
 * `Translate` that accepts any string key, which structurally satisfies this
 * narrower seat — the widening lives here, once.
 */
export interface AtelierLocaleFace {
  /** Register one locale's dictionary under a namespace (host three-argument form). */
  register(namespace: string, locale: string, dict: Readonly<Record<string, string>>): () => void
  /** Bind a namespace to a translate seat that reads the active locale at call time. */
  bind(namespace: string): AtelierT<AtelierKey, AtelierDict>
  /** Read the current immutable locale snapshot (stable reference between changes). */
  getSnapshot(): AtelierLocaleSnapshot
  /** Subscribe to locale snapshot changes; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void
}

/**
 * Register both baselines of the atelier namespace.
 * @param locale - the host locale service.
 * @returns the disposers of both registrations.
 */
export function registerAtelierLocales(locale: AtelierLocaleFace): readonly (() => void)[] {
  return [
    locale.register(ATELIER_NS, 'zh', zh),
    locale.register(ATELIER_NS, 'en', en),
  ]
}

/**
 * The typed seat of this bundle's namespace — used where props cannot carry
 * `t` (the sidebar row label thunk, which the host re-reads on every locale
 * change).
 * @param locale - the host locale service.
 * @returns the translate seat.
 */
export function atelierTranslator(locale: AtelierLocaleFace): AtelierT<AtelierKey, AtelierDict> {
  return locale.bind(ATELIER_NS)
}
