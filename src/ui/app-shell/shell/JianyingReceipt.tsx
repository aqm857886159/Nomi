// 去剪映做完（或没做成）之后的回执：去哪找、哪里和成片不一样。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { JianyingSendResult } from '../../../../electron/shared/contracts/jianyingTypes'
import { WorkbenchButton } from '../../../design'

const SHOT_NAMES_LISTED = 2
const SHOT_NAME_CHARS = 10

function shortName(name: string): string {
  const chars = Array.from(name)
  return chars.length > SHOT_NAME_CHARS ? `${chars.slice(0, SHOT_NAME_CHARS).join('')}…` : name
}

export function JianyingReceipt({
  result,
  clipName,
  onOpen,
  onClose,
}: {
  result: JianyingSendResult
  /** 片段叫什么；`time` 只在没名字、或光看名字分不清是哪一段时给。 */
  clipName: (clipId: string) => { name: string; time?: string }
  onOpen: () => void
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  // 一条差异最多点两个短名，其余报总数：镜头再多、名字再长，清单都一眼看得完。
  const shots = (clipIds: readonly string[] | undefined): string => {
    const names = [...new Set(clipIds ?? [])].map(clipName)
    const listed = names.slice(0, SHOT_NAMES_LISTED)
      // 没名字的只有时间位置；那一句不截短，截了就认不出是哪儿了。
      .map(({ name, time }) => (!name ? t('runtime.export.media.at', { time }) : time ? `${shortName(name)} ${time}` : shortName(name)))
      .join(t('timelinePreview.jianying.shotSeparator'))
    if (names.length <= SHOT_NAMES_LISTED) return listed
    return t('timelinePreview.jianying.shotsTotal', { names: listed, total: names.length })
  }
  return (
    <div
      role="dialog"
      aria-label={t('timelinePreview.jianying.continue')}
      className="grid w-80 gap-2 rounded-nomi border border-workbench-border bg-nomi-paper p-3 text-caption text-workbench-ink shadow-workbench-pop"
      data-jianying-receipt={result.ok ? 'done' : result.code}
      data-topbar-popup
    >
      {/* 回执不一定接焦点：靠 status 让读屏念出来。 */}
      <div role="status" className="grid gap-2">
        {result.ok ? (
          <>
            <div className="text-body-sm font-semibold text-nomi-ink">{t('timelinePreview.jianying.done', { name: result.draftName })}</div>
            {result.differences.length > 0 ? (
              <ul className="m-0 grid max-h-72 list-none gap-1 overflow-y-auto p-0 text-nomi-ink-80">
                {result.differences.map((difference) => (
                  <li key={difference.code} data-jianying-difference={difference.code}>
                    {t(`timelinePreview.jianying.difference.${difference.code}`, { shots: shots(difference.clipIds) })}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="text-micro text-nomi-ink-40">{t('timelinePreview.jianying.again')}</div>
          </>
        ) : (
          <div className="max-h-72 overflow-y-auto whitespace-pre-line text-nomi-ink-80">
            {result.sentence ?? t(`timelinePreview.jianying.failure.${result.code === 'disk_full' && result.missingMb === undefined ? 'disk_full_midway' : result.code}`, { shots: shots(result.clipIds), mb: result.missingMb })}
          </div>
        )}
      </div>
      <div className="flex justify-end gap-1.5">
        <WorkbenchButton className="h-7 rounded-nomi-sm px-2 text-caption" onClick={onClose}>{t('timelinePreview.jianying.close')}</WorkbenchButton>
        {result.ok ? (
          <WorkbenchButton
            className="h-7 rounded-nomi-sm border-0 bg-nomi-ink px-2 text-caption text-nomi-paper hover:bg-nomi-ink-80"
            onClick={onOpen}
            data-jianying-open
          >
            {t('timelinePreview.jianying.open')}
          </WorkbenchButton>
        ) : null}
      </div>
    </div>
  )
}
