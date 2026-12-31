// 「指到的东西」的标签：全软件只有这一种长相。
//
// 用户写的话里、发出去以后的历史里、助手的回话里都是它；画布的卡、卡上圈的一处、时间轴的一段、片子的第几秒也都是它。
//   · 先靠小图认，字只写最短的那个名字；用户指的带号（①②③），和画布、时间轴上的号同一个样子。
//   · 停上去：那边那样东西一起亮，画布和时间轴都不动；再停一会儿出大图。
//   · 点它：带你过去，那边闪一下。
//   · 用户说出去的那句照发的那一刻写（名字、第几秒、那一版的小图），片子后来怎么改都不变；那张画面已经不是当时那张，就只留名字。
//   · 用户指过的东西没了：照指的时候叫什么写「镜 03（已删）」，连名字都没留下才只写「已删除」。
//     时间轴上那一段没了只写「这段不在时间轴上」：那一镜多半还在画布上，重新排进去的是另一段。助手说到、眼下不在的也只写「不在画布上」，不断言被删了（板 D4）。都点不动。
import type { TFunction } from 'i18next'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design/actions'
import { AnchoredPopover } from '../../../design/AnchoredPopover'
import { IconX } from '../../../vendor/tablerIcons'
import { cn } from '../../../utils/cn'
import { nodeDisplayName, type TimelineClipName } from '../../generation/list/storyboardLabels'
import { useDisplayShotLabel } from '../../generation/list/useDisplayShotLabel'
import type { GenerationNodeResult } from '../../generationCanvas/model/generationCanvasTypes'
import { listNodeMediaResults, resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { canvasImageSourceOf, canvasVideoPosterOf } from '../../generationCanvas/nodes/canvasImageSource'
import { getGenerationNodeIcon } from '../../generationCanvas/nodes/renderRegistry'
import type { RegionRect } from '../../../../electron/shared/imageRegion'
import type { PointedFacts } from '../../../../electron/shared/pointedContext'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useHoverLink } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { fullClipName } from '../../timeline/timelineClipFace'
import { timelineTimecodePrecise } from '../../timeline/timelineTimecode'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useTimelineClipName } from '../../timeline/useTimelineClipName'
import { useWorkbenchStore } from '../../workbenchStore'
import { ActionIcon } from '../v4/AgentPanelV4Icons'
import { PointedNumber } from './PointedNumber'
import { lightThing, ThingTagRemoval, unlightThing, usePointing, useThingGlow } from './pointedThings'
import { revealThing } from './revealThing'
import { parseThingUrl, type Thing } from '../../../../electron/shared/thingLink'
import { ClipPicture, StillPicture, type PictureSize } from './ThingPicture'

const SMALL: PictureSize = { height: 20 }
const BIG: PictureSize = { height: 160, widest: 216 }
const BIG_PICTURE_AFTER_MS = 280

type TagProps = Readonly<{ url: string; thing: Thing; n?: number; words?: string; was?: PointedFacts }>
type FaceProps = Omit<TagProps, 'was'> & Readonly<{
  /** 最短的名字；空 = 说不出名字。已经发出去的那句给的是当时的名字，东西没了也有。 */
  name: string
  /** 名字后面淡一号的几个字（时间轴上的几秒）。 */
  note?: string
  /** 大图下面那一两行：全名，和它在时间轴上从几秒到几秒。 */
  full: readonly string[]
  gone?: boolean
  picture: (size: PictureSize) => JSX.Element | null
}>

