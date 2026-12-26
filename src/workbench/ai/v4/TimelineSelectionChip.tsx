import React, { type JSX } from 'react'
import { NomiImage } from '../../../design/media'
import { useFilmstrip } from '../../../media/useFilmstrip'
import { isAutoStoryboardShotTitle } from '../../generation/list/storyboardLabels'
import { fullClipName } from '../../timeline/timelineClipFace'
import { filmstripCell, resolveTimelineClipPreviewMedia } from '../../timeline/timelineClipPreview'
import { usePlayableClip } from '../../timeline/timelinePlaybackUrl'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useTimelineClipName } from '../../timeline/useTimelineClipName'
import { ActionIcon } from './AgentPanelV4Icons'

/** 只画片段采用的版本。裁短后用可见起点，不从节点当前产物另取封面。 */
function SelectionPicture({ clip }: { clip: TimelineClip }): JSX.Element {
  const played = usePlayableClip(clip)
  const strip = useFilmstrip(played.type === 'video' ? played.url : '')
  const still = resolveTimelineClipPreviewMedia(played)
  const [failed, setFailed] = React.useState<string>()
  if (strip?.status === 'ready') {
    // 保持单格比例，窗口只裁中间，不能露出相邻格。
    const height = Math.max(34, 26 / strip.tileAspect)
    return (
      <span aria-hidden="true" className="grid h-[34px] w-[26px] shrink-0 place-content-center overflow-hidden rounded-sm">
        <span style={{ height, width: height * strip.tileAspect, ...filmstripCell(strip, played, played.offsetStartFrame) }} />
      </span>
    )
  }
  if (still.kind === 'image' && failed !== still.src) {
    return <NomiImage key={still.src} src={still.src} alt="" className="h-[34px] w-[26px] shrink-0 rounded-sm object-cover" onError={() => setFailed(still.src)} />
  }
  return <ActionIcon action={clip.type} />
}

/** 镜号只用于辨认；原始标题、发送与 × 都沿用同一个选区成员。 */
export function TimelineSelectionChip({ clip, title }: { clip?: TimelineClip; title: string }): JSX.Element {
  const visual = clip?.type === 'video' || clip?.type === 'image' ? clip : undefined
  const name = useTimelineClipName(visual)
  const custom = name.number && isAutoStoryboardShotTitle(title, Number(name.number)) ? '' : title
  return (
    <>
      {visual ? <SelectionPicture clip={visual} /> : <ActionIcon action={clip ? 'audio' : 'document'} />}
      {name.storyboard && <span className="min-w-0 max-w-[90px] truncate" title={name.storyboard}>{name.storyboard}</span>}
      {name.shot && <strong className="shrink-0 font-medium tabular-nums">{name.shot}</strong>}
      {custom && <span className="min-w-0 max-w-[150px] truncate" title={fullClipName({ ...name, title: custom })}>{custom}</span>}
    </>
  )
}
