import { AssistantPane } from '../AssistantPane'
import { assistantDockColumns } from '../assistantWidthBounds'
import { useWorkbenchStore } from '../workbenchStore'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import WorkbenchEditor from './WorkbenchEditor'

type CreationWorkspaceProps = {
  aiCollapsed?: boolean
  agentDockRef?: React.Ref<HTMLDivElement>
}

export default function CreationWorkspace({ aiCollapsed = false, agentDockRef }: CreationWorkspaceProps): JSX.Element {
  const { t } = useTranslation()
  const width = useWorkbenchStore(state => state.editingPanelLayout.assistantWidth)
  // Creation is the source of truth for the script. A blank structural
  // storyboard starter must never redirect a fresh user away from the editor.
  // Storyboard mode is entered when the user opens a storyboard, or when the assistant
  // starts writing one while this page is blank and idle (workbenchDocumentSlice.followAssistant).
  // 创作内容树不住这里：它在左栏「文稿」抽屉里（10-08 外壳重设计），切文稿也可以用编辑器工具条最左的「文稿名 ▾」。
  return (
    <section
      className={cn(
        'workbench-creation relative',
        'w-full h-full min-w-0 min-h-0',
        'bg-nomi-chrome',
        // 行模板必须写（隐式 auto 行会被内容最小高撑过窗口；四个工作区根网格同一条，见 workspaceRootGrid.structure.test.ts）。
        'grid grid-rows-[minmax(0,1fr)]',
      )}
      style={{ gridTemplateColumns: agentDockRef && !aiCollapsed ? assistantDockColumns(width) : 'minmax(0,1fr)' }}
      aria-label={t('creationAi.workspace.aria')}
    >
      <div className="min-w-0 min-h-0 flex flex-col">
        <div className="min-h-0 flex-1" data-creation-surface="source">
          {/* The script remains visible in Creation; a starter row never hides the draft. */}
          <WorkbenchEditor assistantOpen={Boolean(agentDockRef && !aiCollapsed)} />
        </div>
      </div>
      {agentDockRef ? <AssistantPane dockRef={agentDockRef} collapsed={aiCollapsed} /> : null}
    </section>
  )
}
