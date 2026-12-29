import type { JSX, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlus } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../design/actions'
import { cn } from '../../utils/cn'

/** 画面角落的浅底圆片（时长与悬停「+」共用同一份浅底，对齐 ChatCut 2026-12-29 实看）。 */
export const MEDIA_OVERLAY_CHIP_CLASS = 'bg-nomi-paper/90 text-nomi-ink shadow-nomi-sm'

/**
 * 整个库里每一格同宽同高，形状只看库里大多数素材的真实文件像素长宽：
 * 多数竖（h > w）用 9:16；多数横（w > h）、一样多或全无像素尺寸都用 16:9。
 * 不读登记画幅，也不读片子画幅。
 */
export function mediaGridIsPortrait(ratios: readonly (number | null | undefined)[]): boolean {
  let landscape = 0
  let portrait = 0
  for (const ratio of ratios) {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) continue
    if (ratio > 1) landscape += 1
    else if (ratio < 1) portrait += 1
  }
  return portrait > landscape
}

export function mediaGridAspectCss(portrait: boolean): string {
  return portrait ? '9 / 16' : '16 / 9'
}

export function mediaGridColumnsClass(portrait: boolean): string {
  return portrait
    ? 'grid-cols-[repeat(auto-fill,minmax(68px,1fr))]'
    : 'grid-cols-[repeat(auto-fill,minmax(96px,1fr))]'
}

/** 只读真实文件像素长宽，不读登记画幅。 */
export function assetPixelRatio(asset: { dimensions?: { width: number; height: number } }): number | undefined {
  const { dimensions } = asset
  if (!dimensions || !Number.isFinite(dimensions.width) || !Number.isFinite(dimensions.height)) return undefined
  if (dimensions.width <= 0 || dimensions.height <= 0) return undefined
  return dimensions.width / dimensions.height
}

/** 卡片本身只预览和拖动；右上角 24px 浅色圆「+」另占一个焦点，双击的第二下不再加一段。 */
export function AddToTimelineButton({ name, onAdd, className }: {
  name: string
  onAdd: () => void
  className?: string
}): JSX.Element {
  const { t } = useTranslation()
  const label = t('timelineEditor.addNamed', { name })
  return (
    <WorkbenchIconButton
      data-add-to-timeline=""
      size="sm"
      iconTier="corner"
      icon={<IconPlus aria-hidden="true" />}
      label={label}
      className={cn(
        'size-6 rounded-full',
        MEDIA_OVERLAY_CHIP_CLASS,
        'hover:bg-nomi-paper hover:text-nomi-ink',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nomi-ink focus-visible:ring-offset-1 focus-visible:ring-offset-nomi-paper',
        className,
      )}
      draggable={false}
      onClick={(event) => {
        event.stopPropagation()
        if (event.detail <= 1) onAdd()
      }}
    />
  )
}

/**
 * 片库与素材库共用的素材格：
 * - 同库每格同宽同高（16:9 或 9:16），画面居中按原比例整张放，不裁不拉；
 * - 时长一直在画面右下角，不让开、不挪；
 * - 悬停或键盘走到时右上角出 24px 浅圆「+」，左上角放镜号或类型小图标，互不打架；
 * - 画面下方名字占满一整行，片库与素材库并排时名字行完全对齐。
 */
export function MediaLibraryTile({
  portrait,
  media,
  topLeft,
  topRight,
  bottomLeft,
  duration,
  caption,
  captionTitle,
  captionStrong = false,
  active = false,
  addToTimeline,
  revealAdd = false,
  surface,
  className,
}: {
  portrait: boolean
  media: ReactNode
  topLeft?: ReactNode
  topRight?: ReactNode
  bottomLeft?: ReactNode
  duration?: ReactNode
  caption: ReactNode
  captionTitle?: string
  captionStrong?: boolean
  active?: boolean
  addToTimeline?: { name: string; onAdd: () => void }
  revealAdd?: boolean
  surface: (content: ReactNode) => ReactNode
  className?: string
}): JSX.Element {
  const frame = (
    <span
      data-media-frame="true"
      data-media-aspect={portrait ? '9:16' : '16:9'}
      className={cn(
        'relative flex w-full items-center justify-center overflow-hidden rounded-nomi-sm bg-nomi-ink-05',
        'group-hover/tile:brightness-95 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-nomi-ink',
        active && 'shadow-[0_0_0_2px_var(--nomi-paper),0_0_0_4px_var(--nomi-ink)]',
      )}
      style={{ aspectRatio: mediaGridAspectCss(portrait) }}
    >
      {media}
      {topLeft ? (
        <span className="pointer-events-none absolute left-[5px] top-[5px] z-[2] flex items-center gap-1">
          {topLeft}
        </span>
      ) : null}
      {topRight ? (
        <span className="absolute right-[5px] top-[5px] z-[2] flex items-center gap-1">
          {topRight}
        </span>
      ) : null}
      {bottomLeft ? (
        <span className="pointer-events-none absolute bottom-[5px] left-[5px] z-[2] flex items-center gap-1">
          {bottomLeft}
        </span>
      ) : null}
      {duration ? (
        <span
          data-shot-duration=""
          data-media-duration="true"
          className={cn(
            'pointer-events-none absolute bottom-[5px] right-[5px] z-[2] h-[18px] rounded-field px-[5px]',
            'text-micro leading-[18px] tabular-nums',
            MEDIA_OVERLAY_CHIP_CLASS,
          )}
        >
          {duration}
        </span>
      ) : null}
    </span>
  )
  const label = (
    <span
      data-media-caption="true"
      title={captionTitle}
      className={cn(
        'mt-1 block h-[18px] truncate text-caption leading-[18px] text-nomi-ink-80',
        captionStrong && 'font-semibold text-nomi-ink',
      )}
    >
      {caption}
    </span>
  )
  return (
    <div
      className={cn('group/tile relative min-w-0 self-start', className)}
      data-media-tile="true"
      data-reveal-add={revealAdd ? 'true' : undefined}
    >
      {surface(<>{frame}{label}</>)}
      {addToTimeline ? (
        <AddToTimelineButton
          className={cn(
            'absolute right-[5px] top-[5px] z-[3]',
            'opacity-0 transition-opacity duration-nomi-fast',
            'group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 focus-visible:opacity-100',
            'group-data-[reveal-add=true]/tile:opacity-100',
          )}
          name={addToTimeline.name}
          onAdd={addToTimeline.onAdd}
        />
      ) : null}
    </div>
  )
}
