import React from 'react'
import { useTranslation } from 'react-i18next'

import { projectSaveFailure, projectSaveReason } from '../../../electron/shared/contracts/projectSaveFailure'
import { WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererError } from '../../desktop/rendererLog'
import { blockedExit, clearBlockedExit, subscribeBlockedExit } from './projectExit'
import { projectOperationFailureText } from './projectOperationFailureText'
import { releaseUnsavedProject, retryUnsavedProject, subscribeRecoveredProjects, subscribeUnsavedProjects, unsavedContent, unsavedProjects } from './workbenchProjectSession'

/** 人在外面修好了（给了权限、腾了空间、关了占用的程序），不用他做什么，欠着的自己补上。 */
const RETRY_MS = 10_000
const isStale = (error: unknown) => (projectSaveReason(error) ?? projectSaveFailure(error, 'save-project').kind) === 'binding-stale'

/** 最后一句好消息（已存上 / 已另存）。放在组件外：另存之后人会换页，新页面上还得看得到。 */
type Settled = Readonly<{ key: 'studio.saveRecovered' | 'studio.saveCopied'; name: string }>
const SETTLED_MS = 8_000
let settled: Settled | null = null
const settledListeners = new Set<() => void>()
const subscribeSettled = (listener: () => void) => { settledListeners.add(listener); return () => { settledListeners.delete(listener) } }
let settledTimer: ReturnType<typeof setTimeout> | null = null
const settledSnapshot = () => settled
function announce(next: Settled | null): void {
  if (settledTimer) clearTimeout(settledTimer)
  settledTimer = next ? setTimeout(() => announce(null), SETTLED_MS) : null
  settled = next
  settledListeners.forEach((listener) => listener())
}
subscribeRecoveredProjects((project) => announce({ key: 'studio.saveRecovered', name: project.name }))

type CopyFailure = Readonly<{ projectId: string; error: unknown; missingBytes?: number; neededBytes?: number }>
const megabytes = (bytes: number) => Math.max(1, Math.ceil(bytes / 1_000_000))

export function UnsavedProjectsNotice({ onOpen }: { onOpen: (projectId: string) => void }): React.JSX.Element | null {
  const { t } = useTranslation()
  const unsaved = React.useSyncExternalStore(subscribeUnsavedProjects, unsavedProjects, unsavedProjects)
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
      const result = await save(projectId, content.name, content.payload)
      if (!result.ok) {
        setCopyFailure({ projectId, error: { reason: result.reason }, missingBytes: result.missingBytes, neededBytes: result.neededBytes })
        return
      }
      releaseUnsavedProject(projectId)
      announce({ key: 'studio.saveCopied', name: content.name })
      // 正在走某条离开的路就接着走完；否则打开另存出来的那一份。
      clearBlockedExit()
      if (exit) await exit.again()
      else onOpen(result.value.id)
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

  const lines = unsaved.length ? unsaved : exit ? [{ projectId: exit.projectId, name: exit.name ?? '', error: exit.error }] : []
  const doneLine = done ? <div role="status" className="px-4 py-2 text-caption text-nomi-ink-60">{t(done.key, { name: done.name || t('appBar.untitledProject') })}</div> : null
  if (!lines.length) return doneLine
  const stale = lines.some((line) => isStale(line.error))
  return (
    <>
    {doneLine}
    <div role="alert" title={t('studio.saveDiagnosticsHint')} className="flex flex-col gap-1 px-4 py-2 text-caption text-nomi-danger">
      {lines.map((line) => (
        <div key={line.projectId} className="flex flex-wrap items-center gap-2">
          <span>{t('studio.projectSaveNamed', { name: line.name || t('appBar.untitledProject'), message: projectOperationFailureText('save', line.error, t) })}</span>
          {isStale(line.error) ? null : (
            <WorkbenchButton onClick={() => { void (exit ? exit.again() : retryUnsavedProject(line.projectId)) }}>{t('studio.saveAgain')}</WorkbenchButton>
          )}
          {line.projectId ? (
            <WorkbenchButton disabled={copying !== null} onClick={() => { void saveCopy(line.projectId) }}>{t('studio.saveCopy')}</WorkbenchButton>
          ) : null}
          {line.projectId ? (
            <WorkbenchButton onClick={() => {
              void getDesktopBridge()?.workspace?.revealProjectFolder?.({ projectId: line.projectId })
                .catch((error: unknown) => logRendererError('project-reveal-folder-failed', error))
            }}>{t('studio.quarantineRevealFolder')}</WorkbenchButton>
          ) : null}
          {copyFailure?.projectId === line.projectId ? (
            <span className="basis-full">
              {copyFailure.missingBytes ? t('studio.saveCopyShort', { size: megabytes(copyFailure.missingBytes) })
                : copyFailure.neededBytes ? t('studio.saveCopyNoSpace', { size: megabytes(copyFailure.neededBytes) })
                  : t('studio.saveCopyFailed', { message: projectOperationFailureText('save', copyFailure.error, t) })}
            </span>
          ) : null}
        </div>
      ))}
      {exit ? (
        <div className="flex flex-wrap items-center gap-2">
          <WorkbenchButton onClick={() => { void exit.leaveAnyway() }}>{t('studio.saveLeaveAnyway')}</WorkbenchButton>
          <span>{t(exit.losesDraft ? 'studio.saveLeaveLost' : stale ? 'studio.saveLeaveStale' : 'studio.saveLeaveKept')}</span>
        </div>
      ) : null}
    </div>
    </>
  )
}
