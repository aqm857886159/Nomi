import React from 'react'
import type { TFunction } from 'i18next'
import { FIRST_FILM_STILLS, firstFilmRuntimeUrl } from '../../../../electron/shared/firstFilm'
import firstAdThumb from '../../../workbench/ai/v4/assets/first-ad.webp'
import timerThumb from '../../../workbench/creation/assets/timer.jpg'
// 从随包 sample-cuts.mp4 按 prepare-release-showcase.mjs 的海报参数离线取首帧。
import cutsThumb from '../../../workbench/generationCanvas/assets/sample-cuts.webp'
import personThumb from '../../../workbench/generationCanvas/assets/person.jpg'
import waitThumb from '../../../workbench/generationCanvas/assets/wait.jpg'
import { logRendererError } from '../../../desktop/rendererLog'
import { isEmptyDocument } from '../../../workbench/creation/sameDocumentContent'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { applyCanvasExample, canvasStillEmpty } from '../../../workbench/generationCanvas/components/applyCanvasExample'
import { prepareCanvasExample } from '../../../workbench/generationCanvas/components/canvasExampleAssets'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { createLocalProject } from '../../../workbench/library/localProjectStore'
import { applyEditingExample, timelineStillEmpty } from '../../../workbench/preview/applyEditingExample'
import {
  isProjectExecutionContextCurrent,
  isProjectImportCancellation,
  withProjectAction,
  type ProjectExecutionContext,
} from '../../../workbench/project/projectCanvasReadSurface'
import type { InFlightSlot, ProjectCreationOutcome } from '../../../workbench/project/projectCreationFlight'
import { projectOperationFailureText, type UserText } from '../../../workbench/project/projectOperationFailureText'
import { isLookingBack } from '../../../workbench/timeline/timelineCommit'
import { hasWrittenStoryboard } from '../../../workbench/workbenchDocumentSlice'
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
  { id: 'first-film', labelKey: 'appShell.help.tutorials.firstFilm', thumb: firstFilmRuntimeUrl(FIRST_FILM_STILLS.shots[2]), target: { kind: 'first-film' } },
  { id: 'cut-film', labelKey: 'appShell.help.tutorials.cutFilm', thumb: timerThumb, target: { kind: 'editing', example: 'cut' } },
  { id: 'remake-film', labelKey: 'appShell.help.tutorials.remakeFilm', thumb: cutsThumb, target: { kind: 'canvas', example: 'cuts' } },
  { id: 'change-area', labelKey: 'appShell.help.tutorials.changeArea', thumb: personThumb, target: { kind: 'canvas', example: 'fix' } },
  { id: 'same-person', labelKey: 'appShell.help.tutorials.samePerson', thumb: waitThumb, target: { kind: 'canvas', example: 'same' } },
  { id: 'make-move', labelKey: 'appShell.help.tutorials.makeMove', thumb: firstAdThumb, target: { kind: 'canvas', example: 'move' } },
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

function revealCanvasSurface(): void {
  const viewStore = useGenerationViewStore.getState()
  if (viewStore.inspectorKey !== null) viewStore.setInspectorKey(null)
  if (viewStore.view !== 'canvas') viewStore.setView('canvas')
}

/** 只允许在整份项目都空着时直接示范。切页和异步导入前后仍读同一份实时状态。 */
function tutorialProjectStillEmpty(): boolean {
  const state = useWorkbenchStore.getState()
  const canvas = useGenerationCanvasStore.getState()
  return !state.unreadTimelineContent && !isLookingBack(state) && timelineStillEmpty()
    && !canvas.unreadCanvasContent && !canvas.nodes.length && !canvas.edges.length && !canvas.groups.length
    && state.workbenchDocuments.every((doc) => !doc.title.trim() && isEmptyDocument(doc.contentJson))
    && Object.keys(state.storyboardDesignsByDocumentId).every((id) => !hasWrittenStoryboard(state, id))
}

async function runEditingTutorial(
  editingExample: 'cut',
  project: ProjectExecutionContext,
  expectedProjectId: string | null,
  onEnterPreview: () => void,
  t: TFunction,
): Promise<void> {
  if (expectedProjectId !== null && project.binding.projectId !== expectedProjectId) return
  if (!isProjectExecutionContextCurrent(project)) return
  onEnterPreview()
  const ready = () =>
    isProjectExecutionContextCurrent(project)
    && (expectedProjectId === null || project.binding.projectId === expectedProjectId)
    && tutorialProjectStillEmpty()
  if (!ready()) return
  try {
    await applyEditingExample(editingExample, project, ready, t)
  } catch (error) {
    if (!isProjectImportCancellation(error)) throw error
  }
}

async function runCanvasTutorial(
  canvasExample: 'cuts' | 'fix' | 'same' | 'move',
  project: ProjectExecutionContext,
  expectedProjectId: string | null,
  onEnterCanvas: () => void,
  t: TFunction,
): Promise<void> {
  if (expectedProjectId !== null && project.binding.projectId !== expectedProjectId) return
  if (!isProjectExecutionContextCurrent(project)) return
  onEnterCanvas()
  revealCanvasSurface()
  const ready = () =>
    isProjectExecutionContextCurrent(project)
    && (expectedProjectId === null || project.binding.projectId === expectedProjectId)
    && tutorialProjectStillEmpty()
    && canvasStillEmpty()
  if (!ready()) return
  try {
    const prepared = await prepareCanvasExample(canvasExample, project, ready, t)
    if (prepared && ready()) applyCanvasExample(prepared, { x: 240, y: 180 })
  } catch (error) {
    if (!isProjectImportCancellation(error)) throw error
  }
}

