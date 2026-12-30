// 画布一张卡上「指到的东西」那一层：圈着的框、号，和「指一处」按下时接手的那只鼠标。
//
// 框是从句子里读出来的（pointedThings）：句子里删掉那枚标签，这里就没了；拖着改大小，句子里那枚小图跟着变、号不变。
// 框的长相和拖法跟「改一块」是同一个（RegionBox / draggedRect），不另画一种。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { resultIdentity } from '../../generationCanvas/model/nodeResultLifecycle'
import { canvasImageSourceOf, canvasVideoPosterOf } from '../../generationCanvas/nodes/canvasImageSource'
import { useNodeOutsideRowsHidden } from '../../generationCanvas/nodes/nodeOutsideRows'
import { readNodeCardInfoHeight } from '../../generationCanvas/nodes/nodeSizing'
import { draggedRect, type RectHold } from '../../generationCanvas/nodes/render/cropGridGeometry'
import { RegionBox } from '../../generationCanvas/nodes/render/ImageCropGridOverlay'
import { useContainedImageBox } from '../../generationCanvas/nodes/render/useContainedImageBox'
import { useCanvasLiveZoom } from '../../generationCanvas/reactFlow/canvasViewportScale'
import { regionFromDrag } from '../../generationCanvas/regionEdit/regionEdit'
import { MIN_REGION_SIDE, type PixelSize, type RegionRect } from '../../../../electron/shared/imageRegion'
import { cn } from '../../../utils/cn'
import { PointedNumber } from './PointedNumber'
import { lightThing, moveArea, pointAt, unlightThing, usePointing, useThingGlow, useThingsOnNode } from './pointedThings'
import { sameThing, type Thing, type ThingInText } from '../../../../electron/shared/thingLink'
import { useLitFromHost } from './useLitFromHost'

type Area = Extract<Thing, { kind: 'area' }>
const isArea = (thing: Thing | null, nodeId: string): thing is Area => thing?.kind === 'area' && thing.nodeId === nodeId

/** 手抖几个像素不算画框：那是「点了这张卡」。 */
const DRAW_SLOP = 4

type LayerProps = Readonly<{ node: GenerationCanvasNode; things: readonly ThingInText[]; pointing: boolean; named: Area | null }>

function useLayer(node: GenerationCanvasNode): LayerProps | null {
  const things = useThingsOnNode(node.id)
  const pointing = usePointing((state) => state.pointing)
  // 句子里没有、但此刻被点名的那一处（历史里、助手回话里的标签）：也给他看是哪一块。
  const named = usePointing((state) => (isArea(state.flash, node.id) ? state.flash : isArea(state.lit, node.id) ? state.lit : null))
  return pointing || things.length || named ? { node, things, pointing, named } : null
}

/**
 * 画布上的一张卡。挂在卡的外壳上（GenerationFlowNodeView），不挂在卡面里：整卡、缩远后的简图、还没读完的卡
 * 都是同一个外壳，所以「指一处」按下时没有哪张卡接不住（2026-12-31：挂在整卡的卡面里，缩到 40% 以下就把卡拖走了）。
 */
export function PointedOnCanvasCard({ node, height }: { node: GenerationCanvasNode; height: number }): JSX.Element | null {
  const layer = useLayer(node)
  return layer ? <CanvasLayer {...layer} height={height - readNodeCardInfoHeight(node)} /> : null
}

/** 分镜表里打开的那张大图。 */
export function PointedOnDetail({ node }: { node: GenerationCanvasNode }): JSX.Element | null {
  const layer = useLayer(node)
  return layer ? <Layer {...layer} zoom={1} /> : null
}

function CanvasLayer(props: LayerProps & { height: number }): JSX.Element {
  const titleHidden = useNodeOutsideRowsHidden()
  return <Layer {...props} zoom={useCanvasLiveZoom()} title={!titleHidden} />
}

/** 按住的那一下：从哪开始、抓着哪一个框（没有就是在画新的）、松手前到了哪。 */
type Press = { x: number; y: number; at: Readonly<{ x: number; y: number }>; held: Readonly<{ entry: ThingInText & { thing: Area }; hold: RectHold }> | null; moved: boolean; box: RegionRect | null }

