import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconRefresh,
  IconVideo,
} from '../../../../vendor/tablerIcons'
import { NomiLoadingMark, WorkbenchButton, WorkbenchIconButton, WorkbenchMenu, type WorkbenchMenuNode } from '../../../../design'
import { shouldReduceMotion } from '../../../../design/motion'
import { cn } from '../../../../utils/cn'
import type { ShotFrameExecState } from '../exec/storyboardRowStatus'
import type { FrameMediaBox } from './shotFrameGeometry'
import { storyboardContentColumnWidth, useStoryboardRowDensity, useStoryboardRowWidth } from './storyboardRowDensity'
import type { ResolvedShotFrameDisplay, ResolvedShotFrameItem } from '../../../../../electron/shared/storyboard/shotFrameResolver'

const STRIP_GAP_PX = 6
const VIEWPORT_PAD_X = 8
/** 行尾「视频」+「+ 画面」+ 间距预留宽度（中英文均够放且不挤压按钮文字）。 */
const RIGHT_CHROME_WIDTH = 156
/** 左右翻页箭头 + 间距占用宽度（24 + 4 + 4 + 24）。 */
const ARROW_CHROME_WIDTH = 56

/**
 * 画面条唯一溢出规则（5 张、20 张、窄窗 700 共用）：
 * - 全部卡片 + 行尾按钮放得下 → 不出箭头、不限宽；
 * - 放不下 → 两头出箭头，视口宽度锁到「恰好装下整数张卡片」，永不切半张。
 */
function computeFrameStripLayout(input: {
  availableWidth: number | null
  totalCount: number
  thumbWidth: number
}): { overflows: boolean; viewportWidth: number | null; visibleCount: number } {
  const { availableWidth, totalCount, thumbWidth } = input
  if (totalCount === 0) return { overflows: false, viewportWidth: null, visibleCount: 0 }
  const fullWidth = totalCount * thumbWidth + Math.max(0, totalCount - 1) * STRIP_GAP_PX + VIEWPORT_PAD_X
  if (availableWidth === null) {
    return { overflows: totalCount > 5, viewportWidth: null, visibleCount: Math.min(totalCount, 5) }
  }
  const budgetForStrip = Math.max(thumbWidth + VIEWPORT_PAD_X, availableWidth - RIGHT_CHROME_WIDTH)
  if (fullWidth <= budgetForStrip) {
    return { overflows: false, viewportWidth: null, visibleCount: totalCount }
  }
  const viewportBudget = Math.max(thumbWidth + VIEWPORT_PAD_X, budgetForStrip - ARROW_CHROME_WIDTH)
  const visibleCount = Math.max(
    1,
    Math.min(totalCount, Math.floor((viewportBudget - VIEWPORT_PAD_X + STRIP_GAP_PX) / (thumbWidth + STRIP_GAP_PX))),
  )
  const viewportWidth = visibleCount * thumbWidth + Math.max(0, visibleCount - 1) * STRIP_GAP_PX + VIEWPORT_PAD_X
  return { overflows: true, viewportWidth, visibleCount }
}

type Props = {
  shotIndex: number
  display: ResolvedShotFrameDisplay
  /** 整片画幅盒子，用于推导不裁图的缩略图高度。 */
  frameBox: FrameMediaBox
  /** 当前编辑目标：`'video'` 或某张画面的稳定 ID。 */
  activeTarget: { kind: 'video' } | { kind: 'frame'; frameId: string }
  /** 画布节点已采用的生成帧图片 URL（键 = `frame.id`）。 */
  frameImageUrls?: Readonly<Record<string, string>>
  /** 每张画面各自的执行态（生成中/失败停在原格）。 */
  frameStates?: Readonly<Record<string, ShotFrameExecState>>
  /** 该镜是否存在可恢复的旧首帧草稿。 */
  hasInactiveDraft: boolean
  /** 正在「更换首尾」选两张时的临时已选帧 ID 列表（null = 正常编辑态）。 */
  pickingPair: readonly string[] | null
  onSelectVideo: () => void
  onSelectFrame: (frameId: string) => void
  onTogglePairPick: (frameId: string) => void
  onAddFrame: () => void
  onRestoreDraft: () => void
  onMoveFrame: (frameId: string, toIndex: number) => void
}

