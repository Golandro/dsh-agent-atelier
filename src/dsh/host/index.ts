/**
 * Public entry of the dsh/host layer: the host plugin entries plus the two
 * structural host reads they are built on. This is the only layer allowed to
 * know `@deepseek-ai/cordis` (type-only for now; a runtime `Service` base is
 * P2). The all-in-one `apply` is the compatibility entry; the bundle patch
 * mounts `./core`, `./providers/fs`, `./assembly` (ticket 04), and the
 * bare-name `ui-host` row (ticket 12 adds the last one because the client
 * scanner ignores subpath rows).
 */
export { apply } from './plugin.ts'
export type { AgentManagerPluginConfig } from './plugin.ts'
export { applyCore, optionalSelectionPolicy } from './core.ts'
export { applyAssembly, PROMPT_LEDGER_SERVICE } from './assembly.ts'
export { applySummon, DEFAULT_NATIVE_SUBAGENT_TOOLS, SUMMON_TOOL_NAME } from './summon.ts'
export type { SummonPluginConfig } from './summon.ts'
export { mountFailureLedger } from './failures.ts'
export type { FailureLedgerOptions } from './failures.ts'
export type { AssemblyPluginConfig } from './assembly.ts'
export { applyProviders, BUNDLED_AGENTS_DIR, PROJECT_AGENTS_RANK, PROJECT_DSH_RANK, USER_AGENTS_RANK, USER_DSH_RANK, BUNDLED_AGENT_RANK, inject as providerRowInject } from './providers.ts'
export { applyUiHost, handleControlRequest } from './ui-host.ts'
export type { HostWebServer } from './ui-host.ts'
export { createPromptPreview } from './prompt-preview.ts'
export type { PromptPreview, PromptPreviewRequest } from './prompt-preview.ts'
export { AGENT_LIVE_AGENTS_SERVICE, createLiveAgents } from './live-agents.ts'
export type { HostLiveAgent, HostModelSelection, LiveAgents } from './live-agents.ts'
export { AGENT_SUMMON_HEALTH_SERVICE, createSummonHealth } from './summon-health.ts'
export type { SummonHealth, SummonMaskFailure } from './summon-health.ts'
export {
  CLIENT_MARKER_HEADER,
  CLIENT_MARKER_VALUE,
  CONTROL_BASE_PATH,
  CONTROL_PREFIX_ROUTE_PATHS,
  CONTROL_ROUTE_PATHS,
  MAX_BODY_BYTES,
  MAX_EDITS,
  dispatchControlRequest,
} from './wire.ts'
export type { ControlDispatchInput, ControlDispatchResult } from './wire.ts'
export { optionalFileSystem } from './fs.ts'