/** `height` = 图占多高（下面带资料的卡只有上半截是图）；`title` = 标题行也归它接，不然按在标题上会把卡拖走。 */
function Layer({ node, things, pointing, named, zoom, height, title = false }: LayerProps & { zoom: number; height?: number; title?: boolean }): JSX.Element {
  const layer = React.useRef<HTMLDivElement>(null)
  const ref = React.useRef<HTMLDivElement>(null)
  const [natural, setNatural] = React.useState<PixelSize | null>(null)
  const stage = useContainedImageBox(ref, natural)
  const press = React.useRef<Press | null>(null)
  const [drawing, setDrawing] = React.useState<RegionRect | null>(null)
  // 视频圈的是封面那一格：圈的时候就把封面盖上来，他看着圈的和发给助手的是同一张。
  const poster = canvasVideoPosterOf(node.result)
  const src = canvasImageSourceOf(node.result) ?? poster
  const take = node.result ? resultIdentity(node.result) : ''
  const whole = things.find((entry) => entry.thing.kind === 'node')
  useLitFromHost(layer, whole?.thing ?? null)

  // 换了一版，框说的是旧的那张图：不画在新图上，句子里那枚照样认得出是哪一版的哪一块。
  const areas = things.filter((entry): entry is ThingInText & { thing: Area } => isArea(entry.thing, node.id) && entry.thing.take === take)
  const loose = named && named.take === take && !areas.some((entry) => sameThing(entry.thing, named)) ? named : null

  const pointIn = (event: React.PointerEvent): { x: number; y: number } | null => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect || !stage || !rect.width) return null
    const scale = rect.width / (ref.current!.offsetWidth || rect.width)
    return { x: ((event.clientX - rect.left) / scale - stage.left) / stage.width, y: ((event.clientY - rect.top) / scale - stage.top) / stage.height }
  }
  const begin = (held: Press['held']) => (event: React.PointerEvent): void => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const at = pointIn(event)
    if (!at) return
    event.currentTarget.setPointerCapture(event.pointerId)
    press.current = { x: event.clientX, y: event.clientY, at, held, moved: false, box: null }
  }
  const move = (event: React.PointerEvent): void => {
    const pressed = press.current
    if (!pressed) return
    event.stopPropagation()
    if (!pressed.moved && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= DRAW_SLOP) return
    const at = pointIn(event)
    if (!at) return
    pressed.moved = true
    if (pressed.held) {
      const { entry, hold } = pressed.held
      const from = { x: entry.thing.box.x, y: entry.thing.box.y, w: entry.thing.box.width, h: entry.thing.box.height }
      const to = draggedRect(from, hold, at.x - pressed.at.x, at.y - pressed.at.y, MIN_REGION_SIDE)
      pressed.box = { x: to.x, y: to.y, width: to.w, height: to.h }
      usePointing.setState({ live: { url: entry.url, box: pressed.box } })
    } else if (src) {
      pressed.box = regionFromDrag(pressed.at, at)
      setDrawing(pressed.box)
    }
  }
  const finish = (event: React.PointerEvent): void => {
    const pressed = press.current
    if (!pressed) return
    event.stopPropagation()
    press.current = null
    setDrawing(null)
    if (event.type === 'pointercancel') { usePointing.setState({ live: null }); return }
    if (pressed.held) {
      if (pressed.box) {
        moveArea(pressed.held.entry, pressed.box)
        // 鼠标还停在它上面：换了位置也还是亮着的那一个，接着就能再拉。
        lightThing({ ...pressed.held.entry.thing, box: pressed.box })
      }
      usePointing.setState({ live: null })
      return
    }
    if (pressed.box) pointAt({ kind: 'area', nodeId: node.id, take, box: pressed.box })
    // 没有图的卡（文字、空卡）拖了也算指着这张卡，不许没反应。
    else pointAt({ kind: 'node', nodeId: node.id })
  }
  const swallow = (event: React.MouseEvent): void => event.stopPropagation()

  return (
    <div ref={layer} data-pointed-layer={node.id} data-pointing={pointing || undefined}
      className={cn('absolute inset-0 z-[15] select-none', pointing ? 'nodrag generation-canvas-react-flow__no-pan cursor-crosshair touch-none' : 'pointer-events-none')}
      onPointerDown={pointing ? begin(null) : undefined} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
      onClick={swallow} onDoubleClick={swallow}>
      {title && pointing ? <span className="absolute inset-x-0 bottom-full h-[34px]" /> : null}
      <div ref={ref} className="absolute inset-x-0 top-0" style={{ height: height ?? '100%' }}>
        {src ? <img src={src} alt="" draggable={false} className={poster && pointing ? 'absolute inset-0 size-full rounded-nomi object-contain' : 'hidden'}
        onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} /> : null}
      {stage ? (
        <div className="absolute" style={{ left: stage.left, top: stage.top, width: stage.width, height: stage.height }}>
          {whole ? <PointedNumber n={whole.n ?? 1} className={ON_PICTURE} style={{ left: 8 / zoom, top: 8 / zoom, transform: `scale(${1 / zoom})`, transformOrigin: 'left top' }} /> : null}
          {areas.map((entry) => <AreaBox key={entry.n ?? entry.url} entry={entry} stage={stage} zoom={zoom} begin={(hold) => begin({ entry, hold })} />)}
          {loose ? <StillBox box={loose.box} stage={stage} zoom={zoom} bright /> : null}
          {drawing ? <StillBox box={drawing} stage={stage} zoom={zoom} /> : null}
        </div>
      ) : null}
      </div>
    </div>
  )
}

