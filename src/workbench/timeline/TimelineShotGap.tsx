import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiLoadingMark, WorkbenchButton } from '../../design'
import { cn } from '../../utils/cn'
import { formatStoryboardShotLabel } from '../generation/list/storyboardLabels'
import { generateStoryboardShot } from '../creation/storyboard/exec/storyboardGenerateShot'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationFeedback } from '../observability/useGenerationFeedback'
import { useWorkbenchStore } from '../workbenchStore'
import { ClipHint } from './TimelineClipLayers'
import { frameToPixel } from './kernel/timelineGeometry'
import { missingShotGaps, shotNumbers, type MissingShotGap } from './missingShots'
import { textWidth } from './timelineClipFace'
import { useHiddenLeft, useHiddenRight } from './timelineViewport'
import type { TimelineTrack } from './timelineTypes'

/** 字和框之间两边各让 6；钮自己的左右内边距 10，加一像素边。 */
const FRAME_PADDING = 12
const BUTTON_PADDING = 22
/** 上下排得下一行字加一颗钮的行高；矮的行（图片）左右排。 */
const STACKED_HEIGHT = 60

function ShotGap({ gap, scale, height, onFailure }: { gap: MissingShotGap; scale: number; height: number; onFailure: (message: string) => void }): JSX.Element {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState(false)
  // 缺好几镜时，钮先生成头一个还没在生成的。
  const shot = gap.shots.find(({ node }) => node?.status !== 'queued' && node?.status !== 'running') ?? gap.shots[0]!
  const feedback = useGenerationFeedback(shot.node)
  const named = (number: number) => formatStoryboardShotLabel(t, { ...gap.label, number, scoped: false })
  const numbers = shotNumbers(gap.shots.map(({ number }) => number))
  const active = pending || Boolean(feedback?.active)
  const text = feedback?.active
    ? feedback.message
    : feedback?.phase === 'failed' && gap.shots.length === 1
      ? t('timelineEditor.toolbar.failed', { clip: named(shot.number) })
      : t('timelineEditor.gap.missing', { count: gap.shots.length, numbers })
  const action = t(shot.node?.status === 'recoverable' ? 'generationCommon.production.runAction.retry-retrieval' : 'timelineEditor.gap.generate', { clip: named(shot.number) })

  const left = frameToPixel(gap.startFrame, scale)
  const width = frameToPixel(gap.endFrame - gap.startFrame, scale) - 1
  const hiddenLeft = useHiddenLeft(left, width)
  const hiddenRight = useHiddenRight(left, width)
  const room = width - hiddenLeft - hiddenRight - FRAME_PADDING
  const stacked = height >= STACKED_HEIGHT
  const oneLine = textWidth(text) + (active ? 16 : 0) <= room
  // 一行写不下就在空格处折行（镜号里那个空格不断开）；折了还写不下，只剩镜号。
  const written = oneLine || (stacked && text.split(' ').every((word) => textWidth(word) <= room)) ? text : textWidth(numbers) <= room ? numbers : ''
  // 上面已经写明是哪一镜，钮上就只留「生成」。
  const buttonText = feedback?.active || !written
    ? ''
    : [action, t('timelineEditor.gap.generateShort')].find((label) => (stacked ? 0 : textWidth(written) + 6) + textWidth(label) + BUTTON_PADDING <= room + (stacked ? FRAME_PADDING - 2 : 0)) ?? ''
  const scope = gap.label.scoped && gap.label.designTitle ? `${gap.label.designTitle} · ` : ''
  return (
    <ClipHint hint={[`${scope}${text}`, feedback?.phase === 'failed' && feedback.message].filter(Boolean).join('\n')}>
      <div
        className="absolute bottom-0 rounded-nomi-sm border border-dashed border-nomi-ink-60 bg-nomi-paper"
        style={{ left, width, height }}
        data-shot-gap={numbers}
        aria-label={text}
      >
        <div className={cn('absolute inset-y-0 flex items-center justify-center gap-1.5 whitespace-nowrap text-micro font-semibold leading-4 text-nomi-ink', stacked && 'flex-col')} style={{ left: hiddenLeft, right: hiddenRight }}>
          {written ? <span className={cn('flex items-center gap-1 text-center', !oneLine && 'whitespace-normal [word-break:keep-all]')} style={oneLine ? undefined : { maxWidth: room }} aria-hidden="true">{active && written === text ? <NomiLoadingMark size={12} /> : null}{written}</span> : null}
          {buttonText ? (
            <WorkbenchButton
              size="xs"
              className="rounded-full px-2.5 text-micro"
              disabled={pending}
              aria-label={action}
              onClick={(event) => {
                event.stopPropagation()
                void generateStoryboardShot({ documentId: gap.documentId, designId: gap.designId, shotId: shot.shotId, onPendingChange: setPending, onFailure })
              }}
            >
              {buttonText}
            </WorkbenchButton>
          ) : null}
        </div>
      </div>
    </ClipHint>
  )
}

/** 该有一镜、还没生成的那几处空：说清缺哪一镜，在这里就能去生成。 */
export function TimelineShotGaps({ track, height, onFailure }: { track: TimelineTrack; height: number; onFailure: (message: string) => void }): JSX.Element {
  const scale = useWorkbenchStore((state) => state.timeline.scale)
  const tracks = useWorkbenchStore((state) => state.timeline.tracks)
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const gaps = React.useMemo(() => missingShotGaps(track, tracks, designs, nodes), [designs, nodes, track, tracks])
  return <>{gaps.map((gap) => <ShotGap key={`${gap.designId}:${gap.shots[0]!.shotId}`} gap={gap} scale={scale} height={height} onFailure={onFailure} />)}</>
}
