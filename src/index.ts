/**
 * Compat entry of the bundle. `package.json`'s `main` / `exports` point here,
 * so the install surface stays frozen while the source below it layers into
 * contract / yaml / catalog / resolve / providers / assembly / control / client / dsh (ticket 16). Everything is
 * re-exported from the public layer entries; no implementation lives in this
 * file.
 */
export { AGENT_ASSEMBLY_SERVICE, AGENT_CONTROL_SERVICE, AGENT_PROVIDERS_SERVICE, AGENT_REGISTRY_SERVICE, ALIAS_REGISTRY_SERVICE, POLICY_MANAGERS_SERVICE } from './contract/index.ts'
export { createAgentRegistry, createAgentRegistryService, createAliasRegistryService, inspectAliasRegistry } from './catalog/index.ts'
export {
  createAgentDocPort,
  createControlCore,
  createMemoryControlClient,
  evaluateAgentQuery,
  planDirtyEdits,
} from './control/index.ts'
export { BUNDLED_AGENTS_DIR, apply, applySummon, optionalFileSystem, SUMMON_TOOL_NAME } from './dsh/host/index.ts'
export type { SummonPluginConfig } from './dsh/host/index.ts'
export type { AgentDefinition, AgentRegistry, AliasRegistry } from './contract/index.ts'
export type {
  AgentAssembly,
  AssembleContext,
  AssemblyBreakpoint,
  AssemblyConfig,
  AssemblyLint,
  AssemblyMountInput,
  AssemblyPlan,
  AssemblyRegistration,
  AssemblyScope,
  AssemblySection,
  AssemblySession,
  PromptSection,
  PromptSectionOrderName,
  SystemPrompt,
} from './contract/index.ts'
export type {
  AgentChainReport,
  AgentDocPort,
  AgentListQuery,
  AgentRow,
  ComposedAgentDocument,
  ControlClient,
  ControlClientOptions,
  ControlCore,
  ControlSnapshot,
  DocumentEdit,
  RegistryEdit,
  WritePlan,
  WriteReport,
} from './control/index.ts'
