/**
 * 设置页唯一共用原语（Option S-A v2 · SettingsRedesign.board.json）。
 *
 * 三层图标与品牌徽标规则：
 * - Tier A（真实外部实体）：仅经 `leadingLogo` 槽传入官方 PNG / SVG（`SettingsLogoFrame` / `VendorLogoImage` / `NomiIdentityIcon`）。
 * - Tier B（导航与动作）：返回箭头与右侧 `>` 统一用 `ICON_TIERS` 尺寸。
 * - Tier C（普通设置行）：默认无任何左侧装饰性灰底图标框，纯文本优先 + `flex-1` 左栏与 `shrink-0` 右栏严格右对齐。
 */
import React, { type JSX } from 'react'
import { IconArrowLeft, IconChevronRight } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignButton, ICON_TIERS, IconActionButton, VendorLogoImage } from '../../design'
import { cn } from '../../utils/cn'
import type { AssistantBrandIconSpec } from '../../config/assistantIcons'

export type SettingsPageHeaderProps = {
  title: React.ReactNode
  titleTooltip?: string
  subtitle?: React.ReactNode
  onBack?: () => void
  backLabel?: string
  backDisabled?: boolean
  backAutoFocus?: boolean
  backButtonRef?: React.Ref<HTMLButtonElement>
  actions?: React.ReactNode
  boardAnchor?: string
  className?: string
}

export function SettingsPageHeader({
  title,
  titleTooltip,
  subtitle,
  onBack,
  backLabel,
  backDisabled = false,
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
        'flex h-14 min-h-14 flex-none items-center gap-2 border-b border-nomi-line-soft bg-nomi-paper px-4 pr-12',
        className,
      )}
    >
      {onBack ? (
        <IconActionButton
          ref={backButtonRef}
          data-model-settings-back
          disabled={backDisabled}
          autoFocus={backAutoFocus}
          onClick={onBack}
          aria-label={resolvedBackLabel}
          title={resolvedBackLabel}
          size={28}
          className="!size-7 shrink-0 text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          icon={<IconArrowLeft size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
        />
      ) : null}
      <div className="min-w-0 flex-1">
        {typeof title === 'string' ? (
          <h2
            className="m-0 truncate text-body font-semibold leading-5 text-nomi-ink"
            title={titleTooltip ?? title}
          >
            {title}
          </h2>
        ) : (
          <div className="min-w-0" title={titleTooltip}>{title}</div>
        )}
        {subtitle ? (
          <p
            className="m-0 mt-0.5 truncate text-caption leading-4 text-nomi-ink-60"
            title={typeof subtitle === 'string' ? subtitle : undefined}
          >
            {subtitle}
          </p>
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
      className={cn('min-w-0 space-y-2', className)}
    >
      {title || headerRight ? (
        <div className="flex items-center gap-3 px-1">
          {title ? (
            <h3 id={titleId} className="m-0 min-w-0 flex-1 text-caption font-semibold text-nomi-ink-60">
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
          'min-w-0 overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40 divide-y divide-nomi-line-soft',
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
  /** 当右侧只是窄控件（开关/小按钮）时给说明列更多宽度。 */
  wideHint?: boolean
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
  wideHint = false,
  onClick,
  disabled = false,
  className,
  boardAnchor,
  sectionId,
  ariaLabel,
  dataAttrs,
  ...rest
}: SettingsRowProps): JSX.Element {
  const hasTrailing = Boolean(trailing || chevron)
  const inner = (
    <>
      <div className="flex min-w-0 items-center gap-2 text-left">
        {leadingLogo ? <div className="shrink-0">{leadingLogo}</div> : null}
        <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere]">
          <div className="text-body-sm font-medium leading-5 text-nomi-ink">{title}</div>
          {subtitle ? (
            <div className="text-caption font-normal leading-4 text-nomi-ink-60">{subtitle}</div>
          ) : null}
        </div>
      </div>
      {hasTrailing ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end justify-self-end gap-2 text-right text-caption [overflow-wrap:anywhere] [&>*]:max-w-full">
          {trailing}
          {chevron ? (
            <IconChevronRight
              size={ICON_TIERS.tool.size}
              stroke={ICON_TIERS.tool.stroke}
              className="shrink-0 text-nomi-ink-60"
              aria-hidden="true"
            />
          ) : null}
        </div>
      ) : null}
    </>
  )

  const layoutClass = hasTrailing
    ? wideHint
      ? 'grid grid-cols-[minmax(0,1fr)_auto]'
      : 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
    : 'block'

  if (onClick) {
    return (
      <DesignButton
        type="button"
        size="xs"
        variant="subtle"
        disabled={disabled}
        onClick={onClick}
        aria-label={ariaLabel}
        data-board={boardAnchor}
        data-settings-section={sectionId}
        className={cn(
          '!block !h-auto w-full !rounded-none !border-0 !px-3 !py-3 text-left text-nomi-ink hover:bg-nomi-ink-05',
          '[&_.mantine-Button-inner]:!block [&_.mantine-Button-inner]:!h-auto [&_.mantine-Button-inner]:!w-full [&_.mantine-Button-label]:!block [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!w-full [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal',
          disabled && 'cursor-not-allowed opacity-50',
          className,
        )}
        {...dataAttrs}
        {...rest}
      >
        <span className={cn('w-full min-w-0 items-center gap-x-3 gap-y-2', hasTrailing ? 'grid grid-cols-[minmax(0,1fr)_auto]' : 'block')}>
          {inner}
        </span>
      </DesignButton>
    )
  }

  return (
    <div
      data-board={boardAnchor}
      data-settings-section={sectionId}
      className={cn('min-w-0 items-center gap-x-3 gap-y-2 px-3 py-3 text-left', layoutClass, disabled && 'opacity-50', className)}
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
        'grid size-7 shrink-0 place-items-center overflow-hidden rounded-nomi-sm border border-nomi-line-soft bg-nomi-paper',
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
