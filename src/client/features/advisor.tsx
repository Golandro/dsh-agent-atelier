/**
 * 顾问面板入口（票 05，Q2 裁决的最小口径，从 prototype AdvisorPanel/model/fixtures 移植）：
 * ① snapshot.findings 按家族分组呈现（分组映射写死，不做二次合并）
 * ② 通道表与断点推演改为渲染 `snapshot.assemblies` 的规划器输出（票 04）：
 *    节序、变维度、断点与 lint 全部来自服务端规划，客户端不做第二次推导
 * ③ S5 别名重映射即时影响预览：合并快照即生效面（按层首次出现即胜，同名最多一份），
 *    面板不再按层重算；注册表写属票 14，此处不做任何写操作。
 * ④ fork 断点知识库 + 顺序反模式（静态条目）
 * ⑤ requiredTools/skills 声明清单（wire 契约没有已知工具/技能集，不自行核验）
 *
 * 诊断非阻挡：发现是解读与建议，不是门禁。这里只做「对快照数据的视图级派生」，
 * 不重新实现 compose/resolve/写路径（别名→条目的命中直接取合并快照的首次出现条目）。
 *
 * 票 #217：入口只做容器——局部状态与派生收进 `use-advisor-panel.ts` / `advisor-model.ts`，
 * 渲染分区在 `advisor-parts.tsx` 的纯 props 视图里。知识库分区的字面语法代码块
 * （`sysPrompt` 等有意不译的语法 token）留在本文件，守住 ui-copy 的既有基线。
 *
 * 票 #157：标签换成宿主 `Tag`、按钮换成宿主 `Button`；原生 `<select>` 与表格布局保留。
 */
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useTranslator } from '../ui-react/translator-runtime.tsx'
import { AdvisorPanelView } from './advisor-parts.tsx'
import { useAdvisorPanel } from './use-advisor-panel.ts'

import type { ReactNode } from 'react'
import type { AdvisorPanelProps } from './advisor-model.ts'

export type { AdvisorPanelProps } from './advisor-model.ts'

export function AdvisorPanel(props: AdvisorPanelProps): ReactNode {
  const panel = useAdvisorPanel(props)
  return <AdvisorPanelView {...props} {...panel} knowledgeBase={<AdvisorKnowledgeBase />} />
}

/** ④ fork 断点知识库（静态条目）。 */
function AdvisorKnowledgeBase(): ReactNode {
  const { t, T } = useTranslator()
  return (
    <section className="advisor-sec">
      <h4>
        {t('advisor.kb.title')}
        {' '}
        <T k="advisor.kb.subtitle" className="dim" />
      </h4>
      <div className="card kb-card">
        <p>
          <T k="advisor.kb.forkTitle" as="b" />
          {t('advisor.kb.forkInherits')}
          <T k="advisor.kb.prefixHistory" as="b" />
          {t('advisor.kb.forkReplay')}
          <T k="advisor.kb.regenerated" as="b" />
          {t('advisor.kb.forkBreak')}
        </p>
        <T k="advisor.kb.forkNote" as="p" />
      </div>

      <h4>
        {t('advisor.kb.antiPattern')}
        {' '}
        <T k="advisor.kb.antiPatternSubtitle" className="dim" />
      </h4>
      <div className="card kb-card">
        <p>
          <Tag tone="danger">{t('advisor.kb.antiTag')}</Tag>
          {' '}
          {t('advisor.kb.antiExample')}
        </p>
        <p>
          <Tag tone="success">{t('advisor.kb.recommendedTag')}</Tag>
          {' '}
          {t('advisor.kb.recommended')}
        </p>
        {/* 下面四个 <code> 里的是**字面语法**（字段名与模板占位符语法），不键化：
            把 `sysPrompt` 或 `{{provider}}` 译成别的词就是错的。它们仍留在守卫基线里，
            是「有意不译」而非漏译（票 #102 的落地评论有记录）。 */}
        <p>
          <T k="advisor.kb.interpolation" as="b" />
          {t('advisor.kb.modelEntry')}
          {' '}
          <code>sysPrompt</code>
          {' '}
          {t('advisor.kb.substitutes')}
          {' '}
          <code>{'{{provider}}'}</code>
          {' / '}
          <code>{'{{model}}'}</code>
          {t('advisor.kb.others')}
          {' '}
          <code>{'{{...}}'}</code>
          {' '}
          {t('advisor.kb.with')}
          {' '}
          <code>{'interpolate: false'}</code>
          {t('advisor.kb.literalTail')}
        </p>
      </div>

      <h4>
        {t('advisor.kb.nativeTitle')}
        {' '}
        <T k="advisor.kb.nativeSubtitle" className="dim" />
      </h4>
      <div className="card kb-card">
        <T k="advisor.kb.nativeNote" as="p" />
      </div>
    </section>
  )
}
