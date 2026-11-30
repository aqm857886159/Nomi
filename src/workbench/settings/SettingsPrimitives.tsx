/**
 * 设置页唯一共用原语（Option S-A v2 · SettingsRedesign.board.json）。
 *
 * 三层图标与品牌徽标规则：
 * - Tier A（真实外部实体）：仅经 `leadingLogo` 槽传入官方 PNG / SVG（`SettingsLogoFrame` / `VendorLogoImage` / `NomiIdentityIcon`）。
 * - Tier B（导航与动作）：返回箭头与右侧 `>` 统一用 `ICON_TIERS` 尺寸。
 * - Tier C（普通设置行）：默认无任何左侧装饰性灰底图标框，纯文本优先 + `flex-1` 左栏与 `shrink-0` 右栏严格右对齐。
 */
import React, { type JSX } from 'react'
import { UnstyledButton } from '@mantine/core'
import { IconArrowLeft, IconChevronRight } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { ICON_TIERS, IconActionButton, VendorLogoImage } from '../../design'
import { cn } from '../../utils/cn'
import type { AssistantBrandIconSpec } from '../../config/assistantIcons'

export type SettingsPageHeaderProps = {
  title: React.ReactNode
  subtitle?: React.ReactNode
  onBack?: () => void
  backLabel?: string
  backAutoFocus?: boolean
  backButtonRef?: React.Ref<HTMLButtonElement>
  actions?: React.ReactNode
  boardAnchor?: string
  className?: string
}

export function SettingsPageHeader({
  title,
  subtitle,
  onBack,
  backLabel,
  backAutoFocus = false,
  backButtonRef,
  actions,
  boardAnchor,
  className,
}: SettingsPageHeaderProps): JSX.Element {
  const { t } = useTranslation()
  const resolvedBackLabel = backLabel ?? t('common.back')
  return (
    <header
      data-board={boardAnchor}
      className={cn(
        'flex h-14 min-h-14 flex-none items-center gap-2.5 border-b border-nomi-line bg-nomi-paper px-5 pr-14',
        className,
      )}
    >
      {onBack ? (
        <IconActionButton
          ref={backButtonRef}
          data-model-settings-back
          autoFocus={backAutoFocus}
          onClick={onBack}
          aria-label={resolvedBackLabel}
          title={resolvedBackLabel}
          className="size-8 shrink-0 text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          icon={<IconArrowLeft size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-body font-semibold leading-5 text-nomi-ink">{title}</h2>
        {subtitle ? (
          <p className="mt-0.5 truncate text-caption leading-4 text-nomi-ink-60">{subtitle}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  )
}

export type SettingsGroupProps = {
  title?: React.ReactNode
  titleId?: string
  headerRight?: React.ReactNode
  children: React.ReactNode
  className?: string
  contentClassName?: string
  boardAnchor?: string
  sectionId?: string
}

export function SettingsGroup({
  title,
  titleId,
  headerRight,
  children,
  className,
  contentClassName,
  boardAnchor,
  sectionId,
}: SettingsGroupProps): JSX.Element {
  return (
    <section
      data-board={boardAnchor}
      data-settings-section={sectionId}
      aria-labelledby={titleId}
      className={cn('space-y-1.5', className)}
    >
      {title || headerRight ? (
        <div className="flex items-baseline gap-3 px-0.5">
          {title ? (
            <h3 id={titleId} className="min-w-0 flex-1 text-caption font-medium text-nomi-ink-60">
              {title}
            </h3>
          ) : <span className="flex-1" />}
          {headerRight ? (
            <div className="shrink-0 text-micro text-nomi-ink-40">{headerRight}</div>
          ) : null}
        </div>
      ) : null}
      <div
        className={cn(
          'divide-y divide-nomi-line-soft overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper',
          contentClassName,
        )}
      >
        {children}
      </div>
    </section>
  )
}

export type SettingsRowProps = {
  title: React.ReactNode
  subtitle?: React.ReactNode
  /** 仅限 Tier A 真实外部实体（供应商 / 模型家族 / 外部 AI 助手 / MCP / 本机引擎 / Nomi 自身）。 */
  leadingLogo?: React.ReactNode
  trailing?: React.ReactNode
  chevron?: boolean
  onClick?: () => void
  disabled?: boolean
  className?: string
  boardAnchor?: string
  sectionId?: string
  ariaLabel?: string
  dataAttrs?: Record<string, string | undefined>
} & Record<`data-${string}`, string | undefined>

export function SettingsRow({
  title,
  subtitle,
  leadingLogo,
  trailing,
  chevron = false,
  onClick,
  disabled = false,
  className,
  boardAnchor,
  sectionId,
  ariaLabel,
  dataAttrs,
  ...rest
}: SettingsRowProps): JSX.Element {
  const inner = (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {leadingLogo ? <div className="shrink-0">{leadingLogo}</div> : null}
        <div className="min-w-0 flex-1">
          <div className="truncate text-body-sm font-medium leading-5 text-nomi-ink">{title}</div>
          {subtitle ? (
            <div className="mt-0.5 text-caption leading-snug text-nomi-ink-60">{subtitle}</div>
          ) : null}
        </div>
      </div>
      {trailing || chevron ? (
        <div className="flex shrink-0 items-center gap-2">
          {trailing}
          {chevron ? (
            <IconChevronRight
              size={ICON_TIERS.corner.size}
              stroke={ICON_TIERS.corner.stroke}
              className="shrink-0 text-nomi-ink-40"
              aria-hidden="true"
            />
          ) : null}
        </div>
      ) : null}
    </>
  )

  const sharedClass = cn(
    'flex min-h-12 w-full items-center gap-4 px-3.5 py-2.5 text-left',
    onClick && !disabled && 'cursor-pointer transition-colors duration-nomi-fast ease-nomi-fast hover:bg-nomi-ink-05',
    disabled && 'cursor-not-allowed opacity-50',
    className,
  )

  if (onClick) {
    return (
      <UnstyledButton
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-label={ariaLabel}
        data-board={boardAnchor}
        data-settings-section={sectionId}
        className={cn(sharedClass, 'border-0 bg-transparent')}
        {...dataAttrs}
        {...rest}
      >
        {inner}
      </UnstyledButton>
    )
  }

  return (
    <div
      data-board={boardAnchor}
      data-settings-section={sectionId}
      className={sharedClass}
      {...dataAttrs}
      {...rest}
    >
      {inner}
    </div>
  )
}

/** 统一 Tier A 品牌徽标白底描边框（浅/暗双模式自适应，与 VendorLogoImage 对齐）。 */
export function SettingsLogoFrame({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}): JSX.Element {
  return (
    <span
      className={cn(
        'grid size-7 shrink-0 place-items-center overflow-hidden rounded-nomi-sm border border-nomi-line bg-nomi-paper',
        className,
      )}
    >
      {children}
    </span>
  )
}

/** 渲染 `@lobehub/icons-static-svg` 官方外部助手 / MCP / 本机引擎 SVG（暗色自动反相单色图标）。 */
export function AssistantBrandLogo({
  icon,
  alt = '',
  size = 18,
  framed = true,
  className,
}: {
  icon: AssistantBrandIconSpec
  alt?: string
  size?: number
  framed?: boolean
  className?: string
}): JSX.Element {
  const img = (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center', !framed && className)}
      style={{ width: size, height: size }}
      aria-label={alt || undefined}
    >
      <VendorLogoImage
        src={icon.src}
        monochrome={icon.monochrome}
        className="size-full"
      />
    </span>
  )
  if (!framed) return img
  return <SettingsLogoFrame className={className}>{img}</SettingsLogoFrame>
}
