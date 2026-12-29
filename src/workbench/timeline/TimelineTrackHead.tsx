import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMovie, IconMusic, IconPhoto, IconStackBack, IconStackFront, IconSubtitles, IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../design'
import { ICON_TIERS } from '../../design/iconTiers'
import { useWorkbenchStore } from '../workbenchStore'
import type { TimelineTrack } from './timelineTypes'

/** 和整行同一个底，看着是一条；底不透明，横滚时盖住从下面过去的片段。 */
const RAIL_CLASS = 'sticky left-0 z-10 flex h-full w-[var(--workbench-timeline-label-width)] flex-none items-center bg-workbench-lane pl-1'

const KINDS = {
  overlay: { Icon: IconStackFront, label: 'timelineEditor.track.railOverlayLabel' },
  under: { Icon: IconStackBack, label: 'timelineEditor.track.railUnderLabel' },
  main: { Icon: IconMovie, label: 'timelineEditor.track.railMainLabel' },
  backdrop: { Icon: IconPhoto, label: 'timelineEditor.track.railBackdropLabel' },
  sound: { Icon: IconMusic, label: 'timelineEditor.track.railAudioLabel' },
  text: { Icon: IconSubtitles, label: 'timelineEditor.textTrack.title' },
} as const

/** 一行最左边那格：这行是什么（图标，名字在提示里），有声音的行再加一颗整轨静音。 */
export function TimelineTrackHead({ kind, track }: { kind: keyof typeof KINDS; track?: TimelineTrack }): JSX.Element {
  const { t } = useTranslation()
  const setTimelineTrackMuted = useWorkbenchStore((state) => state.setTimelineTrackMuted)
  const { Icon, label } = KINDS[kind]
  // 图片没有声音：和视频排在同一行时，静没静音只看有声音的那几段；一段都没有就没有这颗。
  const audible = track?.clips.filter((clip) => clip.type !== 'image') ?? []
  const muted = audible.length > 0 && audible.every((clip) => clip.audio?.muted === true)
  return (
    <div className={RAIL_CLASS} data-track-head={kind}>
      <span className="grid h-6 w-7 flex-none place-items-center text-nomi-ink-80" role="img" aria-label={t(label)} title={t(label)}>
        <Icon {...ICON_TIERS.tool} aria-hidden="true" />
      </span>
      {track && audible.length > 0 ? (
        <WorkbenchIconButton
          className={muted ? 'size-6 rounded-nomi-sm bg-nomi-ink-10 text-nomi-ink' : 'size-6 rounded-nomi-sm'}
          iconTier="corner"
          aria-pressed={muted}
          label={muted ? t('timelineEditor.track.unmute') : t('timelineEditor.track.mute')}
          title={muted ? t('timelineEditor.track.unmuteShortcut') : t('timelineEditor.track.muteShortcut')}
          icon={muted ? <IconVolumeOff /> : <IconVolume />}
          onClick={() => setTimelineTrackMuted(track.id, !muted)}
        />
      ) : null}
    </div>
  )
}
