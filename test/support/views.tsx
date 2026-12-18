/** 测试侧的视图元数据与内置视图元素（票 #155）：业务组件全走纯 props，不经宿主 renderer。 */
import { AgentsView, HistoryView, ModelsView, PromptsView } from '../../src/client/features/views.tsx'

import type { AtelierDict, AtelierKey, AtelierT } from '../../src/client/index.ts'
import type { ControlSnapshot } from '../../src/control/index.ts'
import type { AtelierView } from '../../src/dsh/client/slot-contracts.ts'
import type { ReactNode } from 'react'

const noop = (): void => {}

/** 空快照：纯视图只关心 DOM 契约时使用。 */
export const EMPTY_SNAPSHOT: ControlSnapshot = {
  agents: [],
  models: [],
  aliases: [],
  registryLayers: [],
  agentDiagnostics: [],
  aliasDiagnostics: [],
  findings: [],
  assemblies: {},
  scope: { cwd: null, projectRoot: null },
}

/**
 * 用给定译者座位构造四个内置视图的页签元数据（顺序同内置条目）。
 * @param t - 测试译者座位。
 * @returns 四个视图元数据。
 */
export function testViews(t: AtelierT<AtelierKey, AtelierDict>): readonly AtelierView[] {
  return [
    { id: 'agents', label: t('panel.tab.agents') },
    { id: 'models', label: t('panel.tab.models') },
    { id: 'prompts', label: t('panel.tab.prompts') },
    { id: 'history', label: t('panel.tab.history') },
  ]
}

/**
 * 渲染四个内置纯视图（无需宿主 renderer 或上下文）：按 activeViewId 切 hidden。
 * @param activeViewId - 当前视图 id。
 * @returns 四个 tabpanel 根。
 */
export function builtinViews(activeViewId: string): ReactNode {
  return (
    <>
      <AgentsView
        activeViewId={activeViewId}
        snapshot={EMPTY_SNAPSHOT}
        selected={null}
        draftsForAgent={{}}
        dirtyCount={0}
        doc={null}
        docState="idle"
        docError=""
        save={{ status: 'idle' }}
        saveBusy={false}
        advisorOpen={false}
        onToggleAdvisor={noop}
        workspaceTitle=""
        pane={{ listWidth: 300, min: 200, max: 500, onResize: noop, onReset: noop }}
        onSelect={noop}
        onDraftText={noop}
        onSaveBlock={noop}
        onRevertBlock={noop}
        onSaveAll={noop}
        onRevertAll={noop}
        onCancelPlan={noop}
        onConfirmCommit={noop}
        onRetryCompose={noop}
      />
      <ModelsView activeViewId={activeViewId} snapshot={EMPTY_SNAPSHOT} />
      <PromptsView activeViewId={activeViewId} snapshot={EMPTY_SNAPSHOT} />
      <HistoryView activeViewId={activeViewId} plan={null} reports={[]} />
    </>
  )
}