function TagFace({ url, thing, n, words, name, note, full, gone = false, picture }: FaceProps): JSX.Element {
  const { t } = useTranslation()
  const remove = React.useContext(ThingTagRemoval)
  const ref = React.useRef<HTMLSpanElement>(null)
  const { hot, flash } = useThingGlow(thing)
  const [big, setBig] = React.useState(false)
  // 整张卡：画布上那张卡跟着亮，走画布已有的那一条。
  const card = useHoverLink(thing.kind === 'node' ? thing.nodeId : '', thing.kind === 'node' && !gone)
  const timer = React.useRef<number | undefined>(undefined)
  const enter = (): void => {
    if (gone) return
    card.on()
    lightThing(thing)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setBig(true), BIG_PICTURE_AFTER_MS)
  }
  const leave = React.useCallback((): void => {
    window.clearTimeout(timer.current)
    setBig(false)
    card.off()
    unlightThing(thing)
  }, [card, thing])
  const leaveRef = React.useRef(leave)
  React.useEffect(() => { leaveRef.current = leave })
  React.useEffect(() => () => leaveRef.current(), [])
  // 正写着的这句还没发出去，就记住它在的时候叫什么。
  const [seen, setSeen] = React.useState('')
  if (!gone && name && name !== seen) setSeen(name)
  // 带号的是用户自己指的，指的时候它在；没号的是助手说到的，编号可能从来就没上过画布。
  const called = words || (n ? name || seen : '')
  const where = t(thing.kind === 'clip' ? 'agentPanelV4.pointing.notOnTimeline' : !n ? 'agentPanelV4.pointing.notOnCanvas' : called ? 'agentPanelV4.pointing.deleted' : 'nodePointer.deleted')
  const spoken = gone ? called || where : name || t('nodePointer.untitled')
  const aside = gone ? (called ? where : undefined) : note
  return (
    <span ref={ref} contentEditable={false} data-thing-tag={thing.kind} data-thing-url={url} data-hot={hot || undefined} data-flash={flash || undefined}
      className="group/thing relative -top-px mx-0.5 my-0.5 inline-flex align-middle" onPointerEnter={enter} onPointerLeave={leave}>
      <WorkbenchButton variant="text" size="xs" disabled={gone} aria-label={[n, spoken, aside].filter(Boolean).join(' ')}
        tabIndex={remove ? -1 : undefined}
        onFocus={remove ? undefined : enter} onBlur={remove ? undefined : leave}
        onMouseDown={remove ? (event) => event.preventDefault() : undefined}
        onClick={() => { leave(); void revealThing(thing, spoken) }}
        className={cn('h-6 max-w-[220px] gap-1 rounded-nomi-sm bg-nomi-paper px-0.5 text-caption leading-none text-nomi-ink',
          gone ? 'pr-1.5 text-nomi-ink-40 ring-1 ring-inset ring-nomi-line hover:text-nomi-ink-40 disabled:cursor-default disabled:opacity-100'
            : flash ? '[box-shadow:0_0_0_1.5px_var(--nomi-ink),0_0_0_5px_color-mix(in_oklab,var(--nomi-ink)_12%,transparent)]'
              : hot ? '[box-shadow:0_0_0_1.5px_var(--nomi-ink)]' : '[box-shadow:0_0_0_1px_var(--nomi-line)]')}>
        {n ? <PointedNumber n={n} className={cn('ml-0.5', gone && 'bg-nomi-ink-30')} /> : null}
        {gone ? null : picture(SMALL)}
        <span className={cn('truncate', n || !gone ? 'pl-0.5' : 'pl-1.5', !aside && 'pr-1')}>{spoken}</span>
        {aside ? <span className={cn('shrink-0 pr-1 font-normal tabular-nums', !gone && 'text-nomi-ink-60')}>{aside}</span> : null}
      </WorkbenchButton>
      {remove ? (
        <WorkbenchIconButton iconTier="corner" icon={<IconX aria-hidden="true" />} label={t('agentPanelV4.pointing.remove', { name: spoken })} title="" tabIndex={-1} data-thing-remove=""
          onMouseDown={(event) => event.preventDefault()} onClick={() => remove(url)}
          className="absolute -right-2 -top-2 hidden size-4 rounded-pill bg-nomi-ink text-nomi-paper before:absolute before:-inset-1 hover:bg-nomi-ink hover:text-nomi-paper group-hover/thing:grid [&>svg]:size-[10px]" />
      ) : null}
      {big ? (
        <AnchoredPopover anchorRef={ref} gap={8} side="top" passThrough>
          <span data-thing-big="" className="block w-min rounded-nomi border border-nomi-line bg-nomi-paper p-1 text-caption text-nomi-ink-80 shadow-nomi-md">
            {picture(BIG)}
            {full.map((line) => <span key={line} className="block w-0 min-w-full px-1 pt-1 tabular-nums last:pb-0.5">{line}</span>)}
          </span>
        </AnchoredPopover>
      ) : null}
    </span>
  )
}

const shortName = (name: TimelineClipName): string => fullClipName({ ...name, title: '' }) || name.title
/** 发的时候记下的是全名（「镜 03 · 桌上那一杯」）；标签照旧写最短的：有镜号就到镜号为止。换过界面语言也认得出。 */
function shortOf(full: string, t: TFunction): string {
  const parts = full.split(' · ')
  const shot = parts.findIndex((part) => ['zh-CN', 'en'].some((lng) => part === t('generationList.shot', { index: /\d+/.exec(part)?.[0] ?? '', lng })))
  return shot < 0 ? full : parts.slice(0, shot + 1).join(' · ')
}

function pictureUrl(result: GenerationNodeResult | undefined): string {
  return (result?.type === 'video' ? canvasVideoPosterOf(result) : canvasImageSourceOf(result)) ?? ''
}

/** 圈住的一处：小图只露那一块，大图是整张加上那个框。 */
function AreaPicture({ src, box, size }: { src: string; box: RegionRect; size: PictureSize }): JSX.Element {
  if (size === SMALL) return <StillPicture src={src} box={box} size={size} />
  return (
    <span className="relative block w-fit">
      <StillPicture src={src} size={size} />
      <span aria-hidden="true" className="absolute [box-shadow:inset_0_0_0_1.5px_var(--nomi-media-ink),0_0_0_1px_var(--nomi-media-veil)]"
        style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }} />
    </span>
  )
}

