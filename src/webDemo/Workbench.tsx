import { useEffect, type MouseEventHandler } from 'react'
import { ConfirmDialogHost } from '../design'
import { NomiAppProviders } from '../NomiAppProviders'
import { NomiColorSchemeProvider } from '../theme/NomiColorSchemeProvider'
import WorkbenchShell from '../workbench/WorkbenchShell'
import GenerationCanvas from '../workbench/generationCanvas/components/GenerationCanvas'
import { useComposerResidentData } from '../workbench/generationCanvas/nodes/composerResidentData'
import { projectId } from './sample'
import type { BlockedAction } from './tour'

export function Workbench({ title, block, ready, captureClick }: {
  captureClick: MouseEventHandler
  title: string
  block: (action: BlockedAction) => void
  ready: () => void
}) {
  useComposerResidentData()
  useEffect(ready, [ready])
  return (
    <NomiColorSchemeProvider>
      <NomiAppProviders>
        <div onClickCapture={captureClick} className="h-screen w-screen overflow-hidden">
          <WorkbenchShell
            projectId={projectId}
            projectName={title}
            generation={<GenerationCanvas />}
            onBackToLibrary={() => block('project')}
            onNewProject={() => block('project')}
            onOpenSettings={() => block('settings')}
          />
          <ConfirmDialogHost />
        </div>
      </NomiAppProviders>
    </NomiColorSchemeProvider>
  )
}
