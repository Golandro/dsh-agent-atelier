/**
 * Tests for `scripts/host-surface-diff.mjs`.
 *
 * Every fixture here is SYNTHETIC on purpose. The real check — two host pins
 * against a live object store — depends on a machine having DSH history, which
 * would turn the script suite into an environment test. What the script must get
 * right is the judging: which differences count, and when it must refuse to
 * answer at all (exit 2, never a silent 0).
 *
 * The `test/script/` directory keeps this out of `tsconfig.json` and out of the
 * default vitest run: the module under test is plain `.mjs` with no type
 * declarations, and these suites spawn git/node fixtures that depend on the
 * caller's environment. Run them explicitly with `pnpm run test:script`.
 */
import { describe, expect, it } from 'vitest'

import {
  diffCatalogs,
  discoverCatalog,
  EXIT,
  formatReport,
  main,
  methodName,
  needsAttention,
  normalizeSignature,
  parseArgs,
  parseCatalog,
  resolveRepo,
  scrubbedEnv,
  Undecided,
} from '../../scripts/host-surface-diff.mjs'

/** A minimal catalog in the host's own generated shape. */
function catalog(services, events = []) {
  const serviceEntries = services
    .map(([key, methods]) => {
      const methodEntries = methods
        .map((signature) => `      { signature: ${JSON.stringify(signature)}, description: '', parameters: [] },`)
        .join('\n')
      return `  { key: ${JSON.stringify(key)}, summary: '', description: '', methods: [\n${methodEntries}\n  ] },`
    })
    .join('\n')
  const eventEntries = events
    .map((name) => `  { name: ${JSON.stringify(name)}, mode: 'emit', signature: '()', summary: '', description: '', parameters: [] },`)
    .join('\n')
  return [
    "export interface ServiceApiEntry { key: string }",
    `export const SERVICE_API: readonly ServiceApiEntry[] = [\n${serviceEntries}\n]`,
    `export const EVENT_API: readonly ServiceApiEntry[] = [\n${eventEntries}\n]`,
  ].join('\n\n')
}

describe('parseCatalog', () => {
  it('reads service keys, method names and event names', () => {
    const parsed = parseCatalog(catalog([['tools', ['register(definition: ToolDefinition): () => void']]], ['agent/status']))
    expect([...parsed.services.keys()]).toEqual(['tools'])
    expect([...parsed.services.get('tools').keys()]).toEqual(['register'])
    expect([...parsed.events.keys()]).toEqual(['agent/status'])
  })

  it('refuses a catalog with no SERVICE_API rather than reporting nothing', () => {
    expect(() => parseCatalog('export const OTHER = []')).toThrow(Undecided)
  })
})

describe('normalizeSignature', () => {
  it('strips decorators and modifiers so re-annotation is not a change', () => {
    expect(normalizeSignature("@Remote({ mode: 'stream' }) async *reviewLists(q: string): void")).toBe('*reviewLists(q: string): void')
    expect(normalizeSignature('readonly get(name: string): T')).toBe('get(name: string): T')
  })

  it('names a generator method without its asterisk', () => {
    expect(methodName(normalizeSignature('@Remote() async *reviewLists(q: string): void'))).toBe('reviewLists')
  })

  it('names a generic method without its type parameters', () => {
    expect(methodName(normalizeSignature('register<Details>(kind: ActionCardKind<Details>): () => void'))).toBe('register')
  })
})

describe('diffCatalogs', () => {
  it('reports a removed service', () => {
    const before = parseCatalog(catalog([['tools', ['get(): void']], ['legacy', ['x(): void']]]))
    const after = parseCatalog(catalog([['tools', ['get(): void']]]))
    expect(diffCatalogs(before, after).services.removed).toEqual(['legacy'])
  })

  it('reports a changed signature with both sides', () => {
    const before = parseCatalog(catalog([['tools', ['register(definition: T, options: O = {}): () => void']]]))
    const after = parseCatalog(catalog([['tools', ['register(tool: T): () => void']]]))
    const report = diffCatalogs(before, after)
    expect(report.methods.changed).toEqual([
      { key: 'tools', name: 'register', before: 'register(definition: T, options: O = {}): () => void', after: 'register(tool: T): () => void' },
    ])
  })

  it('treats a decorator-only difference as no change', () => {
    const before = parseCatalog(catalog([['tools', ['get(name: string): T']]]))
    const after = parseCatalog(catalog([['tools', ['@Remote() get(name: string): T']]]))
    expect(diffCatalogs(before, after).methods.changed).toEqual([])
  })

  it('reports a removed event', () => {
    const before = parseCatalog(catalog([], ['agent/status', 'feedback/committed']))
    const after = parseCatalog(catalog([], ['agent/status']))
    expect(diffCatalogs(before, after).events.removed).toEqual(['feedback/committed'])
  })
})

describe('needsAttention', () => {
  it('ignores additions', () => {
    const report = { services: { removed: [], added: ['x'] }, methods: { removed: [], added: ['x.y'], changed: [] }, events: { removed: [], added: ['e'] } }
    expect(needsAttention(report)).toBe(false)
  })

  it('counts removals and signature changes', () => {
    const removed = { services: { removed: ['x'], added: [] }, methods: { removed: [], added: [], changed: [] }, events: { removed: [], added: [] } }
    const changed = { services: { removed: [], added: [] }, methods: { removed: [], added: [], changed: [{}] }, events: { removed: [], added: [] } }
    expect(needsAttention(removed)).toBe(true)
    expect(needsAttention(changed)).toBe(true)
  })
})

describe('parseArgs', () => {
  it('requires both revs', () => {
    expect(() => parseArgs(['--old', 'a'])).toThrow(Undecided)
  })

  it('rejects an unknown flag instead of ignoring it', () => {
    expect(() => parseArgs(['--old', 'a', '--new', 'b', '--bogus'])).toThrow(Undecided)
  })

  it('reads --json as a switch', () => {
    expect(parseArgs(['--old', 'a', '--new', 'b', '--json']).json).toBe(true)
  })
})

describe('scrubbedEnv', () => {
  it('removes the variables that redirect git at another repository', () => {
    const env = scrubbedEnv({ GIT_DIR: '/elsewhere/.git', GIT_WORK_TREE: '/elsewhere', GIT_INDEX_FILE: '/i', PATH: '/bin' })
    expect(env).toEqual({ PATH: '/bin' })
  })
})

describe('formatReport', () => {
  it('shows removals before additions', () => {
    const report = { services: { removed: ['legacy'], added: ['fresh'] }, methods: { removed: [], added: [], changed: [] }, events: { removed: [], added: [] } }
    const text = formatReport(report, { oldRev: 'aaa', newRev: 'bbb', oldCount: 2, newCount: 2 })
    expect(text.indexOf('removed services')).toBeLessThan(text.indexOf('added:'))
  })
})

describe('refusing to answer', () => {
  it('exits 2 when a rev cannot be resolved', () => {
    const errors = []
    const code = main(['--old', 'deadbeef', '--new', 'deadbeef'], { root: process.cwd(), error: (line) => errors.push(line) })
    expect(code).toBe(EXIT.undecided)
    expect(errors.join('\n')).toContain('object deadbeef')
  })

  it('exits 2 on a bad argument, never 0', () => {
    expect(main(['--old', 'a'], { error: () => {} })).toBe(EXIT.undecided)
  })
})
