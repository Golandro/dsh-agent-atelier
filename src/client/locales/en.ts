/**
 * English dictionary.
 *
 * The host's bilingual-baseline check only exists on the typed two-argument
 * `register`, which degenerates to `never` without merging the host's
 * `LocaleNamespaceMap` (#92 甲). Registration therefore goes through the
 * untyped three-argument form, and **this file is where the zh+en balance is
 * enforced**: a missing key is `TS1360`, an extra key is `TS2353`.
 */
import type { AtelierKey } from './zh.ts'

export const en = {
  'panel.title': 'Agent Atelier',
  'panel.tabs.label': 'Agent Atelier views',
  'panel.tab.agents': 'Agents',
  'panel.tab.models': 'Model links',
  'panel.tab.prompts': 'System prompts',
  'panel.tab.history': 'History',
  'panel.refresh.label': 'Refresh registry',
  'panel.refresh.hint': 'Refresh registry (invalidate)',
  'panel.refresh.busy': 'Refreshing…',
  'panel.refresh.failed': 'Refresh failed: {message}',
  'panel.placeholder.title': 'Select an agent on the left to start editing.',
  'panel.placeholder.hint': 'Drafts are kept per agent; closing the editor does not discard unsaved changes.',
  'panel.advisor.open': 'Advisor panel',
  'panel.advisor.close': 'Hide advisor panel',
  'shell.loading': 'Loading agents…',
  'shell.retry': 'Retry',
  'shell.snapshot.failed': 'Snapshot failed to load: {message}',
} as const satisfies Record<AtelierKey, string>
