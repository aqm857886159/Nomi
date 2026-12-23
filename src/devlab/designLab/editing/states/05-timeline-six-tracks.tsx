// 设计实验室 · 剪辑面 · 时间轴按轨道列表画行
//
// 顺序有意义：`labStates.mjs` 按本目录里 `NN-*.tsx` 的文件名排序解析，`editingStates.tsx` 按同样顺序拼接，
// 对不上当场红。加状态时别打乱文件名的数字前缀。
//
// 现在的项目最多三条轨加字幕，所以这两格的六条轨是直接写出来的：要看的是「列表里有几条就画几行」，
// 以及上下滚、左右滚时标尺和行头都还在。时间轴本体是现役 TimelinePanel，声音是真解出来的波形。
import React, { type JSX } from 'react'
import TimelinePanel from '../../../../workbench/timeline/TimelinePanel'
import type { KernelTimeline } from '../../../../workbench/timeline/kernel/timelineSavedForm'
import type { TimelineClip, TimelineTrack } from '../../../../workbench/timeline/timelineTypes'
import { useWorkbenchStore } from '../../../../workbench/workbenchStore'
import { THUMBS, VIDEO as SILENT_VIDEO, VOICE, VOICED_VIDEO } from '../../videoNodeNext/videoNodeNextFixtures'
import { labTimeline } from '../editingFixtures'
import { FixedStage } from '../editingLabKit'
import type { LabState } from '../../labScreen'

const clip = (type: TimelineClip['type'], id: string, label: string, startFrame: number, length: number, url: string, frameCount: number, still?: number): TimelineClip => ({
  id, type, sourceNodeId: id, label, startFrame, endFrame: startFrame + length, frameCount, offsetStartFrame: 0, offsetEndFrame: frameCount - length, url,
  ...(still === undefined ? {} : { thumbnailUrl: THUMBS[still] }),
})
const track = (id: string, type: TimelineTrack['type'], clips: TimelineClip[]): TimelineTrack => ({ id, type, label: id, clips })

const SIX_TRACKS: TimelineTrack[] = [
  track('imageTrack', 'visual', [clip('image', 'six-still', '灯牌', 120, 90, THUMBS[5], 90)]),
  track('videoTrack', 'visual', [
    clip('video', 'six-a', '推门进店', 0, 60, VOICED_VIDEO, 60, 0),
    clip('video', 'six-b', '她数货架', 60, 60, VOICED_VIDEO, 60, 1),
    clip('video', 'six-c', '手电往冷柜底下照', 120, 150, SILENT_VIDEO, 150, 2),
    clip('video', 'six-d', '天台', 270, 60, VOICED_VIDEO, 60, 3),
  ]),
  track('overlay', 'visual', [clip('video', 'six-over', '监控画面', 150, 90, SILENT_VIDEO, 150, 4)]),
  track('voice', 'audio', [clip('audio', 'six-voice', '旁白', 12, 98, VOICE, 98)]),
  track('sound', 'audio', [clip('audio', 'six-door', '关门声', 200, 40, VOICE, 98)]),
  track('audioTrack', 'audio', [clip('audio', 'six-music', '雨夜钢琴', 0, 98, VOICE, 98), clip('audio', 'six-music-2', '追', 98, 98, VOICE, 98)]),
]

function SixTracks({ down = 0, right = 0 }: { down?: number; right?: number }): JSX.Element {
  React.useMemo(() => {
    // 读档只认得三条轨，内核也造不出六条（类型上对不上，所以硬转一次）：把列表直接换掉，将来能加轨道时就长这样。
    useWorkbenchStore.setState({ timeline: { ...labTimeline(), scale: 3.2, playheadFrame: 75, transitions: [], tracks: SIX_TRACKS } as unknown as KernelTimeline, selectedTimelineClipIds: [], selectedTextClipId: '' })
  }, [])
  const stage = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => { stage.current?.querySelector('.workbench-timeline__tracks')?.scrollTo(right, down) }, [down, right])
  return (
    <FixedStage width={860} height={360}>
      <div ref={stage} className="h-full">
        <TimelinePanel density="full" regionLabel="时间轴" actionLabelPrefix="" showTextTrack />
      </div>
    </FixedStage>
  )
}

export const TIMELINE_SIX_TRACKS_STATES: readonly LabState[] = [
  {
    id: 'timeline-01-six-tracks',
    name: '时间轴 · 六条轨 · 一条一行',
    source: '2026-12-23 时间轴样图（docs/design/boards/2026-12-23-timeline/）；现役 TimelinePanel.tsx',
    coverage: 'component-only',
    span: 2,
    render: () => <SixTracks />,
  },
  {
    id: 'timeline-02-six-tracks-scrolled',
    name: '时间轴 · 六条轨 · 往下往右滚，标尺和行头留着',
    source: '2026-12-23 时间轴样图（docs/design/boards/2026-12-23-timeline/）；现役 TimelinePanel.tsx',
    coverage: 'component-only',
    span: 2,
    render: () => <SixTracks down={400} right={160} />,
  },
]
