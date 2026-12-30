import React, { type JSX } from 'react'
import { cn } from '../../utils/cn'
import { useTimelineEditSession } from '../timeline/timelineGesture'
import {
  clampCenter,
  clampScale,
  pixelToCenter,
  snapCenterToGuides,
  type Vec2,
} from '../timeline/overlayTransform'

type TransformPatch = { position?: Vec2; scale?: number }

type OverlaySelectionBoxProps = {
  /** 元素中心（归一化 0~1）*/
  centerNorm: Vec2
  /** 当前缩放（用于四角把手按比例换算）*/
  scale: number
  /** 舞台像素尺寸（归一化↔像素换算）*/
  stageWidth: number
  stageHeight: number
  /** 拖动/缩放中的新位置或倍数；记撤销、落盘、被打断弹回都由手势会话负责。*/
  onTransform: (patch: TransformPatch) => void
  /** 吸附引导线变化（归一化坐标，null=无）。*/
  onSnapGuides: (guides: { x: number | null; y: number | null }) => void
  children: React.ReactNode
  /** 按下没拖就松手。给了它，挪不到 3 像素都算点。 */
  onClick?: () => void
  /**
   * 双击（改字）挂在框本身：拖动开始时框对指针 setPointerCapture，之后的 click / dblclick 都派发给框、不再落到里层内容，
   * 里层的 onDoubleClick 永远收不到（#1136 复核实测：选中态双击字幕进不了编辑）。
   */
  onDoubleClick?: () => void
}

// 「这个东西选中了」长什么样：第一屏那条片子上选中的句子也照这一份画。
export const SELECTION_OUTLINE_CLASS = 'outline outline-2 outline-[var(--nomi-ink)]'
const HANDLE_CLASS = 'absolute w-[10px] h-[10px] rounded-nomi-sm border-[1.5px] border-[var(--nomi-ink)] bg-[var(--nomi-paper)] shadow-nomi-sm'
const HANDLES = [
  { key: 'nw', position: '-top-[5px] -left-[5px]', cursor: 'cursor-nwse-resize' },
  { key: 'ne', position: '-top-[5px] -right-[5px]', cursor: 'cursor-nesw-resize' },
  { key: 'se', position: '-bottom-[5px] -right-[5px]', cursor: 'cursor-nwse-resize' },
  { key: 'sw', position: '-bottom-[5px] -left-[5px]', cursor: 'cursor-nesw-resize' },
] as const

/** 选中框的四个角。给了 onGrab 才能拉。 */
export function SelectionHandles({ onGrab }: { onGrab?: (event: React.PointerEvent<HTMLElement>) => void }) {
  return <>
    {HANDLES.map(({ key, position, cursor }) => (
      <span key={key} data-handle={key} className={cn(HANDLE_CLASS, position, onGrab && 'workbench-overlay-selection__handle touch-none', onGrab && cursor)} onPointerDown={onGrab} />
    ))}
  </>
}

/**
 * 通用叠加层选择框（content-agnostic）：拖动改 position、四角改 scale、中线吸附。
 * 只认「中心 transform + 任意 children」——文字/图片/贴纸将来都能复用；不绑「文字」。
 */
export default function OverlaySelectionBox({
  centerNorm,
  scale,
  stageWidth,
  stageHeight,
  onTransform,
  onSnapGuides,
  onClick,
  onDoubleClick,
  children,
}: OverlaySelectionBoxProps): JSX.Element {
  const boxRef = React.useRef<HTMLDivElement>(null)
  const startEditSession = useTimelineEditSession()

  const beginBodyDrag = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('[data-handle]')) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startY = event.clientY
    const startCenterPx = { x: centerNorm.x * stageWidth, y: centerNorm.y * stageHeight }

    let moved = false
    startEditSession({
      event,
      onMove: (move) => {
        moved ||= Math.hypot(move.clientX - startX, move.clientY - startY) > (onClick ? 3 : 0)
        if (!moved) return
        const px = { x: startCenterPx.x + (move.clientX - startX), y: startCenterPx.y + (move.clientY - startY) }
        const snapped = snapCenterToGuides(clampCenter(pixelToCenter(px, stageWidth, stageHeight)))
        onSnapGuides({ x: snapped.guideX, y: snapped.guideY })
        onTransform({ position: snapped.center })
      },
      onRelease: () => { if (!moved) onClick?.() },
      onEnd: () => onSnapGuides({ x: null, y: null }),
    })
  }, [centerNorm.x, centerNorm.y, onClick, onSnapGuides, onTransform, startEditSession, stageHeight, stageWidth])

  const beginHandleScale = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()
    const box = boxRef.current?.getBoundingClientRect()
    if (!box) return
    const centerPx = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    const startDist = Math.hypot(event.clientX - centerPx.x, event.clientY - centerPx.y) || 1
    const startScale = scale

    startEditSession({
      event,
      onMove: (move) => {
        const dist = Math.hypot(move.clientX - centerPx.x, move.clientY - centerPx.y)
        onTransform({ scale: clampScale(startScale * (dist / startDist)) })
      },
    })
  }, [onTransform, scale, startEditSession])

  return (
    <div
      ref={boxRef}
      className={cn(
        'workbench-overlay-selection',
        'absolute w-max pointer-events-auto cursor-move touch-none',
        SELECTION_OUTLINE_CLASS,
      )}
      style={{
        left: `${centerNorm.x * stageWidth}px`,
        top: `${centerNorm.y * stageHeight}px`,
        transform: 'translate(-50%, -50%)',
      }}
      onPointerDown={beginBodyDrag}
      onDoubleClick={onDoubleClick ? (event) => { event.stopPropagation(); onDoubleClick() } : undefined}
    >
      {children}
      <SelectionHandles onGrab={beginHandleScale} />
    </div>
  )
}
