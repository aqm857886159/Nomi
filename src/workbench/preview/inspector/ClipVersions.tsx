import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlus } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { useComposerGraph } from '../../generationCanvas/nodes/composerGraphSnapshot'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { listNodeResultVersions, resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { isSampleFinalResult } from '../../generationCanvas/model/sampleFacts'
import { SendCostAmount } from '../../generationCanvas/spend/SendCostAmount'
import { useSendCost } from '../../generationCanvas/spend/useSendCost'
import { clipTake } from '../../timeline/clipSource'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useClipState } from '../../timeline/useClipState'
import { useClipSourceNode } from '../../timeline/useTimelineClipName'
import { useWorkbenchStore } from '../../workbenchStore'
import { ShotCover } from '../PreviewSourcePanel'
import { InspectorRow } from './InspectorRow'

const TILE = 'w-max min-w-[52px] flex-none flex-col justify-start gap-0 rounded-nomi-sm text-caption font-normal leading-[18px] disabled:opacity-100'
const FACE = 'relative mb-[5px] h-[84px] w-full overflow-hidden rounded-nomi-sm'

/** 再出一版：和画布上「重新生成」同一条路，先写要花多少（和画布「生成」钮同一个数）。 */
function NextTake({ clip, node }: { clip: TimelineClip; node: GenerationCanvasNode }): JSX.Element {
  const { t } = useTranslation()
  const state = useClipState(clip)
  const busy = state.kind === 'generating'
  const cost = useSendCost(node, useComposerGraph(node.id), { idle: !busy })
  const label = t(busy ? 'timelinePreview.previewInspector.takeBusy' : 'timelinePreview.previewInspector.takeAgain')
  return <WorkbenchButton
    variant="text" className={cn(TILE, 'text-nomi-ink-80 disabled:text-nomi-ink-40')} disabled={busy} data-clip-take="new"
    aria-label={[label, cost.credits].filter(Boolean).join(' ')} title={busy ? state.detail : cost.description}
    onClick={() => { void import('../../generationCanvas/runner/generationRunController').then(({ regenerateNodeInPlace }) => regenerateNodeInPlace(node.id, { initiator: 'user' })) }}
  >
    <span className={cn(FACE, 'flex flex-col items-center justify-center gap-1 border-[1.5px] border-dashed border-nomi-ink-30 px-1')}>
      {busy ? <span className="font-semibold tabular-nums">{state.percent === undefined ? '…' : `${Math.round(state.percent)}%`}</span> : <>
        <IconPlus size={16} aria-hidden="true" />
        {cost.credits ? <span className="flex items-center gap-0.5 font-semibold leading-4 tabular-nums" data-clip-take-cost="true"><SendCostAmount text={cost.credits} unit={cost.unit} /></span> : null}
      </>}
    </span>
    {label}
  </WorkbenchButton>
}

/**
 * 这一镜出过的每一版，点哪一版片子里就用哪一版；最右边再出一版。只换片子里的这一段，画布上的主图不动。
 * 放不下时最新的和「再出一版」总在眼前，旧的往左滚（从右往左排，滚动条的起点就在右边）。
 */
export function ClipVersions({ clip }: { clip: TimelineClip }): JSX.Element | null {
  const { t } = useTranslation()
  const node = useClipSourceNode(clip)
  const setTake = useWorkbenchStore((state) => state.setTimelineClipTake)
  const takes = React.useMemo(() => node ? listNodeResultVersions(node).filter((take) => take.type === clip.type && take.url) : [], [clip.type, node])
  const used = node && clipTake(clip, node)
  const usedId = used && resultIdentity(used)
  const usedTile = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { usedTile.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [usedId])
  if (!node) return null
  const again = Boolean(getGenerationNodeExecutionKind(node.kind))
  if (!again && takes.length < 2) return null
  return <InspectorRow label={t('timelinePreview.previewInspector.takes')} className="h-[118px] items-start pt-1.5 [&>span:first-child]:leading-[84px]">
    <div role="group" aria-label={t('timelinePreview.previewInspector.takes')} className="-mt-1.5 flex h-[118px] min-w-0 flex-1 flex-row-reverse gap-2 overflow-x-auto pl-[22px] pr-1 pt-1.5 [mask-image:linear-gradient(90deg,transparent,#000_22px)] [scrollbar-width:none]" data-clip-takes="true">
      {again ? <NextTake clip={clip} node={node} /> : null}
      {takes.map((take) => {
        const id = resultIdentity(take)
        const on = id === usedId
        return <WorkbenchButton
          key={id} variant="text" aria-pressed={on} data-clip-take={take.versionNo}
          ref={on ? usedTile : undefined}
          className={cn(TILE, on && 'font-semibold text-nomi-ink')}
          onClick={() => { if (!on) setTake(clip.id, take) }}
        >
          <span className={cn(FACE, on && 'shadow-[0_0_0_2px_var(--nomi-paper),0_0_0_4px_var(--nomi-ink)]')}>
            <ShotCover source={{ mediaType: clip.type === 'image' ? 'image' : 'video', url: take.url ?? '', thumbnailUrl: take.thumbnailUrl }} fit="cover" />
          </span>
          {isSampleFinalResult(take) ? t('generationCommon.sample.finalLabel') : t('generationCommon.versionCards.versionShort', { n: take.versionNo })}
        </WorkbenchButton>
      })}
    </div>
  </InspectorRow>
}
