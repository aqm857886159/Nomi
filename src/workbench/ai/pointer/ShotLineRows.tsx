// 对话里那一组（CheapFirst 板 rows.*）：一行一条，写谁、第几条、说什么；点了「生成」原地变成在出，出好变成那条的小图。
// 全摊开不折：放得下一列就一列，放不下两列（shotLineLayout）。画面、状态、去节点都读指向元素的那一份事实，这里只管一行怎么摆。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { IconPlayerPlayFilled } from '../../../vendor/tablerIcons'
import { WorkbenchButton } from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { useStoryboardShotLabel } from '../../generation/list/storyboardLabels'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import { remadeShotNumber } from '../../generationCanvas/nodes/shotTable/remadeShots'
import { GenerationWaitingSurface } from '../../generationCanvas/nodes/GenerationWaitingSurface'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useHoverLink } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { narrateProgress } from '../../observability/narrate'
import { PointerFaceArt, PointerTitle } from './NodePointer'
import { nodePointerLocatable, nodePointerTitleTails } from './nodePointerFace'
import { pointerReadout, rowStateLine, usePointerModel, type NodePointerSubject, type PointerModel, type Translate } from './nodePointerModel'
import { useNodePointerStore } from './nodePointerStore'
import { revealNodeFromChat } from './revealNodeFromChat'
import { shotLineReferenceImage, shotLineWords } from './shotLineFacts'
import { shotLineLayout, type ShotLineLayout } from './shotLineLayout'

export type NodePointerRowAccessory = Readonly<{
  /** 宿主的那颗按钮本身（不带定位、不带藏起来的样式）。 */
  action: React.ReactNode
  /** 常驻（「恢复」）；false = 悬停 / 聚焦这一行时才露出来（「不生成 ×」）。 */
  pinned: boolean
  /** 这一行淡下去（盖在行上，不挡点击：行照样点了去节点）。 */
  dimmed: boolean
}>

/**
 * 挂了小动作的那一行。小动作是行的兄弟、不是行里的按钮（行本身是按钮，按钮里不能套按钮），压在行尾让出来的那一截上。
 * 藏着的时候不接点击（看不见的钮不许挡住行尾）；键盘从行 Tab 一下就走到它，聚焦落在这一行里它就露出来——
 * 「看得见才点得到」对鼠标和键盘是同一条。
 */
function PointerRow({ row, accessory }: { row: React.ReactNode; accessory: NodePointerRowAccessory }): JSX.Element {
  return (
    <div
      // 淡下去的那一行（去掉了、不生成）整行铺一层浅灰底，字照常可读（SpendAskSplit 板 chat.rows.exclude 的 `.rw.off`）。
      className={cn('group/pointer-row relative min-w-0', accessory.dimmed && '[&>button]:bg-nomi-ink-10')}
      data-node-pointer-row=""
      data-accessory-pinned={accessory.pinned ? 'true' : undefined}
      data-node-pointer-row-dimmed={accessory.dimmed ? 'true' : undefined}
    >
      {row}
      <span
        className={cn(
          // 行会收到 24 高，小钮的点击区跟着收：不许盖到上下两行。
          'absolute inset-y-0 right-1 z-[5] flex items-center transition-opacity [&>button]:max-h-full',
          !accessory.pinned &&
            'pointer-events-none opacity-0 group-focus-within/pointer-row:pointer-events-auto group-focus-within/pointer-row:opacity-100 group-hover/pointer-row:pointer-events-auto group-hover/pointer-row:opacity-100',
        )}
        data-node-pointer-row-accessory=""
      >
        {accessory.action}
      </span>
    </div>
  )
}

/** 对话流上下各留的 12px，和每两块之间的 12px（AgentPanelV4Panel 的 py-3 / gap-3）。 */
const FLOW_GAP = 12

