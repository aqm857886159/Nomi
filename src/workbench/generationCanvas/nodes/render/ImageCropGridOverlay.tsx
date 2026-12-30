import React, { type JSX } from 'react'
import { ICON_TIERS } from '../../../../design'
import { IconPointer } from '../../../../vendor/tablerIcons'
import { cn } from '../../../../utils/cn'
import { MIN_REGION_SIDE, regionFromDrag, type PixelSize, type RegionRect } from '../../regionEdit/regionEdit'
import { containedImageBox, defaultCropRect, type DisplayBox } from './cropGridGeometry'

export type CropRect = { x: number; y: number; w: number; h: number }
export type CropGridResult = { rect: CropRect; cols: number[]; rows: number[] }
/** 行列数：{1,1} = 纯裁剪（无内线），其余 = 切成 rows×cols 张。 */
export type CropGridSize = Readonly<{ rows: number; cols: number }>

/**
 * 「改一块」用同一个取景框：一开始没有框、由他在图上拖出来，框外不压暗（要看清整张），线和把手在画布任何缩放下都一样粗。
 * 框归外面（草稿）管，这里只报新的位置。
 */
export type CropRegion = Readonly<{
  rect: RegionRect | null
  /** 他去了别的卡：留一圈虚线，不能动。 */
  away: boolean
  /** 正在改：框呼吸着，不能动。 */
  busy: boolean
  /** 画布此刻的缩放：线宽按它反着算。 */
  zoom: number
  /** 图的真实像素（已经知道的话）：不挂原图时也能把框摆准。 */
  size: PixelSize | null
  label: string
  /** 改之前那一版：盖在同一块地方，`shown` 时看它、不画框。 */
  before: Readonly<{ url: string; shown: boolean }> | null
  /** 首次打开时的只读演示虚线框与指针位置（绝不写入真实草稿、绝不拦指针事件）。 */
  demo?: Readonly<{ rect: RegionRect; cursor: Readonly<{ x: number; y: number }> }> | null
  onRect: (rect: RegionRect) => void
  /** 手指按下去的那一刻（正看着改之前就先回到现在这一版）。 */
  onBegin: () => void
  /** 松手、图上有框了：接着写字。 */
  onDrawn: () => void
  onNaturalSize: (size: PixelSize) => void
}>

type CornerMode = 'nw' | 'ne' | 'sw' | 'se'
type DragTarget =
  | { kind: 'draw' }
  | { kind: 'move' }
  | { kind: 'corner'; corner: CornerMode }
  | { kind: 'col'; index: number }
  | { kind: 'row'; index: number }

type ActiveDrag = {
  target: DragTarget
  pointerId: number
  startX: number
  startY: number
  boxLeft: number
  boxTop: number
  boxWidth: number
  boxHeight: number
  startRect: CropRect
  startCols: number[]
  startRows: number[]
  didModify: boolean
}

const MIN_CROP = 0.06
// 框内相邻分割线（或线与边）最小间距，防止线叠在一起切出 0 宽 cell。
const MIN_GAP = 0.06