const ON_PICTURE = 'absolute [box-shadow:0_0_0_1.5px_var(--nomi-paper)]'
const NO_DRAG = () => () => undefined
type Stage = NonNullable<ReturnType<typeof useContainedImageBox>>

/** 只给看的框：正在画的、别处点名的。 */
function StillBox({ box, stage, zoom, bright = false }: { box: RegionRect; stage: Stage; zoom: number; bright?: boolean }): JSX.Element {
  const { t } = useTranslation()
  return (
    <span className="pointer-events-none">
      <RegionBox region={{ rect: box, away: false, busy: false, zoom, label: t('agentPanelV4.pointing.area') }} stage={stage} grips={false} beginDrag={NO_DRAG} />
      {bright ? <Halo box={box} zoom={zoom} wide /> : null}
    </span>
  )
}

/** 亮起来：框外一圈淡白；刚点到、刚过去的那一下宽一点，一眼找得到。 */
function Halo({ box, zoom, wide = false }: { box: RegionRect; zoom: number; wide?: boolean }): JSX.Element {
  return <span aria-hidden="true" data-pointed-halo="" className="pointer-events-none absolute transition-shadow duration-nomi-normal"
    style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%`, boxShadow: `0 0 0 ${(wide ? 9 : 4) / zoom}px color-mix(in oklab, var(--nomi-media-ink) 45%, transparent)` }} />
}

function AreaBox({ entry, stage, zoom, begin }: {
  entry: ThingInText & { thing: Area }; stage: Stage; zoom: number; begin: (hold: RectHold) => (event: React.PointerEvent) => void
}): JSX.Element {
  const { t } = useTranslation()
  const live = usePointing((state) => (state.live?.url === entry.url ? state.live.box : null))
  const { hot, flash } = useThingGlow(entry.thing)
  const box = live ?? entry.thing.box
  const px = 1 / zoom
  // 号立在框的左上角外面，不盖住他圈的东西；框顶着图的上沿时放进框里。
  const above = box.y * stage.height >= 20 * px
  return (
    <div data-pointed-area={entry.n} className="nodrag generation-canvas-react-flow__no-pan pointer-events-auto touch-none"
      onPointerEnter={() => lightThing(entry.thing)} onPointerLeave={() => unlightThing(entry.thing)}>
      {hot || flash || live ? <Halo box={box} zoom={zoom} wide={flash} /> : null}
      <RegionBox region={{ rect: box, away: false, busy: false, zoom, label: `${entry.n ?? ''} ${t('agentPanelV4.pointing.area')}`.trim() }} stage={stage}
        grips={hot || live !== null} beginDrag={begin} />
      {entry.n ? <PointedNumber n={entry.n} className={cn(ON_PICTURE, 'pointer-events-none')}
        style={{ left: box.x * stage.width, top: box.y * stage.height + (above ? -4 * px : 4 * px), marginLeft: above ? 0 : 4 * px, transform: `translateY(${above ? '-100%' : '0'}) scale(${px})`, transformOrigin: above ? 'left bottom' : 'left top' }} /> : null}
    </div>
  )
}
