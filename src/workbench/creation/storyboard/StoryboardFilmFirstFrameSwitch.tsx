import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { DesignSwitch } from '../../../design'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { EditStoryboardPlan } from '../../generationCanvas/agent/storyboardPlanEdits'
import { hasOpeningGeneratedFrame, setOpeningGeneratedFrameEnabled } from '../../../../electron/shared/storyboard/shotFrames'

/** 参考卡筛选横幅：只在按某张参考卡过滤镜头时显示。 */
export function StoryboardAnchorFilterBar({
  anchorName,
  visibleCount,
  hiddenGenerating,
  onClear,
}: {
  anchorName: string
  visibleCount: number
  hiddenGenerating: number
  onClear: () => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="mb-2 flex items-center gap-2 rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05 px-2.5 py-1.5 text-caption text-nomi-ink-60" data-storyboard-filter="true">
      <span className="min-w-0 truncate">{t('storyboardEditor.filter.active', { name: anchorName || t('storyboardEditor.unnamed'), count: visibleCount })}</span>
      {hiddenGenerating > 0 ? <span className="shrink-0 text-nomi-warning">{t('storyboardEditor.filter.hiddenGenerating', { count: hiddenGenerating })}</span> : null}
      <button type="button" onClick={onClear} aria-label={t('storyboardEditor.filter.clear')} className="ml-auto shrink-0 size-5 grid place-items-center rounded-full text-nomi-ink-40 hover:bg-nomi-ink-10 hover:text-nomi-ink-80">
        <IconX size={13} stroke={1.8} />
      </button>
    </div>
  )
}

/** 分镜表表头的整片「先出首帧」总开关（只作用于视频镜，关闭时把手写草稿留在 inactiveFirstFrameDraft）。 */
export default function StoryboardFilmFirstFrameSwitch({
  plan,
  onChange,
}: {
  plan: StoryboardPlan
  onChange: EditStoryboardPlan
}): JSX.Element | null {
  const { t } = useTranslation()
  const videoShots = plan.shots.filter((shot) => shot.shotKind !== 'image')
  if (videoShots.length === 0) return null
  const allEnabled = videoShots.every(hasOpeningGeneratedFrame)
  return (
    <div className="shrink-0" data-storyboard-film-first-frame="true">
      <DesignSwitch
        checked={allEnabled}
        label={t('storyboardEditor.filmFirstFrame')}
        onChange={(event) => {
          const enabled = event.currentTarget.checked
          onChange((latest) => ({
            ...latest,
            shots: latest.shots.map((shot) => (
              shot.shotKind === 'image' ? shot : { ...shot, ...setOpeningGeneratedFrameEnabled(shot, enabled) }
            )),
          }))
        }}
      />
    </div>
  )
}