function thumbnailUrlOf(
  item: ResolvedShotFrameItem,
  frameImageUrls?: Readonly<Record<string, string>>,
  frameState?: ShotFrameExecState,
): string | null {
  const { frame } = item
  if (frame.source.kind === 'asset' || frame.source.kind === 'previous-tail') {
    return frame.source.binding.url || null
  }
  return frameState?.resultUrl ?? frameImageUrls?.[frame.id] ?? null
}

function thumbDimensions(frameBox: FrameMediaBox, compact: boolean): { width: number; height: number } {
  const width = compact ? 72 : 96
  const ratio = frameBox.width > 0 ? frameBox.height / frameBox.width : 9 / 16
  const height = Math.round(Math.max(48, Math.min(120, width * ratio)))
  return { width, height }
}

export default function ShotFrameStrip({
  shotIndex,
  display,
  frameBox,
  activeTarget,
  frameImageUrls,
  frameStates,
  hasInactiveDraft,
  pickingPair,
  onSelectVideo,
  onSelectFrame,
  onTogglePairPick,
  onAddFrame,
  onRestoreDraft,
  onMoveFrame,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const density = useStoryboardRowDensity()
  const rowWidth = useStoryboardRowWidth()
  const compactThumb = density !== 'wide'
  const { width: thumbWidth, height: thumbHeight } = thumbDimensions(frameBox, compactThumb)
  const availableWidth = storyboardContentColumnWidth(rowWidth, density, frameBox)
  const stripLayout = computeFrameStripLayout({ availableWidth, totalCount: display.totalCount, thumbWidth })
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const itemRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map())
  const videoBtnRef = React.useRef<HTMLButtonElement | null>(null)
  const addBtnRef = React.useRef<HTMLButtonElement | null>(null)
  const [draggedFrameId, setDraggedFrameId] = React.useState<string | null>(null)
  const [overFrameId, setOverFrameId] = React.useState<string | null>(null)
  const pendingFocusIdRef = React.useRef<string | null>(null)

  React.useLayoutEffect(() => {
    const targetId = pendingFocusIdRef.current
    if (!targetId) return
    pendingFocusIdRef.current = null
    const button = itemRefs.current.get(targetId)
    if (button) {
      button.focus()
      if (typeof button.scrollIntoView === 'function') {
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
  }, [display.items])

  React.useEffect(() => {
    if (activeTarget.kind !== 'frame') return
    const button = itemRefs.current.get(activeTarget.frameId)
    if (button && typeof button.scrollIntoView === 'function') {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [activeTarget])

  // 每次滚动都按整张步进并落在整张边界上，不露半张。
  const scrollByStep = (direction: -1 | 1): void => {
    const el = viewportRef.current
    if (!el) return
    const pitch = thumbWidth + STRIP_GAP_PX
    const currentIndex = Math.round(el.scrollLeft / pitch)
    const stepCards = Math.max(1, stripLayout.visibleCount - 1)
    const nextIndex = Math.max(0, Math.min(display.items.length - 1, currentIndex + direction * stepCards))
    const targetLeft = nextIndex * pitch
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ left: targetLeft, behavior: shouldReduceMotion() ? 'auto' : 'smooth' })
    } else {
      el.scrollLeft = targetLeft
    }
  }

  const showScrollChrome = stripLayout.overflows
  const isVideoActive = activeTarget.kind === 'video'

  const addDisabledReason = display.isAtCapacity
    ? display.capability.maxFrames === 0
      ? t('storyboardEditor.frames.addDisabledUnsupported')
      : t('storyboardEditor.frames.addDisabledMax', { max: display.capability.maxFrames ?? 0 })
    : undefined

  const pairDraftBadgeOf = (frameId: string): 'first' | 'last' | 'picked' | null => {
    if (!pickingPair || !pickingPair.includes(frameId)) return null
    if (pickingPair.length < 2) return 'picked'
    const idxA = display.items.findIndex((item) => item.frame.id === pickingPair[0])
    const idxB = display.items.findIndex((item) => item.frame.id === pickingPair[1])
    if (idxA < 0 || idxB < 0) return 'picked'
    const firstId = idxA < idxB ? pickingPair[0] : pickingPair[1]
    return frameId === firstId ? 'first' : 'last'
  }

  const focusStripIndex = (targetIndex: number): void => {
    const focusables: HTMLButtonElement[] = []
    for (const item of display.items) {
      const btn = itemRefs.current.get(item.frame.id)
      if (btn) focusables.push(btn)
    }
    if (videoBtnRef.current) focusables.push(videoBtnRef.current)
    if (addBtnRef.current && !addBtnRef.current.disabled) focusables.push(addBtnRef.current)
    if (!focusables.length) return
    const clamped = Math.max(0, Math.min(focusables.length - 1, targetIndex))
    const next = focusables[clamped]
    if (!next) return
    next.focus()
    if (typeof next.scrollIntoView === 'function') {
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }

  const handleStripKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, stripIndex: number, frameId?: string): void => {
    if (frameId && event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
      event.stopPropagation()
      const currentPos = display.items.findIndex((item) => item.frame.id === frameId)
      if (currentPos < 0) return
      const nextPos = currentPos + (event.key === 'ArrowLeft' ? -1 : 1)
      if (nextPos < 0 || nextPos >= display.items.length) return
      pendingFocusIdRef.current = frameId
      onMoveFrame(frameId, nextPos)
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      focusStripIndex(stripIndex - 1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      focusStripIndex(stripIndex + 1)
    }
  }

  const addMenuItems: readonly WorkbenchMenuNode[] = [
    {
      id: 'restore-draft',
      label: t('storyboardEditor.frames.restoreDraft'),
      icon: IconRefresh,
      onSelect: onRestoreDraft,
    },
    {
      id: 'new-frame',
      label: t('storyboardEditor.frames.newBlank'),
      icon: IconPlus,
      onSelect: onAddFrame,
    },
  ]

  const addTriggerButton = (
    <WorkbenchButton
      ref={addBtnRef}
      size="xs"
      iconTier="corner"
      variant="default"
      disabled={display.isAtCapacity}
      title={addDisabledReason}
      aria-label={addDisabledReason ?? t('storyboardEditor.frames.addAria')}
      data-shot-frame-add="true"
      onKeyDown={(event) => handleStripKeyDown(event, display.items.length + 1)}
      onClick={hasInactiveDraft && !display.isAtCapacity ? undefined : onAddFrame}
      className="h-7 shrink-0 border-dashed px-2 text-caption text-nomi-ink-60 hover:border-nomi-ink-30 hover:text-nomi-ink"
    >
      <IconPlus aria-hidden />
      {t('storyboardEditor.frames.add')}
    </WorkbenchButton>
  )

  return (
    <div
      role="toolbar"
      aria-label={t('storyboardEditor.frames.stripAria', { index: shotIndex })}
      data-shot-frame-strip={shotIndex}
      className="flex min-w-0 items-center gap-1.5"
    >
      {display.items.length > 0 ? (
        <div className="flex min-w-0 flex-initial items-center gap-1">
          {showScrollChrome ? (
            <WorkbenchIconButton
              size="sm"
              iconTier="corner"
              icon={<IconChevronLeft aria-hidden />}
              label={t('storyboardEditor.frames.scrollLeftAria')}
              data-shot-frame-scroll="left"
              onClick={() => scrollByStep(-1)}
              className="size-6 shrink-0 rounded-full border border-nomi-line-soft bg-nomi-paper text-nomi-ink-60 hover:text-nomi-ink"
            />
          ) : null}

          <div
            ref={viewportRef}
            data-shot-frame-viewport="true"
            style={stripLayout.viewportWidth !== null ? { width: stripLayout.viewportWidth } : undefined}
            className={cn(
              'flex min-w-0 flex-initial snap-x snap-mandatory scroll-pl-1 items-center gap-1.5 overflow-x-auto p-1',
              showScrollChrome
                ? 'shrink-0 pb-1.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-nomi-ink-20 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-nomi-ink-05'
                : '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
            )}
          >
            {display.items.map((item, index) => {
              const { frame, position, badge } = item
              const frameState = frameStates?.[frame.id]
              const isGenerating = frameState?.status === 'generating'
              const isFailed = frameState?.status === 'failed'
              const thumbUrl = thumbnailUrlOf(item, frameImageUrls, frameState)
              const isSelected = activeTarget.kind === 'frame' && activeTarget.frameId === frame.id
              const pairBadge = pairDraftBadgeOf(frame.id)
              const isDragTarget = overFrameId === frame.id && draggedFrameId !== null && draggedFrameId !== frame.id
              // 首尾是发送位置。图还没出时先告诉创作者缺图，选首尾与排除提示优先。
              const effectiveBadge = pickingPair ? pairBadge : (thumbUrl || badge === 'excluded' ? badge : null)
              const badgeText = effectiveBadge === 'first'
                ? t('storyboardEditor.frames.badgeFirst')
                : effectiveBadge === 'last'
                  ? t('storyboardEditor.frames.badgeLast')
                  : effectiveBadge === 'excluded'
                    ? t('storyboardEditor.frames.badgeExcluded')
                    : effectiveBadge === 'picked'
                      ? `${pickingPair!.indexOf(frame.id) + 1}/2`
                      : null

              return (
                <WorkbenchButton
                  key={frame.id}
                  ref={(node) => {
                    if (node) itemRefs.current.set(frame.id, node)
                    else itemRefs.current.delete(frame.id)
                  }}
                  variant="default"
                  size="xs"
                  draggable={!pickingPair}
                  aria-label={t('storyboardEditor.frames.frameAria', { position })}
                  aria-pressed={pickingPair ? pairBadge !== null : isSelected}
                  data-shot-frame-item={frame.id}
                  data-shot-frame-position={position}
                  data-shot-frame-badge={effectiveBadge ?? 'none'}
                  data-shot-frame-status={frameState?.status ?? (thumbUrl ? 'done' : 'ready')}
                  style={{ width: thumbWidth, height: thumbHeight }}
                  onClick={(event) => {
                    event.stopPropagation()
                    if (pickingPair) onTogglePairPick(frame.id)
                    else onSelectFrame(frame.id)
                  }}
                  onKeyDown={(event) => handleStripKeyDown(event, index, frame.id)}
                  onDragStart={(event) => {
                    event.stopPropagation()
                    setDraggedFrameId(frame.id)
                  }}
                  onDragOver={(event) => {
                    if (!draggedFrameId) return
                    event.preventDefault()
                    event.stopPropagation()
                    setOverFrameId(frame.id)
                  }}
                  onDrop={(event) => {
                    if (!draggedFrameId) return
                    event.preventDefault()
                    event.stopPropagation()
                    if (draggedFrameId !== frame.id) onMoveFrame(draggedFrameId, index)
                    setDraggedFrameId(null)
                    setOverFrameId(null)
                  }}
                  onDragEnd={(event) => {
                    event.stopPropagation()
                    setDraggedFrameId(null)
                    setOverFrameId(null)
                  }}
                  className={cn(
                    'relative shrink-0 snap-start overflow-hidden rounded-nomi-sm p-0 font-normal',
                    thumbUrl ? 'border-nomi-line bg-nomi-ink-10' : 'border-dashed border-nomi-line bg-nomi-ink-05',
                    isFailed && 'border-workbench-danger bg-workbench-danger-soft/30',
                    (isSelected && !pickingPair) && 'border-nomi-ink ring-2 ring-nomi-ink ring-offset-1 ring-offset-nomi-paper',
                    pairBadge !== null && 'border-nomi-ink ring-2 ring-nomi-ink ring-offset-1 ring-offset-nomi-paper',
                    isDragTarget && 'ring-2 ring-nomi-ink-60',
                  )}
                >
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt=""
                      className={cn(
                        'pointer-events-none h-full w-full object-contain',
                        !pickingPair && badge === 'excluded' && 'opacity-45',
                        isGenerating && 'opacity-40',
                      )}
                    />
                  ) : null}

                  {/* 左上角序号：只标一次，绝不因排除而重编 */}
                  <span
                    className={cn(
                      'pointer-events-none absolute left-1 top-0.5 rounded-nomi-sm px-1 text-micro tabular-nums leading-tight',
                      thumbUrl ? 'bg-nomi-ink/75 text-nomi-paper' : 'text-nomi-ink-60',
                    )}
                  >
                    {position}
                  </span>

                  {/* 正在生成态：停在原格，用设计系统统一的加载标记 */}
                  {isGenerating ? (
                    <span
                      data-shot-frame-generating={frame.id}
                      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-nomi-paper/65 text-nomi-ink"
                    >
                      <NomiLoadingMark size={14} label={frameState.queued ? t('generationCommon.observability.progress.queued') : t('storyboardEditor.frames.generating')} />
                      <span className="text-micro font-medium tabular-nums leading-none">
                        {typeof frameState.progressPercent === 'number'
                          ? `${Math.round(frameState.progressPercent)}%`
                          : frameState.queued ? t('generationCommon.observability.progress.queued') : t('storyboardEditor.frames.generating')}
                      </span>
                    </span>
                  ) : isFailed ? (
                    <span
                      data-shot-frame-failed={frame.id}
                      className="pointer-events-none absolute bottom-0.5 right-0.5 inline-flex items-center gap-0.5 whitespace-nowrap rounded-nomi-sm bg-workbench-danger px-1 py-px text-micro font-medium leading-tight text-nomi-paper"
                    >
                      <IconAlertTriangle className="size-2.5 shrink-0" aria-hidden />
                      {t('storyboardEditor.frames.failed')}
                    </span>
                  ) : badgeText ? (
                    <span
                      data-shot-frame-badge-label={effectiveBadge ?? undefined}
                      className="pointer-events-none absolute bottom-0.5 right-0.5 whitespace-nowrap rounded-nomi-sm bg-nomi-ink/85 px-1 text-micro font-medium leading-tight text-nomi-paper"
                    >
                      {badgeText}
                    </span>
                  ) : !thumbUrl ? (
                    <span className="pointer-events-none absolute bottom-0.5 right-1 whitespace-nowrap text-micro leading-tight text-nomi-ink-60">
                      {t('storyboardEditor.frames.badgeNeeded')}
                    </span>
                  ) : null}
                </WorkbenchButton>
              )
            })}
          </div>

          {showScrollChrome ? (
            <WorkbenchIconButton
              size="sm"
              iconTier="corner"
              icon={<IconChevronRight aria-hidden />}
              label={t('storyboardEditor.frames.scrollRightAria')}
              data-shot-frame-scroll="right"
              onClick={() => scrollByStep(1)}
              className="size-6 shrink-0 rounded-full border border-nomi-line-soft bg-nomi-paper text-nomi-ink-60 hover:text-nomi-ink"
            />
          ) : null}
        </div>
      ) : null}

      {/* 行尾两颗控件常驻可见，按钮文字永不截断；「视频」选中态走分段控件浅底深字（黑底只留给花钱的「生成」） */}
      <div className="flex shrink-0 items-center gap-1.5">
        <WorkbenchButton
          ref={videoBtnRef}
          size="xs"
          iconTier="corner"
          variant="default"
          aria-pressed={isVideoActive}
          data-shot-frame-video="true"
          onClick={onSelectVideo}
          onKeyDown={(event) => handleStripKeyDown(event, display.items.length)}
          className={cn(
            'h-7 shrink-0 px-2 text-caption',
            isVideoActive
              ? 'border-nomi-ink-30 bg-nomi-ink-10 font-semibold text-nomi-ink shadow-nomi-sm'
              : 'border-nomi-line bg-nomi-paper text-nomi-ink-60 hover:text-nomi-ink',
          )}
        >
          <IconVideo aria-hidden />
          {t('storyboardEditor.frames.video')}
        </WorkbenchButton>

        {hasInactiveDraft && !display.isAtCapacity ? (
          <WorkbenchMenu
            align="end"
            trigger={addTriggerButton}
            items={addMenuItems}
          />
        ) : display.isAtCapacity ? (
          <span className="inline-flex shrink-0" title={addDisabledReason}>
            {addTriggerButton}
          </span>
        ) : addTriggerButton}
      </div>
    </div>
  )
}
