import React from 'react'
import { useTranslation } from 'react-i18next'

import { projectSaveFailure, projectSaveReason } from '../../../electron/shared/contracts/projectSaveFailure'
import { WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererError } from '../../desktop/rendererLog'
import { announceSettled, settledSnapshot, subscribeSettled } from './projectCopyNotice'
import { blockedExit, clearBlockedExit, LaneDeleteUnfinished, subscribeBlockedExit } from './projectExit'
import { projectOperationFailureText } from './projectOperationFailureText'
import { releaseUnsavedProject, retryUnsavedProject, slowSaves, subscribeRecoveredProjects, subscribeUnsavedProjects, unsavedContent, unsavedProjects } from './workbenchProjectSession'

/** 人在外面修好了（给了权限、腾了空间、关了占用的程序），不用他做什么，欠着的自己补上。 */
const RETRY_MS = 10_000
const isStale = (error: unknown) => (projectSaveReason(error) ?? projectSaveFailure(error, 'save-project').kind) === 'binding-stale'

subscribeRecoveredProjects((project) => announceSettled({ key: 'studio.saveRecovered', name: project.name }))

type CopyFailure = Readonly<{ projectId: string; error: unknown; missingBytes?: number; neededBytes?: number }>
const megabytes = (bytes: number) => Math.max(1, Math.ceil(bytes / 1_000_000))

export function UnsavedProjectsNotice({ onOpen }: { onOpen: (projectId: string) => void }): React.JSX.Element | null {
  const { t } = useTranslation()
  const unsaved = React.useSyncExternalStore(subscribeUnsavedProjects, unsavedProjects, unsavedProjects)
  const slow = React.useSyncExternalStore(subscribeUnsavedProjects, slowSaves, slowSaves)
  const exit = React.useSyncExternalStore(subscribeBlockedExit, blockedExit, blockedExit)
  const done = React.useSyncExternalStore(subscribeSettled, settledSnapshot, settledSnapshot)
  const [copying, setCopying] = React.useState<string | null>(null)
  const [copyFailure, setCopyFailure] = React.useState<CopyFailure | null>(null)
  const saveCopy = async (projectId: string) => {
    setCopying(projectId)
    setCopyFailure(null)
    try {
      const content = await unsavedContent(projectId)
      const save = getDesktopBridge()?.projects.saveCopy
      if (!content || !save) return
      const result = await save(projectId, t('studio.saveCopyName', { name: content.name || t('appBar.untitledProject') }), content.payload)
      if (!result.ok) {
        setCopyFailure({ projectId, error: { reason: result.reason }, missingBytes: result.missingBytes, neededBytes: result.neededBytes })
        return
      }
      releaseUnsavedProject(projectId)
      const { id: copyId, name, omitted } = result.value
      // 正在走某条离开的路就接着走完，给一颗「打开」；没有要走的路就直接打开副本——
      // 原项目这边欠的账已经交给副本了，人不能停在原项目上接着打字。
      announceSettled({ key: 'studio.saveCopied', name, omitted, ...(exit ? { copyId } : {}) })
      clearBlockedExit()
      if (exit) await exit.again()
      else onOpen(copyId)
    } catch (error) {
      logRendererError('project-save-copy-failed', error)
      setCopyFailure({ projectId, error })
    } finally {
      setCopying(null)
    }
  }
  React.useEffect(() => {
    const retryable = unsaved.filter((entry) => !isStale(entry.error))
    if (!retryable.length) return
    const timer = setInterval(() => retryable.forEach((entry) => { void retryUnsavedProject(entry.projectId) }), RETRY_MS)
    return () => clearInterval(timer)
  }, [unsaved])

  // 有欠账的行给出路（另存一份）；拦下来的不是存盘时另起一行说真原因。
  const step = exit?.stepOnly ? exit : null
  const lines = unsaved
  const doneLine = done ? (
    <div role="status" className="flex flex-wrap items-center gap-2 px-4 py-2 text-caption text-nomi-ink-60">
      <span>
        {t(done.key, { name: done.name || t('appBar.untitledProject') })}
        {'omitted' in done && done.omitted ? t('studio.saveCopyOmitted', { count: done.omitted }) : null}
      </span>
      {'copyId' in done && done.copyId ? (
        <WorkbenchButton onClick={() => { announceSettled(null); onOpen(done.copyId!) }}>{t('studio.saveCopyOpen')}</WorkbenchButton>
      ) : null}
      {done.key !== 'studio.saveRecovered' ? <WorkbenchButton onClick={() => announceSettled(null)}>{t('studio.saveCopyDismiss')}</WorkbenchButton> : null}
    </div>
  ) : null
  const slowLines = slow.map((entry) => (
    <p key={entry.projectId} role="status" className="m-0 px-4 py-2 text-caption text-nomi-ink-60">
      {t('studio.saveStillRunning', { name: entry.name || t('appBar.untitledProject') })}
    </p>
  ))
  if (!lines.length && !step) return <>{doneLine}{slowLines}</>
  const stale = lines.some((line) => isStale(line.error))
  return (
    <>
    {doneLine}
    {slowLines}
    <div role="alert" title={t('studio.saveDiagnosticsHint')} className="flex flex-col gap-1 px-4 py-2 text-caption text-nomi-danger">
      {lines.map((line) => (
        <div key={line.projectId} className="flex flex-wrap items-center gap-2">
          <span>{t('studio.projectSaveNamed', { name: line.name || t('appBar.untitledProject'), message: projectOperationFailureText('save', line.error, t) })}</span>
          {isStale(line.error) ? null : (
            <WorkbenchButton onClick={() => { void (exit ? exit.again() : retryUnsavedProject(line.projectId)) }}>{t('studio.saveAgain')}</WorkbenchButton>
          )}
          <WorkbenchButton disabled={copying !== null} onClick={() => { void saveCopy(line.projectId) }}>{t('studio.saveCopy')}</WorkbenchButton>
          <WorkbenchButton onClick={() => {
            void getDesktopBridge()?.workspace?.revealProjectFolder?.({ projectId: line.projectId })
              .catch((error: unknown) => logRendererError('project-reveal-folder-failed', error))
          }}>{t('studio.quarantineRevealFolder')}</WorkbenchButton>
          {copyFailure?.projectId === line.projectId ? (
            <span className="basis-full text-nomi-ink-60">
              {copyFailure.missingBytes ? t('studio.saveCopyShort', { size: megabytes(copyFailure.missingBytes) })
                : copyFailure.neededBytes ? t('studio.saveCopyNoSpace', { size: megabytes(copyFailure.neededBytes) })
                  : t('studio.saveCopyFailed', { message: projectOperationFailureText('save', copyFailure.error, t) })}
            </span>
          ) : null}
        </div>
      ))}
      {step ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{t(step.error instanceof LaneDeleteUnfinished ? 'studio.exitLaneDeleteUnfinished' : 'studio.exitUnfinished')}</span>
          <WorkbenchButton onClick={() => { void step.again() }}>{t('common.retry')}</WorkbenchButton>
        </div>
      ) : null}
      {exit ? (
        <div className="flex flex-wrap items-center gap-2">
          <WorkbenchButton onClick={() => { void exit.leaveAnyway() }}>{t('studio.saveLeaveAnyway')}</WorkbenchButton>
          {step ? null : <span className="text-nomi-ink-60">{t(exit.losesDraft ? 'studio.saveLeaveLost' : stale ? 'studio.saveLeaveStale' : 'studio.saveLeaveKept')}</span>}
        </div>
      ) : null}
    </div>
    </>
  )
}
