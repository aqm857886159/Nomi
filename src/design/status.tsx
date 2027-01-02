import type { JSX } from 'react'
import { Badge, Progress, Skeleton, type BadgeProps, type ProgressProps, type SkeletonProps } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { cn } from '../utils/cn'
import { usePrefersReducedMotion } from './motion'

type StatusBadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const toneColorMap: Record<StatusBadgeTone, string> = {
  neutral: 'gray',
  info: 'blue',
  success: 'green',
  warning: 'yellow',
  danger: 'red',
}

export type StatusBadgeProps = Omit<BadgeProps, 'color'> & {
  tone?: StatusBadgeTone
}

/**
 * 采纳边界（2026-11-29 核实）：
 *   · `StatusBadge`：带字距（`tracking-[0.03em]`、`radius="md"`、`size="sm"`）的状态胶囊，现由凭据状态
 *     （`ModelSettingsHome`）使用；画布侧仍有手写状态徽章待迁（`NodeQueuedBadge` / `NodeDeconstructionBadge` /
 *     `TechnicalReviewBadge`）。
 *   · `DesignBadge`：紧凑标签（`radius="sm"`），现由生成列表状态标签（`GenerationListParts.tsx` 的 `ListStatusTag`）
 *     使用——并非「0 调用点」，二者共用封闭 5 色 `tone` 词表。新增徽章/标签二选一，不再手写裸色胶囊。
 */
export function StatusBadge({
  tone = 'neutral',
  className,
  variant = 'light',
  ...props
}: StatusBadgeProps): JSX.Element {
  const rootClassName = cn('tracking-[0.03em]', className)

  return (
    <Badge
      {...props}
      className={rootClassName}
      color={toneColorMap[tone]}
      radius="md"
      size={props.size ?? 'sm'}
      variant={variant}
    />
  )
}

/**
 * `DesignBadge` 与 `StatusBadge` 共用同一套 tone 词表——语义只有这五个，
 * 谁也不许再引第六种色。曾经 `DesignBadge` 直接透传 Mantine 的 `color`，
 * 于是 `color="grape"` 能绕过整套 token 上一块 Mantine 自带的紫（设计实验室的
 * PRO 徽章因此在四套候选配色下岿然不变）。收敛成封闭词表后，类型层就拦住了。
 *
 * 采纳边界（2026-11-29 核实）：用于紧凑状态/分类标签（如 `GenerationListParts.tsx` 的 `ListStatusTag`）；
 * 凭据类宽松胶囊走 `StatusBadge`。两者共用封闭 5 色 `tone` 词表。
 */
export type DesignBadgeProps = Omit<BadgeProps, 'color'> & {
  tone?: StatusBadgeTone
}

export function DesignBadge({
  tone = 'neutral',
  className,
  radius = 'sm',
  variant = 'light',
  ...props
}: DesignBadgeProps): JSX.Element {
  return <Badge {...props} className={className} color={toneColorMap[tone]} radius={radius} variant={variant} />
}

export type DesignProgressProps = ProgressProps

export function DesignProgress({ className, radius = 'sm', ...props }: DesignProgressProps): JSX.Element {
  return <Progress {...props} className={className} radius={radius} />
}

export type NomiSkeletonProps = Omit<SkeletonProps, 'animate' | 'visible'> & {
  /** 占位条数(列表/多行用);默认 1。 */
  lines?: number
  /** 每条高度 token class,默认 h-4。 */
  className?: string
  'aria-hidden'?: boolean | 'true' | 'false'
  'aria-label'?: string
  [key: `data-${string}`]: string | number | boolean | undefined
}

/**
 * 骨架屏表面色统一走设计系统 `--nomi-ink-10`（浅/深色自动翻转，不落回 Mantine 的 `gray-3` / `dark-4`），
 * 底层 `::before` 设为透明，避免用 `--mantine-color-body` 盖住卡片自身底色。
 */
const NOMI_SKELETON_SURFACE_CLASS = 'data-[visible]:before:bg-transparent data-[visible]:after:bg-nomi-ink-10'

/**
 * 内容骨架屏(pending 规范 #3):列表/面板数据 async 加载期的占位,替代「空白色块 /
 * return null / 空态文字」。底层走 Mantine `Skeleton`,系统开启「减弱动态效果」时不闪。
 */
export function NomiSkeleton({
  lines = 1,
  className,
  radius = 'xs',
  'aria-hidden': ariaHidden,
  'aria-label': ariaLabel,
  ...props
}: NomiSkeletonProps): JSX.Element {
  const { t } = useTranslation()
  const reducedMotion = usePrefersReducedMotion()
  const animate = !reducedMotion
  const hidden = ariaHidden === true || ariaHidden === 'true'
  const a11yProps = hidden
    ? { 'aria-hidden': true as const }
    : { role: 'status' as const, 'aria-label': ariaLabel ?? t('common.loading'), 'aria-busy': true as const }

  if (lines <= 1) {
    return (
      <Skeleton
        {...props}
        {...a11yProps}
        animate={animate}
        radius={radius}
        className={cn('h-4 w-full rounded-nomi-sm', NOMI_SKELETON_SURFACE_CLASS, className)}
      />
    )
  }

  return (
    <div className={cn('flex flex-col gap-2')} {...a11yProps}>
      {Array.from({ length: lines }).map((_, index) => (
        <Skeleton
          {...props}
          key={index}
          animate={animate}
          radius={radius}
          className={cn(
            'h-4 rounded-nomi-sm',
            NOMI_SKELETON_SURFACE_CLASS,
            // 多行时末行短一截,更像真实文本块
            index === lines - 1 ? 'w-3/5' : 'w-full',
            className,
          )}
        />
      ))}
    </div>
  )
}
