import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../../design'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { EditStoryboardPlan } from '../../generationCanvas/agent/storyboardPlanEdits'
import { hasOpeningGeneratedFrame, setOpeningGeneratedFrameEnabled } from '../../../../electron/shared/storyboard/shotFrames'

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