function startEditingTutorialOnCurrentProject(
  editingExample: 'cut',
  onEnterPreview: () => void,
  t: TFunction,
): Promise<void> | undefined {
  return withProjectAction((project) => runEditingTutorial(editingExample, project, null, onEnterPreview, t))
}

function applyEditingTutorialOnCreatedProject(
  editingExample: 'cut',
  expectedProjectId: string,
  t: TFunction,
): Promise<void> | undefined {
  return withProjectAction((project) => runEditingTutorial(editingExample, project, expectedProjectId, () => undefined, t))
}

function startCanvasTutorialOnCurrentProject(
  canvasExample: 'cuts' | 'fix' | 'same' | 'move',
  onEnterCanvas: () => void,
  t: TFunction,
): Promise<void> | undefined {
  return withProjectAction((project) => runCanvasTutorial(canvasExample, project, null, onEnterCanvas, t))
}

function applyCanvasTutorialOnCreatedProject(
  canvasExample: 'cuts' | 'fix' | 'same' | 'move',
  expectedProjectId: string,
  onEnterCanvas: () => void,
  t: TFunction,
): Promise<void> | undefined {
  return withProjectAction((project) => runCanvasTutorial(canvasExample, project, expectedProjectId, onEnterCanvas, t))
}

/**
 * 执行右上问号「再看一遍」里的六条真实交互教程（零花费，不覆盖已有项目内容）：
 * - 已有作品时六条都另建示例。项目库的首片仍接着上次做，其他教程只在空白项目里原地示范。
 */
export async function executeHelpTutorial(
  tutorialId: HelpTutorialId,
  host: {
    inProject: boolean
    openFirstFilm: (mode: 'resume' | 'example') => void
    createAndOpenProject: (spec: { workspaceMode: WorkspaceMode; project: () => Promise<string> }) => Promise<{ projectId: string; opened: boolean }>
    createProject: (name: string) => Promise<string>
    setWorkspaceMode: (mode: WorkspaceMode) => void
    setActiveCategoryId: (categoryId: string) => void
    t: TFunction
  },
): Promise<void> {
  const entry = findHelpTutorial(tutorialId)
  const { target } = entry
  const protectProject = host.inProject && !tutorialProjectStillEmpty()
  if (target.kind === 'first-film') {
    host.openFirstFilm(protectProject ? 'example' : 'resume')
    return
  }
  if (target.kind === 'editing') {
    const editingExample = target.example
    if (host.inProject && !protectProject) {
      await startEditingTutorialOnCurrentProject(editingExample, () => host.setWorkspaceMode('preview'), host.t)
      return
    }
    const outcome = await host.createAndOpenProject({
      workspaceMode: 'preview',
      project: () => host.createProject(host.t(entry.labelKey)),
    })
    if (!outcome.opened) return
    await applyEditingTutorialOnCreatedProject(editingExample, outcome.projectId, host.t)
    return
  }
  const canvasExample = target.example
  if (host.inProject && !protectProject) {
    await startCanvasTutorialOnCurrentProject(
      canvasExample,
      () => {
        host.setWorkspaceMode('generation')
        host.setActiveCategoryId('shots')
      },
      host.t,
    )
    return
  }
  const outcome = await host.createAndOpenProject({
    workspaceMode: 'generation',
    project: () => host.createProject(host.t(entry.labelKey)),
  })
  if (!outcome.opened) return
  await applyCanvasTutorialOnCreatedProject(
    canvasExample,
    outcome.projectId,
    () => host.setActiveCategoryId('shots'),
    host.t,
  )
}

export function useHelpTutorialHost(params: {
  inProject: boolean
  isHydrating: React.RefObject<boolean>
  creationFlightRef: InFlightSlot<ProjectCreationOutcome>
  hydrationSequenceRef: React.RefObject<number>
  createAndOpenProject: (spec: { workspaceMode: WorkspaceMode; project: () => Promise<string> }) => Promise<{ projectId: string; opened: boolean }>
  report: (projectId: string | null, message: UserText) => void
  language: string
  t: TFunction
}): () => void {
  const { inProject, isHydrating, creationFlightRef, hydrationSequenceRef, createAndOpenProject, report, language, t } = params

  const openFirstFilm = React.useCallback((mode: 'resume' | 'example') => {
    void (async () => {
      const sequence = hydrationSequenceRef.current
      const { ensureFirstFilmProject, editUntouchedEnding } = await import('../../../workbench/onboarding/firstFilmEntry')
      if (sequence !== hydrationSequenceRef.current) return
      const { opened } = await createAndOpenProject({
        workspaceMode: 'preview',
        project: () => ensureFirstFilmProject(language === 'en' ? 'en' : 'zh-CN', mode),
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
      // 新建尚未返回时看到的还是上一个项目。恢复中则可能已绑定新项目，但仍显示项目库。
      if (!tutorialId || isHydrating.current || creationFlightRef.current) return
      void executeHelpTutorial(tutorialId, {
        inProject,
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
  }, [createAndOpenProject, creationFlightRef, inProject, isHydrating, openFirstFilm, report, t])

  return React.useCallback(() => openFirstFilm('resume'), [openFirstFilm])
}
