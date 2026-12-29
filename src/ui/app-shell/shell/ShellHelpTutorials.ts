import React from 'react'
import type { TFunction } from 'i18next'
import firstAdThumb from '../../../workbench/ai/v4/assets/first-ad.webp'
import eggThumb from '../../../workbench/creation/assets/egg.jpg'
import timerThumb from '../../../workbench/creation/assets/timer.jpg'
import callThumb from '../../../workbench/generationCanvas/assets/call.jpg'
import personThumb from '../../../workbench/generationCanvas/assets/person.jpg'
import waitThumb from '../../../workbench/generationCanvas/assets/wait.jpg'
import { logRendererError } from '../../../desktop/rendererLog'
import { createLocalProject } from '../../../workbench/library/localProjectStore'
import { withProjectAction } from '../../../workbench/project/projectCanvasReadSurface'
import { projectOperationFailureText, type UserText } from '../../../workbench/project/projectOperationFailureText'
import { useWorkbenchStore, type WorkspaceMode } from '../../../workbench/workbenchStore'

export const NOMI_OPEN_HELP_TUTORIAL_EVENT = 'nomi-open-help-tutorial'

export type HelpTutorialId =
  | 'first-film'
  | 'cut-film'
  | 'remake-film'
  | 'change-area'
  | 'same-person'
  | 'make-move'

export type HelpTutorialEntry = Readonly<{
  id: HelpTutorialId
  labelKey:
    | 'appShell.help.tutorials.firstFilm'
    | 'appShell.help.tutorials.cutFilm'
    | 'appShell.help.tutorials.remakeFilm'
    | 'appShell.help.tutorials.changeArea'
    | 'appShell.help.tutorials.samePerson'
    | 'appShell.help.tutorials.makeMove'
  thumb: string
  target:
    | { kind: 'first-film' }
    | { kind: 'editing'; example: 'cut' }
    | { kind: 'canvas'; example: 'cuts' | 'fix' | 'same' | 'move' }
}>

/** 右上问号「再看一遍」六条真画面教程（单一来源：展示顺序、缩略图、文案键、落地示例全在此处定义）。 */
export const HELP_TUTORIALS: readonly HelpTutorialEntry[] = [
  { id: 'first-film', labelKey: 'appShell.help.tutorials.firstFilm', thumb: firstAdThumb, target: { kind: 'first-film' } },
  { id: 'cut-film', labelKey: 'appShell.help.tutorials.cutFilm', thumb: timerThumb, target: { kind: 'editing', example: 'cut' } },
  { id: 'remake-film', labelKey: 'appShell.help.tutorials.remakeFilm', thumb: personThumb, target: { kind: 'canvas', example: 'cuts' } },
  { id: 'change-area', labelKey: 'appShell.help.tutorials.changeArea', thumb: callThumb, target: { kind: 'canvas', example: 'fix' } },
  { id: 'same-person', labelKey: 'appShell.help.tutorials.samePerson', thumb: waitThumb, target: { kind: 'canvas', example: 'same' } },
  { id: 'make-move', labelKey: 'appShell.help.tutorials.makeMove', thumb: eggThumb, target: { kind: 'canvas', example: 'move' } },
] as const

export function findHelpTutorial(id: HelpTutorialId): HelpTutorialEntry {
  return HELP_TUTORIALS.find((entry) => entry.id === id) ?? HELP_TUTORIALS[0]
}

export function dispatchOpenHelpTutorial(tutorialId: HelpTutorialId): void {
  window.dispatchEvent(new CustomEvent<{ tutorialId: HelpTutorialId }>(NOMI_OPEN_HELP_TUTORIAL_EVENT, { detail: { tutorialId } }))
}

export function helpShortcutsContextKey(
  workspaceMode: WorkspaceMode | null,
): 'appShell.help.surfaceEditing' | 'appShell.help.surfaceCanvas' | null {
  if (workspaceMode === 'preview') return 'appShell.help.surfaceEditing'
  if (workspaceMode === 'generation') return 'appShell.help.surfaceCanvas'
  return null
}

async function applyEditingTutorialOnActiveProject(
  editingExample: 'cut',
  expectedProjectId: string | null,
  t: TFunction,
): Promise<void> {
  await withProjectAction(async (project) => {
    if (expectedProjectId && project.binding.projectId !== expectedProjectId) return
    const { applyEditingExample } = await import('../../../workbench/preview/applyEditingExample')
    await applyEditingExample(editingExample, project, () => true, t)
  })
}

async function applyCanvasTutorialOnActiveProject(
  canvasExample: 'cuts' | 'fix' | 'same' | 'move',
  expectedProjectId: string | null,
  t: TFunction,
): Promise<void> {
  await withProjectAction(async (project) => {
    if (expectedProjectId && project.binding.projectId !== expectedProjectId) return
    const [{ applyCanvasExample }, { prepareCanvasExample }] = await Promise.all([
      import('../../../workbench/generationCanvas/components/applyCanvasExample'),
      import('../../../workbench/generationCanvas/components/canvasExampleAssets'),
    ])
    const prepared = await prepareCanvasExample(canvasExample, project, () => true, t)
    if (prepared) applyCanvasExample(prepared, { x: 240, y: 180 })
  })
}

