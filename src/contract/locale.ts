/**
 * Generic shapes of the translation-key contract (spec #94, ruling #92 甲).
 *
 * This file carries **shapes only** — no key union, no dictionary, no import.
 * The key union is fed in by the caller (`keyof typeof zh` in
 * `src/client/locales/zh.ts`), so the dictionary stays the single source of
 * truth and this layer stays a pure mirror: zero imports, zero ambient
 * declarations, nothing a consumer of the published `.d.ts` has to resolve.
 *
 * Parameter-level safety splits by key capability into two call signatures
 * ({@link NoParamKeys} / {@link WithParamKeys}) rather than a variadic tuple:
 * the variadic form reports a wrong key as `TS2554` ("Expected 2 arguments"),
 * which hides the actual mistake (#92 Q4).
 */

/** Template placeholders of one dictionary value: `'刷新失败：{message}'` → `'message'`. */
export type Placeholders<S extends string> =
  S extends `${string}{${infer P}}${infer Rest}` ? P | Placeholders<Rest> : never

/** Keys whose template carries no placeholder: callable with the key alone. */
export type NoParamKeys<K extends string, D extends Record<K, string>> =
  { [X in K]: [Placeholders<D[X] & string>] extends [never] ? X : never }[K]

/** Keys whose template carries at least one placeholder: callable only with params. */
export type WithParamKeys<K extends string, D extends Record<K, string>> =
  { [X in K]: [Placeholders<D[X] & string>] extends [never] ? never : X }[K]

/**
 * The translate seat (the framework-injected `t`), parameterised by the key
 * union `K` and the dictionary type `D`.
 *
 * Two call signatures, one per key capability. The second is generic in the
 * key so the params record stays **per key** — a single
 * `Record<union of every placeholder>` would let one key's parameter name
 * satisfy another key's requirement.
 */
export interface AtelierT<K extends string, D extends Record<K, string>> {
  /** A key whose template has no placeholder. */
  (key: NoParamKeys<K, D>): string
  /** A key with placeholders; every placeholder is a required string param. */
  <X extends WithParamKeys<K, D>>(key: X, params: Record<Placeholders<D[X] & string>, string>): string
}

/**
 * Locale share of the component props: a generic shape for a component `t`
 * prop, retained for compatibility. The connector no longer declares a locale
 * seat (`src/dsh/client/index.ts`): main-bundle copy comes from the global
 * translator runtime (`useTranslator`), while standalone chunks receive `t`
 * through `ChunkTranslator`.
 */
export type PropsLocale<K extends string, D extends Record<K, string>> = {
  /** Translate a key of the declared namespace. */
  readonly t: AtelierT<K, D>
}