function CanvasTag({ thing, was, ...tag }: TagProps & { thing: Extract<Thing, { kind: 'node' | 'area' }> }): JSX.Element {
  const { t } = useTranslation()
  const take = thing.take ?? was?.resultId
  const node = useGenerationCanvasStore(useShallow((state) => {
    const found = selectCanvasNodeById(state, thing.nodeId)
    if (!found) return { here: false, ready: state.isReady, title: '', kind: null, src: '' }
    const shown = take ? listNodeMediaResults(found).find((entry) => resultIdentity(entry) === take) : was ? undefined : found.result
    // 指的那一版后来删了：不拿别的图顶上。
    return { here: true, ready: true, title: found.title ?? '', kind: take && !shown ? null : found.kind, src: pictureUrl(shown) }
  }))
  const label = useDisplayShotLabel(thing.nodeId)
  const live = usePointing((state) => (state.live?.url === tag.url ? state.live.box : null))
  const now = nodeDisplayName(node.title, label, t)
  const box = thing.kind === 'area' ? live ?? thing.box : null
  const KindIcon = node.kind && getGenerationNodeIcon(node.kind)
  return (
    <TagFace {...tag} thing={thing} name={tag.words || (was ? shortOf(was.name, t) : shortName(now))} full={[(was ? was.name : fullClipName(now)) || t('nodePointer.untitled')]} gone={node.ready && !node.here}
      picture={(size) => (!node.src ? KindIcon && <KindIcon size={14} stroke={1.8} aria-hidden="true" /> : box ? <AreaPicture src={node.src} box={box} size={size} /> : <StillPicture src={node.src} size={size} />)} />
  )
}

const clipById = (id: string) => (state: { timeline: { tracks: readonly { clips: readonly TimelineClip[] }[] } }): TimelineClip | undefined =>
  state.timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)

function ClipTag({ thing, was, ...tag }: TagProps & { thing: Extract<Thing, { kind: 'clip' }> }): JSX.Element {
  const { t } = useTranslation()
  const clip = useWorkbenchStore(clipById(thing.clipId))
  const fps = useWorkbenchStore((state) => state.timeline.fps) || 30
  const now = useTimelineClipName(clip)
  const [from, to] = (was?.seconds?.map((seconds) => Math.round(seconds * fps)) ?? [clip?.startFrame ?? 0, clip?.endFrame ?? 0])
    .map((frame) => timelineTimecodePrecise(frame, fps, true))
  // 这一段里换了别的画面：不拿它顶当时那张。
  const swapped = Boolean(was && clip) && (was?.picture ? clip?.url !== was.picture.url : Boolean(was?.fromNodeId) && clip?.sourceNodeId !== was?.fromNodeId)
  return (
    <TagFace {...tag} thing={thing} name={tag.words || (was ? shortOf(was.name, t) : shortName(now))} gone={!clip}
      note={from} full={[was ? was.name : fullClipName(now), `${from}–${to}`].filter(Boolean)}
      picture={(size) => (swapped ? null : clip && (clip.type === 'video' || clip.type === 'image') ? <ClipPicture clip={clip} size={size} /> : <ActionIcon action={clip?.type === 'audio' ? 'audio' : 'document'} />)} />
  )
}

function TimeTag({ thing, ...tag }: TagProps & { thing: Extract<Thing, { kind: 'time' }> }): JSX.Element {
  const fps = useWorkbenchStore((state) => state.timeline.fps) || 30
  const frame = Math.round(thing.seconds * fps)
  const clip = useWorkbenchStore((state) => state.timeline.tracks.flatMap((track) => track.clips)
    .find((entry) => (entry.type === 'video' || entry.type === 'image') && entry.startFrame <= frame && frame < entry.endFrame))
  const at = timelineTimecodePrecise(frame, fps, true)
  return <TagFace {...tag} thing={thing} name={at} full={[at]} picture={(size) => (clip ? <ClipPicture clip={clip} size={size} /> : null)} />
}

/** 一条链接画成一枚标签。`words` = 回话里写的那几个字（东西还在就照它叫）；`was` = 已经发出去的那句，它当时是什么样。 */
export function ThingTag({ url, words, was }: { url: string; words?: string; was?: PointedFacts }): JSX.Element | null {
  const link = React.useMemo(() => parseThingUrl(url), [url])
  if (!link) return null
  const { thing, n } = link
  if (thing.kind === 'clip') return <ClipTag url={url} thing={thing} n={n} words={words} was={was} />
  if (thing.kind === 'time') return <TimeTag url={url} thing={thing} n={n} words={words} />
  return <CanvasTag url={url} thing={thing} n={n} words={words} was={was} />
}
