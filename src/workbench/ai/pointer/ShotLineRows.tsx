// 新装的人那一组行（CheapFirst 板 rows.*）：一行一条，写谁、第几条、说什么；点了「生成」原地变成在出，出好变成那条的小图。
// 全摊开不折：放得下一列就一列，放不下两列（shotLineLayout）。画面、状态、去节点、行尾那颗小动作都是指向元素自己的那一份，这里只换排法。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlayFilled } from '../../../vendor/tablerIcons'
import { WorkbenchButton } from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { useStoryboardShotLabel } from '../../generation/list/storyboardLabels'
import { GenerationWaitingSurface } from '../../generationCanvas/nodes/GenerationWaitingSurface'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useHoverLink } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { narrateProgress } from '../../observability/narrate'
import { PointerFaceArt } from './NodePointer'
import { PointerRow, type NodePointerRowAccessory } from './NodePointerGroup'
import { nodePointerLocatable } from './nodePointerFace'
import { rowReceiptLine, rowStatusLine, usePointerModel, type NodePointerSubject, type PointerModel, type Translate } from './nodePointerModel'
import { useNodePointerStore } from './nodePointerStore'
import { revealNodeFromChat } from './revealNodeFromChat'
import { shotLineReferenceImage, shotLineWords } from './shotLineFacts'
import { shotLineLayout, type ShotLineLayout } from './shotLineLayout'

/** 对话流上下各留的 12px，和每两块之间的 12px（AgentPanelV4Panel 的 py-3 / gap-3）。 */
const FLOW_GAP = 12

