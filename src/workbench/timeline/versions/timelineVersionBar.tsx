import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { itemsOf } from '../kernel/timelineKernel'
import type { KernelTimeline } from '../kernel/timelineSavedForm'
import { clipFile, useMissingFiles } from '../timelineFiles'
import { useSavedLinks } from '../timelinePlaybackUrl'
import { called } from './timelineVersionKeeper'
import { clipWord, versionName, versionWhen } from './timelineVersionName'
import { useTimelineVersionStore } from './timelineVersionStore'
import { versionFacts } from './versionFacts'

/** 名字最多写几个，再多就说一共几段。 */
const NAMED = 3

/** 这一版里文件已经不在了的是哪几镜。 */
function useLost(viewed: KernelTimeline | undefined): string {
  const { t } = useTranslation()
  const missing = useMissingFiles()
  const saved = useSavedLinks((state) => state.local)
  const lost = React.useMemo(() => {
    const canvas = useGenerationCanvasStore.getState()
    return (viewed?.tracks ?? []).flatMap((track) => track.clips)
      .filter((clip) => missing.has(clipFile(clip, selectCanvasNodeById(canvas, clip.sourceNodeId), saved)))
      .sort((left, right) => left.startFrame - right.startFrame)
  }, [missing, saved, viewed])
  if (lost.length === 0) return ''
  const names = [...new Set(lost.map((clip) => clipWord(called(clip), t) || t('timelineEditor.toolbar.thisClip')))]
  const clips = names.slice(0, NAMED).join(t('timelineVersions.listed'))
  return t('timelineEditor.clip.lost', { clip: names.length > NAMED ? t('timelineVersions.lostMany', { clips, count: names.length }) : clips })
}

/** 在看留过的一版：哪一版、回去以后变成什么样、不看了。动手改了没收，也在这一行说。 */
export function TimelineVersionBar({ children }: { children: JSX.Element }): JSX.Element {
  const { t, i18n } = useTranslation()
  const now = useWorkbenchStore((state) => state.timeline)
  const viewed = useWorkbenchStore((state) => state.timelineVersionsOpen?.viewed)
  const leave = useWorkbenchStore((state) => state.leaveTimelineVersion)
  const row = useTimelineVersionStore((state) => state.rows?.find(({ id }) => id === viewed?.id))
  const refused = useTimelineVersionStore((state) => state.refused)
  const lost = useLost(viewed?.timeline)
  const cut = viewed?.timeline
  const facts = React.useMemo(() => {
    if (!cut) return []
    // 现在是空的：回去就是把那一版的镜头加回来，不是「剪出第一遍」。
    return itemsOf(now).length === 0 ? versionFacts(now, cut, called).map((fact) => ({ ...fact, what: 'shotsAdded' })) : versionFacts(now, cut, called)
  }, [cut, now])
  const after = lost ? t('timelineVersions.lostAfter', { lost }) : t('timelineVersions.after', { facts: versionName(facts, t) })
  return (
    <div className="flex h-full min-w-0 flex-1 items-center whitespace-nowrap pl-2 text-body-sm text-nomi-ink" data-version-bar="true">
      <div role="status" className="flex min-w-0 items-center">
        {refused ? <span className="truncate font-semibold" data-version-refused={refused}>{t(refused === 'edit' ? 'timelineVersions.editFirst' : 'timelineVersions.exportFirst')}</span> : <>
          {row ? <span className="flex-none font-semibold tabular-nums">{t('timelineVersions.viewing', versionWhen(row, t, i18n.language))}</span> : null}
          <span className={cn('ml-3 flex min-w-0 items-center gap-1.5', lost ? 'text-nomi-danger-ink' : 'text-nomi-ink-60')} title={after}>
            {lost ? <IconAlertTriangle {...ICON_TIERS.tool} className="flex-none" aria-hidden="true" /> : null}
            <span className="truncate tabular-nums">{after}</span>
          </span>
        </>}
      </div>
      <WorkbenchButton size="sm" className="ml-3 mr-1 flex-none rounded-nomi-sm border-0 bg-nomi-ink-10 text-body-sm font-semibold" onClick={leave} data-version-leave="true">{t('timelineVersions.leave')}</WorkbenchButton>
      <span className="min-w-2 flex-1" aria-hidden="true" />
      <div className="flex-none [@container_(max-width:788px)]:hidden">{children}</div>
    </div>
  )
}
