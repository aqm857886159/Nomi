import { isGenerationNodeBusy, useGenerationQueueKey } from '../generationCanvas/components/canvasProductionScope'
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
import { shownTimeline } from './timelineCommit'
import { ClipHint } from './TimelineClipLayers'
import { frameToPixel } from './kernel/timelineGeometry'
import { missingShotGaps, shotNumbers, type MissingShotGap } from './missingShots'
import { textWidth } from './timelineClipFace'
import { useHiddenLeft, useHiddenRight } from './timelineViewport'
import type { TimelineTrack } from './timelineTypes'

/** 字和框之间两边各让 6；钮自己的左右内边距 10，加一像素边。 */
const FRAME_PADDING = 12
const BUTTON_PADDING = 22
/** 上下排得下两行字加一颗钮的行高；矮的行（图片）左右排。 */
const STACKED_HEIGHT = 60

/** 在空格处折行（镜号里那个空格不断开）要几行；有一个词自己就放不下时算无数行。 */
function linesNeeded(text: string, room: number): number {
  let lines = 1
  let used = 0
  for (const word of text.split(' ')) {
    const width = textWidth(word)
    if (width > room) return Infinity
    if (used > 0 && used + textWidth(' ') + width > room) {
      lines += 1
      used = 0
    }
    used += (used > 0 ? textWidth(' ') : 0) + width
  }
  return lines
}

function ShotGap({ gap, scale, height, onFailure }: { gap: MissingShotGap; scale: number; height: number; onFailure: (message: string) => void }): JSX.Element {
  const { t } = useTranslation()
  const [pending, setPending] = React.useState(false)
  // 缺好几镜时，钮先生成头一个还没在生成的。
  useGenerationQueueKey()
  const shot = gap.shots.find(({ node }) => !isGenerationNodeBusy(node ?? undefined)) ?? gap.shots[0]!
  const feedback = useGenerationFeedback(shot.node)
  const named = (number: number) => formatStoryboardShotLabel(t, { ...gap.label, number, scoped: false })
  const numbers = shotNumbers(gap.shots.map(({ number }) => number))
  const active = Boolean(feedback?.active)
  const text = feedback?.active
    ? feedback.message
    : feedback?.phase === 'failed' && gap.shots.length === 1
      ? t('timelineEditor.toolbar.failed', { clip: named(shot.number) })
      : t('timelineEditor.gap.missing', { count: gap.shots.length, numbers })
  const recoverable = shot.node?.status === 'recoverable'
  const action = t(recoverable ? 'generationCommon.production.runAction.retry-retrieval' : 'timelineEditor.gap.generate', { clip: named(shot.number) })

  const left = frameToPixel(gap.startFrame, scale)
  const width = frameToPixel(gap.endFrame - gap.startFrame, scale) - 1
  const hiddenLeft = useHiddenLeft(left, width)
  const hiddenRight = useHiddenRight(left, width)
  const room = width - hiddenLeft - hiddenRight - FRAME_PADDING
  const stacked = height >= STACKED_HEIGHT
  const short = t('timelineEditor.gap.shots', { count: gap.shots.length, numbers })
  const generate = recoverable ? action : t('timelineEditor.gap.generateShort')
  const fits = ({ label, button = '', plain = false }: { label: string; button?: string; plain?: boolean }) => (
    linesNeeded(label, room - (active ? 16 : 0)) <= (stacked ? 2 : 1)
    // 钮可以顶到框边；左右排时它前面还有镜号。
    && (!button || textWidth(button) + (plain ? 0 : BUTTON_PADDING) <= (stacked ? room + FRAME_PADDING - 2 : room - textWidth(label) - 6))
  )
  // 虚线框本身就说明还没有。窄下去先丢「还没有」，「生成」留到最后；连它也写不下就只剩镜号，点框照样能生成。
  const { label, button, plain }: { label: string; button?: string; plain?: boolean } = (active
    ? [{ label: text }, { label: short }, { label: numbers }]
    : [{ label: text, button: action }, { label: text, button: generate }, { label: short, button: generate }, { label: short, button: generate, plain: true }, { label: numbers }]
  ).find(fits) ?? { label: '' }
  // 摆不下一颗带边的钮时，整个框就是那颗钮。
  const Frame = active || (button && !plain) ? 'div' : 'button'
  const start = (event: React.MouseEvent) => {
    event.stopPropagation()
    void generateStoryboardShot({ documentId: gap.documentId, designId: gap.designId, shotId: shot.shotId, onPendingChange: setPending, onFailure })
  }
  const scope = gap.label.scoped && gap.label.designTitle ? `${gap.label.designTitle} · ` : ''
  return (
    <ClipHint hint={[`${scope}${text}`, feedback?.phase === 'failed' && feedback.message].filter(Boolean).join('\n')}>
      <Frame
        className={cn(
          'absolute bottom-0 rounded-nomi-sm border border-dashed border-nomi-ink-60 bg-nomi-paper p-0',
          Frame === 'button' && 'cursor-pointer hover:bg-nomi-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink disabled:cursor-default',
        )}
        style={{ left, width, height }}
        data-shot-gap={numbers}
        aria-label={Frame === 'button' ? action : text}
        {...(Frame === 'button' ? { type: 'button', disabled: pending, onClick: start } : {})}
      >
        <span className={cn('absolute inset-y-0 flex items-center justify-center gap-1.5 whitespace-nowrap text-micro font-semibold leading-4 text-nomi-ink', stacked && 'flex-col')} style={{ left: hiddenLeft, right: hiddenRight }}>
          <span className="flex items-center justify-center gap-1 whitespace-normal text-center [word-break:keep-all]" style={{ maxWidth: room }} aria-hidden="true">{active ? <NomiLoadingMark size={12} decorative /> : null}{label}</span>
          {button && !plain ? <WorkbenchButton size="xs" className="rounded-full px-2.5 text-micro" disabled={pending} aria-label={action} onClick={start}>{button}</WorkbenchButton>
            : plain ? <span className="font-medium underline underline-offset-2" aria-hidden="true">{button}</span> : null}
        </span>
      </Frame>
    </ClipHint>
  )
}

/** 该有一镜、还没生成的那几处空：说清缺哪一镜，在这里就能去生成。 */
export function TimelineShotGaps({ track, height, onFailure }: { track: TimelineTrack; height: number; onFailure: (message: string) => void }): JSX.Element {
  const scale = useWorkbenchStore((state) => shownTimeline(state).scale)
  const tracks = useWorkbenchStore((state) => shownTimeline(state).tracks)
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const gaps = React.useMemo(() => missingShotGaps(track, tracks, designs, nodes), [designs, nodes, track, tracks])
  return <>{gaps.map((gap) => <ShotGap key={`${gap.designId}:${gap.shots[0]!.shotId}`} gap={gap} scale={scale} height={height} onFailure={onFailure} />)}</>
}