/**
 * 执行右上问号「再看一遍」里的六条真实交互教程（零花费，不覆盖已有项目内容）：
 * - 第一条复用既有「冬禾护手霜」首片入口；
 * - 其余五条优先落到当前空白剪辑/画布，当前已有内容或在项目库时新建示例项目打开后再落地。
 */
export async function executeHelpTutorial(
  tutorialId: HelpTutorialId,
  host: {
    inProject: boolean
    openFirstFilm: () => void
    createAndOpenProject: (spec: { workspaceMode: WorkspaceMode; project: () => Promise<string> }) => Promise<{ projectId: string; opened: boolean }>
    createProject: (name: string) => Promise<string>
    setWorkspaceMode: (mode: WorkspaceMode) => void
    setActiveCategoryId: (categoryId: string) => void
    t: TFunction
  },
): Promise<void> {
  const entry = findHelpTutorial(tutorialId)
  const { target } = entry
  if (target.kind === 'first-film') {
    host.openFirstFilm()
    return
  }
  if (target.kind === 'editing') {
    const editingExample = target.example
    const { timelineStillEmpty } = await import('../../../workbench/preview/applyEditingExample')
    let expectedProjectId: string | null = null
    if (host.inProject && timelineStillEmpty()) {
      host.setWorkspaceMode('preview')
    } else {
      const outcome = await host.createAndOpenProject({
        workspaceMode: 'preview',
        project: () => host.createProject(host.t(entry.labelKey)),
      })
      if (!outcome.opened) return
      expectedProjectId = outcome.projectId
    }
    await applyEditingTutorialOnActiveProject(editingExample, expectedProjectId, host.t)
    return
  }
  const canvasExample = target.example
  const { canvasStillEmpty } = await import('../../../workbench/generationCanvas/components/applyCanvasExample')
  let expectedProjectId: string | null = null
  if (host.inProject && canvasStillEmpty()) {
    host.setWorkspaceMode('generation')
    host.setActiveCategoryId('shots')
  } else {
    const outcome = await host.createAndOpenProject({
      workspaceMode: 'generation',
      project: () => host.createProject(host.t(entry.labelKey)),
    })
    if (!outcome.opened) return
    expectedProjectId = outcome.projectId
    host.setActiveCategoryId('shots')
  }
  await applyCanvasTutorialOnActiveProject(canvasExample, expectedProjectId, host.t)
}

export function useHelpTutorialHost(params: {
  activeProjectIdRef: React.RefObject<string | null>
  hydrationSequenceRef: React.RefObject<number>
  createAndOpenProject: (spec: { workspaceMode: WorkspaceMode; project: () => Promise<string> }) => Promise<{ projectId: string; opened: boolean }>
  report: (projectId: string | null, message: UserText) => void
  language: string
  t: TFunction
}): () => void {
  const { activeProjectIdRef, hydrationSequenceRef, createAndOpenProject, report, language, t } = params

  const openFirstFilm = React.useCallback(() => {
    void (async () => {
      const sequence = hydrationSequenceRef.current
      const { ensureFirstFilmProject, editUntouchedEnding } = await import('../../../workbench/onboarding/firstFilmEntry')
      if (sequence !== hydrationSequenceRef.current) return
      const { opened } = await createAndOpenProject({
        workspaceMode: 'preview',
        project: () => ensureFirstFilmProject(language === 'en' ? 'en' : 'zh-CN'),
      })
      if (opened) editUntouchedEnding()
    })().catch((error) => {
      logRendererError('project-create-failed', error, { seed: 'first-film' })
      report(null, projectOperationFailureText('createDemo', error, t))
    })
  }, [createAndOpenProject, hydrationSequenceRef, language, report, t])

  React.useEffect(() => {
    const handleHelpTutorial = (event: Event) => {
      const tutorialId = (event as CustomEvent<{ tutorialId?: HelpTutorialId }>).detail?.tutorialId
      if (!tutorialId) return
      void executeHelpTutorial(tutorialId, {
        inProject: Boolean(activeProjectIdRef.current),
        openFirstFilm,
        createAndOpenProject,
        createProject: async (name) => (await createLocalProject(name)).id,
        setWorkspaceMode: (mode) => useWorkbenchStore.getState().setWorkspaceMode(mode),
        setActiveCategoryId: (categoryId) => useWorkbenchStore.getState().setActiveCategoryId(categoryId),
        t,
      }).catch((error) => {
        logRendererError('help-tutorial-failed', error, { tutorialId })
        report(null, projectOperationFailureText('createDemo', error, t))
      })
    }
    window.addEventListener(NOMI_OPEN_HELP_TUTORIAL_EVENT, handleHelpTutorial)
    return () => window.removeEventListener(NOMI_OPEN_HELP_TUTORIAL_EVENT, handleHelpTutorial)
  }, [activeProjectIdRef, createAndOpenProject, openFirstFilm, report, t])

  return openFirstFilm
}
