import React from 'react'
import { useTranslation } from 'react-i18next'

import { createRepeatFailureGate, projectSaveReason } from '../../../electron/shared/contracts/projectSaveFailure'
import { logRendererError } from '../../desktop/rendererLog'
import type { LocalProjectSummary } from '../library/localProjectStore'
import { projectOperationFailureText, type UserText } from './projectOperationFailureText'
import type { WorkbenchProjectPersistenceService } from './projectPersistenceService'
import { sameProjectInstance } from './projectRename'
import { subscribeRecoveredProjects, unsavedProjects } from './workbenchProjectSession'
import { announceSavedCopy, dismissSavedCopy } from './workspaceConflictCopies'

const firstAutosaveFailure = createRepeatFailureGate()
subscribeRecoveredProjects(({ projectId }) => firstAutosaveFailure(projectId, null))

type Ref<T> = React.MutableRefObject<T>

type Args = {
  projectId: string | undefined
  /** 订阅被解掉、人还在这个项目里时加一，重新接一份。 */
  bindingEpoch: number
  currentProject: Ref<LocalProjectSummary | null>
  unbindRef: Ref<(() => Promise<void>) | null>
  activeProjectIdRef: Ref<string | null>
  hydratingProjectRef: Ref<boolean>
  hydrationSequenceRef: Ref<number>
  ensureProjectPersistenceService: () => Promise<{ service: WorkbenchProjectPersistenceService }>
  refreshProjects: () => void
  setActiveProject: React.Dispatch<React.SetStateAction<LocalProjectSummary | null>>
  setFeedback: React.Dispatch<React.SetStateAction<{ projectId: string | null; message: string } | null>>
  report: (projectId: string | null, message: UserText) => void
  openSavedCopy: Parameters<typeof announceSavedCopy>[2]
}

/** 打开着的项目那一份自动存盘订阅：接上、回执、出错、解开。 */
export function useProjectAutosaveBinding(args: Args): void {
  const { projectId, bindingEpoch, currentProject, unbindRef, activeProjectIdRef, hydratingProjectRef, hydrationSequenceRef, ensureProjectPersistenceService, refreshProjects } = args
  const { t } = useTranslation()
  React.useEffect(() => () => { if (projectId) dismissSavedCopy(projectId) }, [projectId])

  // 只随打开实例绑定。标题、列表回执、语言变化都不能触发解绑时的正文冲刷。
  const acceptSaved = React.useEffectEvent((saved: LocalProjectSummary) => {
    const current = currentProject.current
    if (!current || !sameProjectInstance(current, saved) || (current.revision !== undefined
      && (saved.revision === undefined || saved.revision < current.revision ||
        (saved.revision === current.revision && saved.name !== current.name)))) {
      refreshProjects()
      return
    }
    args.setFeedback(previous => previous?.projectId === saved.id ? null : previous)
    args.setActiveProject(previous => previous === current ? saved : previous)
    announceSavedCopy(saved, t, args.openSavedCopy)
  })
  const onAutosaveError = React.useEffectEvent((error: unknown) => {
    if (firstAutosaveFailure(projectId ?? '', projectSaveReason(error) ?? String(error))) logRendererError('project-save-failed', error, { trigger: 'autosave' })
    // 没存上的红字由保存队列自己出（UnsavedProjectsNotice）；这里只补「订阅根本没接上」那一种。
    if (projectId && !unsavedProjects().some((entry) => entry.projectId === projectId)) args.report(projectId, projectOperationFailureText('save', error, t))
  })
  React.useEffect(() => {
    const opened = currentProject.current
    if (!opened || opened.id !== projectId) return
    const opening = hydrationSequenceRef.current
    let disposed = false
    const current = () => !disposed && opening === hydrationSequenceRef.current && activeProjectIdRef.current === opened.id
    let unbind: (() => Promise<void>) | undefined
    void ensureProjectPersistenceService().then(({ service }) => {
      if (!current()) return
      const rawUnbind = service.bindProjectPersistence({
        project: opened,
        isHydrating: () => hydratingProjectRef.current,
        canPersist: () => activeProjectIdRef.current === opened.id,
        onSaved: (saved) => {
          if (current()) acceptSaved(saved)
          else refreshProjects()
        },
        onSaveError: (error) => {
          if (current()) onAutosaveError(error)
        },
      })
      let unbound: Promise<void> | undefined
      unbind = () => unbound ??= rawUnbind()
      unbindRef.current = unbind
    })
    return () => {
      disposed = true
      if (unbind && unbindRef.current === unbind) {
        unbindRef.current = null
      }
      void unbind?.().catch(() => undefined) // onSaveError already reports the failure; React cleanup cannot await.
    }
  }, [activeProjectIdRef, bindingEpoch, currentProject, ensureProjectPersistenceService, hydratingProjectRef, hydrationSequenceRef, projectId, refreshProjects, unbindRef])
}