function clamp01(value: number): number {
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

// 默认等分线：n 份 → [1/n, 2/n, …, (n-1)/n]（1 份 → 空）。
function equalCuts(parts: number): number[] {
  const cuts: number[] = []
  for (let i = 1; i < parts; i += 1) cuts.push(i / parts)
  return cuts
}

/**
 * 非破坏式可调取景框：裁剪与切图共用一个组件（P1，不留两套）。
 * gridSize {1,1} = 纯裁剪（无内线）；其余 = cols-1 条竖线 + rows-1 条横线（可拖），默认等分。
 * 内线坐标 = 框内归一化分数（随外框缩放自动跟随）。确认时把 { rect, cols, rows } 交回父级，
 * 由父级按 cell 裁出新节点（原图零改动）。坐标约定：取景框的 0~1 == 图片**真实显示矩形**（stage，已去掉 letterbox）。
 */
export default function ImageCropGridOverlay({
  imageUrl,
  gridSize,
  region,
  onDraftChange,
}: {
  imageUrl: string
  gridSize: CropGridSize
  region?: CropRegion
  /** 把当前取景框报给宿主：确认/取消由宿主在图片区**之外**渲染，避免按钮压住要切的格子（2026-10-11）。 */
  onDraftChange?: (draft: CropGridResult) => void
}): JSX.Element {
  const outerRef = React.useRef<HTMLDivElement>(null)
  const boxRef = React.useRef<HTMLDivElement>(null)
  const dragRef = React.useRef<ActiveDrag | null>(null)
  // 默认取景框归 cropGridGeometry.defaultCropRect（切图 = 整图，裁剪 = 居中八分）。
  // 取景框的坐标系 = 图片真实显示矩形（object-contain 后），不是整个卡片：stage 就是那块矩形。
  const [stage, setStage] = React.useState<DisplayBox | null>(null)
  const [measured, setMeasured] = React.useState<PixelSize | null>(null)
  const natural = measured ?? region?.size ?? null
  const naturalWidth = natural?.width
  const naturalHeight = natural?.height
  React.useLayoutEffect(() => {
    const outer = outerRef.current
    if (!outer) return
    const measure = () => setStage(containedImageBox(
      { width: outer.clientWidth, height: outer.clientHeight },
      naturalWidth && naturalHeight ? { width: naturalWidth, height: naturalHeight } : null,
    ))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    return () => observer.disconnect()
  }, [naturalWidth, naturalHeight])
  const [ownRect, setOwnRect] = React.useState<CropRect>(() => defaultCropRect(gridSize))
  const regionRect = region?.rect
  const rect = regionRect ? { x: regionRect.x, y: regionRect.y, w: regionRect.width, h: regionRect.height } : ownRect
  const setRect = (next: CropRect) => (region ? region.onRect({ x: next.x, y: next.y, width: next.w, height: next.h }) : setOwnRect(next))
  const minSide = region ? MIN_REGION_SIDE : MIN_CROP
  const [cols, setCols] = React.useState<number[]>(() => equalCuts(gridSize.cols))
  const [rows, setRows] = React.useState<number[]>(() => equalCuts(gridSize.rows))

  // 确认/取消已经移到图片区之外（宿主渲染），这里只把取景框状态报上去。
  React.useEffect(() => {
    onDraftChange?.({ rect: ownRect, cols, rows })
  }, [ownRect, cols, rows, onDraftChange])

  const beginDrag = (target: DragTarget) => (event: React.PointerEvent) => {
    event.stopPropagation()
    event.preventDefault()
    const box = boxRef.current?.getBoundingClientRect()
    if (!box) return
    region?.onBegin()
    dragRef.current = {
      target,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      boxLeft: box.left,
      boxTop: box.top,
      boxWidth: box.width,
      boxHeight: box.height,
      startRect: rect,
      startCols: cols,
      startRows: rows,
      didModify: false,
    }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    event.stopPropagation()
    const dx = (event.clientX - drag.startX) / Math.max(1, drag.boxWidth)
    const dy = (event.clientY - drag.startY) / Math.max(1, drag.boxHeight)
    const s = drag.startRect
    const t = drag.target

    if (t.kind === 'draw') {
      // 点一下、手抖几像素都不算画框：原来的框原样留着。
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <= 4) return
      const at = (x: number, y: number) => ({ x: (x - drag.boxLeft) / Math.max(1, drag.boxWidth), y: (y - drag.boxTop) / Math.max(1, drag.boxHeight) })
      const drawn = regionFromDrag(at(drag.startX, drag.startY), at(event.clientX, event.clientY))
      if (drawn) {
        drag.didModify = true
        region?.onRect(drawn)
      }
      return
    }

    if (t.kind === 'move') {
      const x = clamp01(Math.min(s.x + dx, 1 - s.w))
      const y = clamp01(Math.min(s.y + dy, 1 - s.h))
      drag.didModify = true
      setRect({ x: Math.max(0, x), y: Math.max(0, y), w: s.w, h: s.h })
      return
    }

    if (t.kind === 'corner') {
      const right = s.x + s.w
      const bottom = s.y + s.h
      let nx = s.x
      let ny = s.y
      let nr = right
      let nb = bottom
      if (t.corner === 'nw') {
        nx = clamp01(Math.min(s.x + dx, right - minSide))
        ny = clamp01(Math.min(s.y + dy, bottom - minSide))
      }
      if (t.corner === 'ne') {
        nr = clamp01(Math.max(right + dx, s.x + minSide))
        ny = clamp01(Math.min(s.y + dy, bottom - minSide))
      }
      if (t.corner === 'sw') {
        nx = clamp01(Math.min(s.x + dx, right - minSide))
        nb = clamp01(Math.max(bottom + dy, s.y + minSide))
      }
      if (t.corner === 'se') {
        nr = clamp01(Math.max(right + dx, s.x + minSide))
        nb = clamp01(Math.max(bottom + dy, s.y + minSide))
      }
      drag.didModify = true
      setRect({ x: nx, y: ny, w: Math.max(minSide, nr - nx), h: Math.max(minSide, nb - ny) })
      return
    }

    // 内部分割线：在「框内分数」空间拖动，夹在相邻线/边的 MIN_GAP 内。
    if (t.kind === 'col') {
      const base = drag.startCols
      const rel = dx / Math.max(0.0001, s.w)
      const lower = (t.index > 0 ? base[t.index - 1] : 0) + MIN_GAP
      const upper = (t.index < base.length - 1 ? base[t.index + 1] : 1) - MIN_GAP
      const next = [...base]
      next[t.index] = clamp(base[t.index] + rel, lower, upper)
      setCols(next)
      return
    }
    if (t.kind === 'row') {
      const base = drag.startRows
      const rel = dy / Math.max(0.0001, s.h)
      const lower = (t.index > 0 ? base[t.index - 1] : 0) + MIN_GAP
      const upper = (t.index < base.length - 1 ? base[t.index + 1] : 1) - MIN_GAP
      const next = [...base]
      next[t.index] = clamp(base[t.index] + rel, lower, upper)
      setRows(next)
    }
  }

  const endDrag = (event: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    event.stopPropagation()
    dragRef.current = null
    if (drag.didModify && region?.rect) region.onDrawn()
  }

  const cancelDrag = (event: React.PointerEvent) => {
    if (!dragRef.current) return
    event.stopPropagation()
    dragRef.current = null
  }

  const pct = (v: number) => `${v * 100}%`
  const handleClass = cn(
    'absolute w-3 h-3 -m-1.5 rounded-full bg-nomi-paper border border-nomi-ink-20',
    'shadow-nomi-sm',
  )
  const gripClass = cn(
    'absolute w-3 h-3 rounded-full bg-nomi-paper border border-nomi-ink-20',
    'shadow-nomi-sm -translate-x-1/2 -translate-y-1/2',
  )

  if (region) {
    const editing = !region.away && !region.busy
    return (
      <div
        ref={outerRef}
        data-region-edit={region.away ? 'away' : region.busy ? 'busy' : 'edit'}
        className={cn('absolute inset-0 z-[14] select-none touch-none', !editing && 'pointer-events-none')}
        onPointerDown={editing ? beginDrag({ kind: 'draw' }) : undefined}
        onDoubleClick={(event) => event.stopPropagation()}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={cancelDrag}
      >
        <div
          ref={boxRef}
          data-crop-stage="true"
          className={cn('absolute', editing && 'cursor-crosshair')}
          style={stage ? { left: stage.left, top: stage.top, width: stage.width, height: stage.height } : { inset: 0 }}
        >
          {region.away ? null : (
            <img
              src={imageUrl}
              alt=""
              className="w-full h-full object-fill pointer-events-none"
              draggable={false}
              onLoad={(event) => {
                const { naturalWidth: width, naturalHeight: height } = event.currentTarget
                if (width <= 0 || height <= 0) return
                setMeasured({ width, height })
                region.onNaturalSize({ width, height })
              }}
            />
          )}
          {region.before ? (
            <img src={region.before.url} alt="" data-region-before={region.before.shown} draggable={false}
              className={cn('absolute inset-0 w-full h-full object-fill pointer-events-none', !region.before.shown && 'invisible')} />
          ) : null}
          {region.rect && stage && !region.before?.shown ? (
            <RegionBox region={region} stage={stage} beginDrag={beginDrag} />
          ) : !region.rect && region.demo && stage && !region.away && !region.busy && !region.before?.shown ? (
            <RegionDemoBox demo={region.demo} zoom={region.zoom} stage={stage} />
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={outerRef}
      className="absolute inset-0 z-[14] select-none touch-none"
      onPointerDown={(event) => event.stopPropagation()}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={cancelDrag}
    >
      <div
        ref={boxRef}
        data-crop-stage="true"
        className="absolute"
        style={stage ? { left: stage.left, top: stage.top, width: stage.width, height: stage.height } : { inset: 0 }}
      >
      <img
        src={imageUrl}
        alt=""
        className="w-full h-full object-fill pointer-events-none"
        draggable={false}
        onLoad={(event) => {
          const img = event.currentTarget
          if (img.naturalWidth > 0 && img.naturalHeight > 0) setMeasured({ width: img.naturalWidth, height: img.naturalHeight })
        }}
      />
      {/* 框外压暗：上/下/左/右四块 */}
      <div
        className="absolute left-0 right-0 top-0 bg-nomi-ink/[0.55] pointer-events-none"
        style={{ height: pct(rect.y) }}
      />
      <div
        className="absolute left-0 right-0 bottom-0 bg-nomi-ink/[0.55] pointer-events-none"
        style={{ height: pct(1 - rect.y - rect.h) }}
      />
      <div
        className="absolute left-0 bg-nomi-ink/[0.55] pointer-events-none"
        style={{ top: pct(rect.y), height: pct(rect.h), width: pct(rect.x) }}
      />
      <div
        className="absolute right-0 bg-nomi-ink/[0.55] pointer-events-none"
        style={{ top: pct(rect.y), height: pct(rect.h), width: pct(1 - rect.x - rect.w) }}
      />
      {/* 选区框 */}
      <div
        className="absolute border border-nomi-paper/90 cursor-move"
        style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}
        onPointerDown={beginDrag({ kind: 'move' })}
      >
        {/* 框内可拖分割线（竖） */}
        {cols.map((c, index) => (
          <div
            key={`col-${index}`}
            className="absolute top-0 bottom-0 w-4 -ml-2 cursor-ew-resize"
            style={{ left: pct(c) }}
            onPointerDown={beginDrag({ kind: 'col', index })}
          >
            <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-nomi-paper/90 pointer-events-none" />
            <span className={cn(gripClass, 'left-1/2 top-1/2 pointer-events-none')} />
          </div>
        ))}
        {/* 框内可拖分割线（横） */}
        {rows.map((r, index) => (
          <div
            key={`row-${index}`}
            className="absolute left-0 right-0 h-4 -mt-2 cursor-ns-resize"
            style={{ top: pct(r) }}
            onPointerDown={beginDrag({ kind: 'row', index })}
          >
            <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-nomi-paper/90 pointer-events-none" />
            <span className={cn(gripClass, 'left-1/2 top-1/2 pointer-events-none')} />
          </div>
        ))}
        {/* 外框四角：抓点内缩 6px（left-1.5/top-1.5 抵消 -m-1.5 的半格外移）——
            默认框现在贴整图，抓点若仍压在角上会被 preview 的 overflow-hidden 裁掉、点不到。 */}
        <span
          className={cn(handleClass, 'left-1.5 top-1.5 cursor-nwse-resize')}
          onPointerDown={beginDrag({ kind: 'corner', corner: 'nw' })}
        />
        <span
          className={cn(handleClass, 'right-1.5 top-1.5 cursor-nesw-resize')}
          onPointerDown={beginDrag({ kind: 'corner', corner: 'ne' })}
        />
        <span
          className={cn(handleClass, 'left-1.5 bottom-1.5 cursor-nesw-resize')}
          onPointerDown={beginDrag({ kind: 'corner', corner: 'sw' })}
        />
        <span
          className={cn(handleClass, 'right-1.5 bottom-1.5 cursor-nwse-resize')}
          onPointerDown={beginDrag({ kind: 'corner', corner: 'se' })}
        />
      </div>
      </div>
    </div>
  )
}

const REGION_CORNERS = [
  { corner: 'nw', x: -1, y: -1, cursor: 'cursor-nwse-resize' },
  { corner: 'ne', x: 1, y: -1, cursor: 'cursor-nesw-resize' },
  { corner: 'sw', x: -1, y: 1, cursor: 'cursor-nesw-resize' },
  { corner: 'se', x: 1, y: 1, cursor: 'cursor-nwse-resize' },
] as const

/** 改一块的那个框：白线加一圈很细的深色，浅图深图上都看得见；把手贴着边、框再小也不叠在一起。 */
function RegionBox({ region, stage, beginDrag }: {
  region: CropRegion
  stage: DisplayBox
  beginDrag: (target: DragTarget) => (event: React.PointerEvent) => void
}): JSX.Element | null {
  const { rect, away, busy } = region
  if (!rect) return null
  const px = 1 / (region.zoom || 1)
  const box = { left: rect.x * stage.width, top: rect.y * stage.height, width: rect.width * stage.width, height: rect.height * stage.height }
  const editing = !away && !busy
  const edge = 6 * px
  // 框太小时四个把手往外让开，彼此不叠；贴边时留在图里，拖得到。
  const spread = (side: number) => Math.max(0, (edge * 3 - side) / 2)
  const inside = (value: number, max: number) => Math.min(max - edge, Math.max(edge, value))
  return (
    <>
      <div
        role="img"
        aria-label={region.label}
        data-region-box={away ? 'away' : 'here'}
        className={cn('absolute', editing && 'cursor-move')}
        style={{
          ...box,
          ...(away
            ? { border: `${1.5 * px}px dashed var(--nomi-media-ink)`, outline: `${px}px solid var(--nomi-media-veil)` }
            : { boxShadow: `inset 0 0 0 ${1.5 * px}px var(--nomi-media-ink), 0 0 0 ${px}px var(--nomi-media-veil)` }),
        }}
        onPointerDown={editing ? beginDrag({ kind: 'move' }) : undefined}
      >
        {busy ? <span aria-hidden className="absolute inset-0 bg-nomi-media-ink/25 animate-remove-bg-pulse" /> : null}
      </div>
      {editing ? REGION_CORNERS.map(({ corner, x, y, cursor }) => (
        <span
          key={corner}
          data-region-corner={corner}
          className={cn('absolute size-3 rounded-full bg-nomi-media-ink before:absolute before:-inset-2 before:content-[""]', cursor)}
          style={{
            left: inside(box.left + (x > 0 ? box.width : 0) + x * spread(box.width), stage.width),
            top: inside(box.top + (y > 0 ? box.height : 0) + y * spread(box.height), stage.height),
            transform: `translate(-50%, -50%) scale(${px})`,
            boxShadow: '0 0 0 1px var(--nomi-media-veil)',
          }}
          onPointerDown={beginDrag({ kind: 'corner', corner })}
        />
      )) : null}
    </>
  )
}

/** 第一次进入「改一块」时的纯展示演示虚线框与指针：pointer-events-none，绝不阻挡真实画框。 */
function RegionDemoBox({ demo, zoom, stage }: {
  demo: Readonly<{ rect: RegionRect; cursor: Readonly<{ x: number; y: number }> }>
  zoom: number
  stage: DisplayBox
}): JSX.Element {
  const px = 1 / (zoom || 1)
  const box = {
    left: demo.rect.x * stage.width,
    top: demo.rect.y * stage.height,
    width: demo.rect.width * stage.width,
    height: demo.rect.height * stage.height,
  }
  return (
    <>
      <div
        aria-hidden="true"
        data-region-demo-box=""
        data-board="region-edit-demo.ghost-box"
        className="pointer-events-none absolute rounded-nomi-sm"
        style={{
          ...box,
          border: `${1.5 * px}px dashed var(--nomi-media-ink)`,
          outline: `${px}px solid var(--nomi-media-veil)`,
        }}
      />
      <span
        aria-hidden="true"
        data-region-demo-cursor=""
        className="pointer-events-none absolute text-nomi-ink"
        style={{
          left: demo.cursor.x * stage.width,
          top: demo.cursor.y * stage.height,
          transform: `translate(-2px, -2px) scale(${px})`,
          transformOrigin: 'top left',
        }}
      >
        <IconPointer
          size={ICON_TIERS.bar.size}
          stroke={ICON_TIERS.bar.stroke}
          className="fill-nomi-ink stroke-nomi-paper"
          aria-hidden="true"
        />
      </span>
    </>
  )
}
