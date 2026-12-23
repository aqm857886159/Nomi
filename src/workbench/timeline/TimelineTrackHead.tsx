import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMovie, IconMusic, IconPhoto, IconSubtitles, IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../design'
import { ICON_TIERS } from '../../design/iconTiers'
import { useWorkbenchStore } from '../workbenchStore'
import type { TimelineTrack } from './timelineTypes'

/** 行头的底：横滚时盖住从下面过去的片段，右边那 8 像素缝也盖住。 */
const RAIL_CLASS = 'sticky left-0 z-10 mr-2 flex h-full w-16 flex-none items-center bg-workbench-surface-solid pl-1 shadow-[8px_0_0_var(--workbench-surface-solid)]'

const KINDS = {
  image: { Icon: IconPhoto, label: 'timelineEditor.track.railImageLabel' },
  video: { Icon: IconMovie, label: 'timelineEditor.track.railVideoLabel' },
  audio: { Icon: IconMusic, label: 'timelineEditor.track.railAudioLabel' },
  text: { Icon: IconSubtitles, label: 'timelineEditor.textTrack.title' },
} as const

/** 一行最左边那格：这行是什么（图标，名字在提示里），有声音的行再加一颗整轨静音。 */
export function TimelineTrackHead({ kind, track }: { kind: keyof typeof KINDS; track?: TimelineTrack }): JSX.Element {
  const { t } = useTranslation()
  const setTimelineTrackMuted = useWorkbenchStore((state) => state.setTimelineTrackMuted)
  const { Icon, label } = KINDS[kind]
  const muted = Boolean(track?.clips.length) && track!.clips.every((clip) => clip.audio?.muted === true)
  return (
    <div className={RAIL_CLASS} data-track-head={kind}>
      <span className="grid h-6 w-7 flex-none place-items-center text-nomi-ink-80" role="img" aria-label={t(label)} title={t(label)}>
        <Icon {...ICON_TIERS.tool} aria-hidden="true" />
      </span>
      {track && (kind === 'video' || kind === 'audio') ? (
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

/** 没有轨道内容的那一行（加配乐 / 加字幕），行头留空，左边仍和别的行对齐。 */
export function TimelineBlankHead(): JSX.Element {
  return <div className={RAIL_CLASS} aria-hidden="true" />
}