function useShotLineLayout(count: number, sent: boolean): readonly [React.RefObject<HTMLDivElement | null>, ShotLineLayout] {
  const ref = React.useRef<HTMLDivElement>(null)
  const [layout, setLayout] = React.useState(() => shotLineLayout({ count, width: 360, room: 480, roomAlone: 540, sent }))
  React.useLayoutEffect(() => {
    const group = ref.current
    const flow = group?.closest<HTMLElement>('[data-v4-flow]')
    const block = group?.closest<HTMLElement>('[data-v4-block="generation-receipt-pointers"],[data-v4-block="storyboard-drafts"]')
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
    const reason = subject.outcome ?? face.feedback.message
    return { full: reason, brief: reason, failed: true }
  }
  if (face.kind === 'result') return { full: t('agentPanelV4.spendCard.line.ready'), brief: '' }
  // 说不出是哪一条时，名字那里已经写着「已删除」了。
  if (face.kind === 'removed') return model.shotText || model.title ? { full: t('nodePointer.deleted'), brief: t('nodePointer.deleted') } : null
  if (face.kind === 'generating') {
    const { message, percent, phase } = face.feedback
    const shown = percent === undefined ? {} : { percent: `${Math.round(percent)}%` }
    return { full: message, brief: phase === 'generating' ? narrateProgress('generating') : message, ...shown }
  }
  const line = rowStateLine(model, sent, t)
  return line ? { full: line, brief: line } : null
}

function ShotLineThumb({ model, nodeId, layout }: { model: PointerModel; nodeId: string; layout: ShotLineLayout }): JSX.Element {
  const reference = useGenerationCanvasStore((state) => (model.node?.result ? '' : shotLineReferenceImage(state, nodeId)))
  const face = model.face
  const tall = layout.rowHeight - 8
  const side = Math.min(layout.columns === 2 ? 24 : 30, layout.rowHeight - 4)
  // 横的画面最宽 80：再宽就把字挤没了。
  const wide = Math.min(80, Math.round(tall * model.aspect))
  const size = layout.big ? { width: wide, height: Math.round(wide / model.aspect) } : { width: side, height: side }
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

/** 这一条说什么：有人说话写提示词里引号里的那句，没有写画面；没有号的（图、声音）写名字；节点没了写它原来是哪一镜、叫什么。 */
function lineText(t: Translate, model: PointerModel, number: number | null): { said: boolean; text: string } {
  const words = shotLineWords(model.node)
  if ('said' in words) return { said: true, text: t('agentPanelV4.spendCard.line.said', { words: words.said }) }
  const text = number === null ? model.title || words.scene : words.scene || model.title
  return { said: false, text: (model.node && text) || model.name }
}

/** 行尾：走到哪了，或者和别的条不一样的那几样（两列时窄，只留参数、让出型号）。 */
function LineTail({ state, note, noteModel, two }: { state: LineState | null; note: string; noteModel?: string; two: boolean }): JSX.Element | null {
  if (state) {
    const text = state.percent ?? state.brief
    return text ? <span className={cn('max-w-[50%] shrink-0 truncate text-caption tabular-nums', state.failed ? 'text-nomi-danger-ink' : 'text-nomi-ink-60')} data-line-state="">{text}</span> : null
  }
  if (!note) return null
  const lead = noteModel ?? ''
  const rest = note.slice(lead.length)
  return (
    <span className="flex max-w-[60%] shrink-0 whitespace-pre text-caption tabular-nums text-nomi-ink-80" data-line-note="">
      {lead && !two ? <span className="min-w-0 truncate">{lead}</span> : null}
      <span className={cn(lead && !two ? 'shrink-0' : 'min-w-0 truncate')}>{two ? rest.replace(/^ · /, '') : rest}</span>
    </span>
  )
}

function ShotLine({ subject, index, count, layout, sent, accessory, tailFrom }: {
  subject: NodePointerSubject
  index: number
  count: number
  layout: ShotLineLayout
  sent: boolean
  accessory: NodePointerRowAccessory | null
  /** 只写名字的那几行：从第几个字起和别的行不一样（前面那截先截）。 */
  tailFrom: number
}): JSX.Element {
  const { t } = useTranslation()
  const model = usePointerModel(subject)
  const shotNumber = useStoryboardShotLabel(model.node)?.number
  const filmNumber = useGenerationCanvasStore(state => remadeShotNumber(selectCanvasNodeById(state, subject.nodeId), state.nodes))
  const kind = model.node && getGenerationNodeExecutionKind(model.node.kind)
  // 视频一定有第几条；图和声音是一样东西（「外卖员小周」），没排进分镜就没有号。节点没了，名字里带着它原来是哪一镜。
  const number = shotNumber ?? filmNumber ?? (kind === 'video' ? index + 1 : null)
  const locatable = nodePointerLocatable(model.face)
  const located = useNodePointerStore((state) => state.locatedNodeId === subject.nodeId) && locatable
  const hover = useHoverLink(subject.nodeId, locatable)
  const { said, text } = lineText(t, model, number)
  // 有第几条的行，几条分得清；只写名字的，几个名字开头一样时先截开头。
  const shown = !said && number === null && text === model.title ? <PointerTitle title={text} tailFrom={tailFrom} /> : text
  const struck = model.face.kind === 'removed' && 'line-through'
  const state = lineState(t, model, subject, sent)
  const two = layout.columns === 2
  const note = state ? '' : subject.note ?? ''
  const row = (
    <WorkbenchButton
      title={[text, note, state?.full].filter(Boolean).join('\n')}
      aria-label={pointerReadout(t, { ...model, name: model.node ? [number, text].filter(Boolean).join(' ') : model.name }, subject.outcome)}
      aria-disabled={locatable ? undefined : true}
      data-node-pointer="line"
      data-node-pointer-id={subject.nodeId}
      data-node-pointer-face={model.face.kind}
      data-node-pointer-located={located ? 'true' : undefined}
      data-node-pointer-hot={hover.hot && locatable ? 'true' : undefined}
      data-board="rows.line"
      // 还没交的，点这一行是去改它：选中，生成框当场打开。交出去的只去看一眼。
      onClick={() => { if (locatable) void revealNodeFromChat({ nodeId: subject.nodeId, label: model.shotText ?? model.name, select: !sent }) }}
      onPointerEnter={hover.on}
      onPointerLeave={hover.off}
      onFocus={hover.on}
      onBlur={hover.off}
      className={cn(
        'flex size-full min-w-0 justify-start rounded-nomi-sm border-0 bg-transparent text-left enabled:active:scale-100 text-body font-normal',
        two ? 'gap-[5px] px-[3px]' : 'gap-2.5 px-1.5',
        locatable ? 'hover:bg-nomi-ink-05 active:bg-nomi-ink-05' : 'cursor-default hover:bg-transparent active:bg-transparent',
        (located || (hover.hot && locatable)) && 'bg-nomi-ink-05',
        accessory && (accessory.pinned ? 'pr-14' : 'group-focus-within/pointer-row:pr-9 group-hover/pointer-row:pr-9'),
      )}
    >
      <ShotLineThumb model={model} nodeId={subject.nodeId} layout={layout} />
      {number === null ? null : <span className="shrink-0 text-right font-medium tabular-nums text-nomi-ink" style={{ minWidth: `${String(count).length}ch` }} data-line-number="">{number}</span>}
      <span
        className={cn('min-w-0 flex-1', layout.big ? 'flex flex-col' : 'truncate', !locatable ? 'text-nomi-ink-40' : said ? 'text-nomi-ink-80' : number === null ? 'text-nomi-ink' : 'text-nomi-ink-60')}
        data-line-said={said ? 'true' : 'false'}
      >
        {/* 中文「 左半边是空的，往外挪一点，和下面那行字对齐。 */}
        {layout.big
          ? <span className={cn('truncate', said && '[&:lang(zh)]:indent-[-0.45em]', struck)}>{shown}</span>
          : struck ? <span className={struck}>{shown}</span> : shown}
        {layout.big && state ? (
          <span className={cn('flex gap-2 text-caption tabular-nums', state.failed ? 'text-nomi-danger-ink' : 'text-nomi-ink-60')} data-line-state="">
            <span className="min-w-0 truncate">{state.full}</span>
            {state.percent ? <span className="shrink-0">{state.percent}</span> : null}
          </span>
        ) : null}
      </span>
      <LineTail state={layout.big ? null : state} note={note} noteModel={subject.noteModel} two={two} />
    </WorkbenchButton>
  )
  return accessory ? <PointerRow row={row} accessory={accessory} /> : <div className="min-w-0">{row}</div>
}

export function ShotLineRows({ subjects, sent, rowAccessory, sentence, children }: {
  subjects: readonly NodePointerSubject[]
  /** 这一批交出去了没有：没交的时候是「要出这几条」，交了就是「在出 / 好了」。 */
  sent: boolean
  rowAccessory: (index: number) => NodePointerRowAccessory | null
  /** 「3 条都发出去了，扣约 2.72 积分。」行高写得下每条走到哪时说这句；没有就说 children。 */
  sentence: string | null
  children: React.ReactNode
}): JSX.Element {
  const [ref, layout] = useShotLineLayout(subjects.length, sent)
  const names = useGenerationCanvasStore(useShallow((state) => subjects.map((subject) => selectCanvasNodeById(state, subject.nodeId)?.title?.trim() ?? '')))
  const tails = React.useMemo(() => nodePointerTitleTails(names), [names])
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
          <ShotLine key={subject.nodeId || `line-${index}`} subject={subject} index={index} count={subjects.length} layout={layout} sent={sent} accessory={rowAccessory(index)} tailFrom={tails[index] ?? 0} />
        ))}
      </div>
      {layout.big && sentence
        ? <p role="status" className="m-0 pt-1.5 text-body text-nomi-ink" data-v4-block="generation-sent-line" data-board="rows.sent">{sentence}</p>
        : children}
    </>
  )
}