function useShotLineLayout(count: number, sent: boolean): readonly [React.RefObject<HTMLDivElement | null>, ShotLineLayout] {
  const ref = React.useRef<HTMLDivElement>(null)
  const [layout, setLayout] = React.useState(() => shotLineLayout({ count, width: 360, room: 480, roomAlone: 540, sent }))
  React.useLayoutEffect(() => {
    const group = ref.current
    const flow = group?.closest<HTMLElement>('[data-v4-flow]')
    const block = group?.closest<HTMLElement>('[data-v4-block="generation-receipt-pointers"]')
    if (!group || !flow || !block) return undefined
    const measure = (): void => {
      if (!flow.clientHeight) return
      const roomAlone = flow.clientHeight - 2 * FLOW_GAP - (block.offsetHeight - group.offsetHeight)
      const above = block.previousElementSibling
      const room = roomAlone - (above instanceof HTMLElement ? above.offsetHeight + FLOW_GAP : 0)
      const next = shotLineLayout({ count, width: group.clientWidth, room, roomAlone, sent })
      setLayout((now) => (now.columns === next.columns && now.rowHeight === next.rowHeight && now.big === next.big ? now : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(flow)
    return () => observer.disconnect()
  }, [count, sent])
  return [ref, layout]
}

type LineState = Readonly<{ full: string; brief: string; percent?: string; failed?: true }>

/** 这一条走到哪了。行高写全，行矮只留一小段；等他点头的时候不写（确认卡正在问）。 */
function lineState(t: Translate, model: PointerModel, subject: NodePointerSubject, sent: boolean): LineState | null {
  const face = model.face
  if (face.kind === 'failed') {
    const reason = subject.outcome
    return { full: reason ?? t('agentPanelV4.spendCard.line.failedOpen'), brief: reason ?? t('agentPanelV4.spendCard.line.failed'), failed: true }
  }
  if (face.kind === 'result') return { full: t('agentPanelV4.spendCard.line.ready'), brief: '' }
  if (face.kind === 'removed') return { full: t('nodePointer.deleted'), brief: t('nodePointer.deleted') }
  if (face.kind === 'generating') {
    const { message, percent, phase } = face.feedback
    const shown = percent === undefined ? {} : { percent: `${Math.round(percent)}%` }
    return { full: message, brief: phase === 'generating' ? narrateProgress('generating') : message, ...shown }
  }
  const line = sent ? rowReceiptLine(model, t) : rowStatusLine(model, true)
  return line ? { full: line, brief: line } : null
}

function ShotLineThumb({ model, nodeId, layout }: { model: PointerModel; nodeId: string; layout: ShotLineLayout }): JSX.Element {
  const reference = useGenerationCanvasStore((state) => (model.node?.result ? '' : shotLineReferenceImage(state, nodeId)))
  const face = model.face
  const tall = layout.rowHeight - 8
  const side = Math.min(layout.columns === 2 ? 24 : 30, layout.rowHeight - 4)
  const size = !layout.big ? { width: side, height: side }
    : model.aspect < 1 ? { width: Math.round(tall * model.aspect), height: tall } : { width: tall, height: Math.round(tall / model.aspect) }
  const waiting = face.kind === 'generating' || (face.kind === 'production' && face.state.phase === 'queued')
  const art = waiting
    ? <GenerationWaitingSurface previewLabel="" statusLabel={model.status ?? undefined} {...(face.kind === 'generating' ? { percent: face.feedback.percent } : {})} />
    : face.kind !== 'result' && face.kind !== 'processing' && reference
      ? <img src={reference} alt="" draggable={false} className="absolute inset-0 size-full object-cover object-[50%_25%]" />
      : <PointerFaceArt model={model} size="thumb" located={false} />
  return (
    <span className="relative shrink-0 overflow-hidden rounded-nomi-sm bg-nomi-ink-05" style={size} aria-hidden="true">
      {art}
      {face.kind === 'result' && model.node?.kind === 'video' ? (
        <IconPlayerPlayFilled {...ICON_TIERS.corner} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-nomi-media-ink drop-shadow" />
      ) : null}
    </span>
  )
}

function ShotLine({ subject, index, count, layout, sent, accessory }: {
  subject: NodePointerSubject
  index: number
  count: number
  layout: ShotLineLayout
  sent: boolean
  accessory: NodePointerRowAccessory | null
}): JSX.Element {
  const { t } = useTranslation()
  const model = usePointerModel(subject)
  const number = useStoryboardShotLabel(model.node)?.number ?? index + 1
  const locatable = nodePointerLocatable(model.face)
  const located = useNodePointerStore((state) => state.locatedNodeId === subject.nodeId) && locatable
  const hover = useHoverLink(subject.nodeId, locatable)
  const words = shotLineWords(model.node)
  const said = 'said' in words
  const text = said ? t('agentPanelV4.spendCard.line.said', { words: words.said }) : words.scene || model.title || model.name
  const state = lineState(t, model, subject, sent)
  const two = layout.columns === 2
  const note = state ? '' : subject.note ?? ''
  const lead = note && subject.noteModel ? subject.noteModel : ''
  const row = (
    <WorkbenchButton
      title={[text, note, state?.full].filter(Boolean).join('\n')}
      aria-disabled={locatable ? undefined : true}
      data-node-pointer="line"
      data-node-pointer-id={subject.nodeId}
      data-node-pointer-face={model.face.kind}
      data-node-pointer-located={located ? 'true' : undefined}
      data-board="rows.line"
      onClick={() => { if (locatable) void revealNodeFromChat({ nodeId: subject.nodeId, label: model.shotText ?? model.name }) }}
      onPointerEnter={hover.on}
      onPointerLeave={hover.off}
      onFocus={hover.on}
      onBlur={hover.off}
      className={cn(
        'flex size-full min-w-0 justify-start rounded-nomi-sm border-0 bg-transparent text-left enabled:active:scale-100 text-body font-normal',
        two ? 'gap-[5px] px-[3px]' : 'gap-2.5 px-1.5',
        locatable ? 'hover:bg-nomi-ink-05 active:bg-nomi-ink-05' : 'cursor-default hover:bg-transparent active:bg-transparent',
        located && 'bg-nomi-ink-05',
        accessory && (accessory.pinned ? 'pr-14' : 'group-focus-within/pointer-row:pr-9 group-hover/pointer-row:pr-9'),
      )}
    >
      <ShotLineThumb model={model} nodeId={subject.nodeId} layout={layout} />
      <span className="shrink-0 text-right font-medium tabular-nums text-nomi-ink" style={{ minWidth: `${String(count).length}ch` }}>{number}</span>
      <span className={cn('min-w-0 flex-1', layout.big ? 'flex flex-col' : 'truncate', !said && 'text-nomi-ink-60', said && 'text-nomi-ink-80', model.face.kind === 'removed' && 'line-through')} data-line-said={said ? 'true' : 'false'}>
        {/* 中文「 左半边是空的，往外挪一点，和下面那行字对齐。 */}
        {layout.big ? <span className={cn('truncate', said && '[&:lang(zh)]:indent-[-0.45em]')}>{text}</span> : text}
        {layout.big && state ? (
          <span className={cn('flex gap-2 text-caption tabular-nums', state.failed ? 'text-nomi-danger-ink' : 'text-nomi-ink-60')} data-line-state="">
            <span className="min-w-0 truncate">{state.full}</span>
            {state.percent ? <span className="shrink-0">{state.percent}</span> : null}
          </span>
        ) : null}
      </span>
      {!layout.big && state && (state.percent || state.brief) ? (
        <span className={cn('max-w-[50%] shrink-0 truncate text-caption tabular-nums', state.failed ? 'text-nomi-danger-ink' : 'text-nomi-ink-60')} data-line-state="">{state.percent ?? state.brief}</span>
      ) : null}
      {note ? (
        <span className="flex max-w-[60%] shrink-0 whitespace-pre text-caption tabular-nums text-nomi-ink-80" data-line-note="">
          {lead && !two ? <span className="min-w-0 truncate">{lead}</span> : null}
          <span className={cn(lead && !two ? 'shrink-0' : 'min-w-0 truncate')}>{two ? note.slice(lead.length).replace(/^ · /, '') : note.slice(lead.length)}</span>
        </span>
      ) : null}
    </WorkbenchButton>
  )
  return accessory ? <PointerRow row={row} accessory={accessory} /> : <div className="min-w-0">{row}</div>
}

export function ShotLineRows({ subjects, sent, rowAccessory, sentence, children }: {
  subjects: readonly NodePointerSubject[]
  /** 这一批交出去了没有：没交的时候是「要出这几条」，交了就是「在出 / 好了」。 */
  sent: boolean
  rowAccessory: (index: number) => NodePointerRowAccessory | null
  /** 「3 条都发出去了，扣约 ¥1.83。」行高写得下每条走到哪时说这句；没有就说 children。 */
  sentence: string | null
  children: React.ReactNode
}): JSX.Element {
  const [ref, layout] = useShotLineLayout(subjects.length, sent)
  return (
    <>
      <div
        ref={ref}
        className="-mx-1.5 grid min-w-0 auto-cols-[minmax(0,1fr)] grid-flow-col gap-x-1.5"
        style={{ gridTemplateRows: `repeat(${Math.ceil(subjects.length / layout.columns)}, ${layout.rowHeight}px)` }}
        data-node-pointer-group="line"
        data-line-columns={layout.columns}
        data-line-big={layout.big ? 'true' : undefined}
        data-board="rows.group"
      >
        {subjects.map((subject, index) => (
          <ShotLine key={subject.nodeId || `line-${index}`} subject={subject} index={index} count={subjects.length} layout={layout} sent={sent} accessory={rowAccessory(index)} />
        ))}
      </div>
      {layout.big && sentence
        ? <p role="status" className="m-0 pt-1.5 text-body text-nomi-ink" data-v4-block="generation-sent-line" data-board="rows.sent">{sentence}</p>
        : children}
    </>
  )
}
