import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
  IconRefresh,
  IconVideo,
} from '../../../../vendor/tablerIcons'
import { WorkbenchButton, WorkbenchIconButton, WorkbenchMenu, type WorkbenchMenuNode } from '../../../../design'
import { shouldReduceMotion } from '../../../../design/motion'
import { cn } from '../../../../utils/cn'
import { useStoryboardRowDensity } from './storyboardRowDensity'
import type { ResolvedShotFrameDisplay, ResolvedShotFrameItem } from './shotFrameResolver'

/**
 * 镜头行的单行画面条：缩略图区 + 行尾常驻「视频」「+ 画面」。
 *
 * - 0–5 张时缩略图区贴内容生长，「视频」「+ 画面」紧跟在最后一张后面；
 * - 张数多（10 / 20 张）时只有缩略图区横滚，行尾两颗按钮永远留在同一行可见；
 * - 颜色、边框、按钮全走 Nomi 现有黑白墨纸语义 token（浅/深自动翻转），不用样张里的蓝色；
 * - 「这次不发」只印在被排除的那张缩略图上（图微暗、字全对比度、无删除线、无额外解释句）。
 */

type Props = {
  shotIndex: number
  display: ResolvedShotFrameDisplay
  /** 当前编辑目标：`'video'` 或某张画面的稳定 ID。 */
  activeTarget: { kind: 'video' } | { kind: 'frame'; frameId: string }
  /** 画布节点已采用的生成帧图片 URL（键 = `frame.id`）。 */
  frameImageUrls?: Readonly<Record<string, string>>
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
): string | null {
  const { frame } = item
  if (frame.source.kind === 'asset' || frame.source.kind === 'previous-tail') {
    return frame.source.binding.url || null
  }
  return frameImageUrls?.[frame.id] ?? null
}

export default function ShotFrameStrip({
  shotIndex,
  display,
  activeTarget,
  frameImageUrls,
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
  const compactThumb = density !== 'wide'
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const itemRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map())
  const videoBtnRef = React.useRef<HTMLButtonElement | null>(null)
  const addBtnRef = React.useRef<HTMLButtonElement | null>(null)
  const [draggedFrameId, setDraggedFrameId] = React.useState<string | null>(null)
  const [overFrameId, setOverFrameId] = React.useState<string | null>(null)
  const pendingFocusIdRef = React.useRef<string | null>(null)

  // 键盘调序或新增帧后，按稳定帧 ID 保持焦点并滚进视野。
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

  // 选中帧变化时确保它在缩略图视口里看得见。
  React.useEffect(() => {
    if (activeTarget.kind !== 'frame') return
    const button = itemRefs.current.get(activeTarget.frameId)
    if (button && typeof button.scrollIntoView === 'function') {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [activeTarget])

  const scrollByStep = (direction: -1 | 1): void => {
    const el = viewportRef.current
    if (!el) return
    const step = 220
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: direction * step, behavior: shouldReduceMotion() ? 'auto' : 'smooth' })
    } else {
      el.scrollLeft += direction * step
    }
  }

  const showScrollArrows = display.totalCount > 5
  const isVideoActive = activeTarget.kind === 'video'

  const addDisabledReason = display.isAtCapacity
    ? display.capability.maxFrames === 0
      ? t('storyboardEditor.frames.addDisabledUnsupported')
      : t('storyboardEditor.frames.addDisabledMax', { max: display.capability.maxFrames ?? 0 })
    : undefined

  // 更换首尾时的临时角标推导（按镜内先后顺序确定首/尾，未满 2 张时标选中序）。
  const pairDraftBadgeOf = (frameId: string): 'first' | 'last' | 'picked' | null => {
    if (!pickingPair || !pickingPair.includes(frameId)) return null
    if (pickingPair.length < 2) return 'picked'
    const idxA = display.items.findIndex((item) => item.frame.id === pickingPair[0])
    const idxB = display.items.findIndex((item) => item.frame.id === pickingPair[1])
    if (idxA < 0 || idxB < 0) return 'picked'
    const firstId = idxA < idxB ? pickingPair[0] : pickingPair[1]
    return frameId === firstId ? 'first' : 'last'
  }

  // 一条键盘焦点路径：所有缩略图 → 视频 → + 画面。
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
          {showScrollArrows ? (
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
            className="flex min-w-0 flex-initial items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {display.items.map((item, index) => {
              const { frame, position, badge } = item
              const thumbUrl = thumbnailUrlOf(item, frameImageUrls)
              const isSelected = activeTarget.kind === 'frame' && activeTarget.frameId === frame.id
              const pairBadge = pairDraftBadgeOf(frame.id)
              const isDragTarget = overFrameId === frame.id && draggedFrameId !== null && draggedFrameId !== frame.id
              const effectiveBadge = pickingPair ? pairBadge : badge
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
                    'relative shrink-0 overflow-hidden rounded-nomi-sm p-0 font-normal',
                    compactThumb ? 'h-8 w-12' : 'h-9 w-14',
                    thumbUrl ? 'border-nomi-line bg-nomi-ink-10' : 'border-dashed border-nomi-line bg-nomi-ink-05',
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
                        'pointer-events-none h-full w-full object-cover',
                        !pickingPair && badge === 'excluded' && 'opacity-45',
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

                  {/* 右下角单枚角标：首帧 / 尾帧 / 这次不发 / 待补 */}
                  {badgeText ? (
                    <span
                      data-shot-frame-badge-label={effectiveBadge ?? undefined}
                      className={cn(
                        'pointer-events-none absolute bottom-0.5 right-0.5 max-w-[calc(100%-4px)] truncate rounded-nomi-sm px-1 text-micro font-medium leading-tight',
                        'bg-nomi-ink/85 text-nomi-paper',
                      )}
                    >
                      {badgeText}
                    </span>
                  ) : !thumbUrl ? (
                    <span className="pointer-events-none absolute bottom-0.5 right-1 text-micro leading-tight text-nomi-ink-60">
                      {t('storyboardEditor.frames.badgeNeeded')}
                    </span>
                  ) : null}
                </WorkbenchButton>
              )
            })}
          </div>

          {showScrollArrows ? (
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

      {/* 行尾两颗控件常驻可见，按钮文字永不截断 */}
      <div className="flex shrink-0 items-center gap-1.5">
        <WorkbenchButton
          ref={videoBtnRef}
          size="xs"
          iconTier="corner"
          variant={isVideoActive ? 'primary' : 'default'}
          aria-pressed={isVideoActive}
          data-shot-frame-video="true"
          onClick={onSelectVideo}
          onKeyDown={(event) => handleStripKeyDown(event, display.items.length)}
          className="h-7 shrink-0 px-2 text-caption"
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
        ) : addTriggerButton}
      </div>
    </div>
  )
}
