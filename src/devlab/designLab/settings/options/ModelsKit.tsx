import React, { useState } from 'react'
import { DesignSearchInput, DesignSwitch, DesignTextInput, NomiSegmented, VendorLogoImage } from '../../../../design'
import { VENDOR_LOGOS } from '../../../../assets/vendor-logos'
import { ASSISTANT_BRAND_ICONS } from '../../../../config/assistantIcons'
import antigravity from '@lobehub/icons-static-svg/icons/antigravity-color.svg'
import { Action, Next, Row } from './Layout'
import { useOptions } from './optionsContext'

const BRANDS: Record<string, { src: string; monochrome?: boolean }> = {
  ...Object.fromEntries(Object.entries(VENDOR_LOGOS).map(([key, src]) => [key, { src }])),
  ...ASSISTANT_BRAND_ICONS,
  antigravity: { src: antigravity },
}
export function Logo({ id }: { id: string }) {
  return BRANDS[id] ? <VendorLogoImage {...BRANDS[id]} className="size-6 shrink-0" /> : null
}
export function LinkRow({
  page,
  label,
  hint,
  brand,
  title,
}: {
  page: string
  label: string
  hint?: string
  brand?: string
  title?: string
}) {
  const { go } = useOptions()
  return (
    <Next
      label={label}
      hint={hint}
      leading={brand ? <Logo id={brand} /> : undefined}
      onClick={() => go(page, title || label)}
    />
  )
}
export function Field({
  label,
  value = '',
  secret = false,
  focus = false,
}: {
  label: string
  value?: string
  secret?: boolean
  focus?: boolean
}) {
  return (
    <Row label={label}>
      <DesignTextInput
        size="xs"
        className="min-w-0 w-full"
        aria-label={label}
        autoFocus={focus}
        defaultValue={value}
        type={secret ? 'password' : 'text'}
        autoComplete="off"
      />
    </Row>
  )
}
export function Toggle({ label, initial = true }: { label: string; initial?: boolean }) {
  return (
    <Row label={label}>
      <DesignSwitch aria-label={label} defaultChecked={initial} />
    </Row>
  )
}
export function Choose({
  label,
  items,
  onChange,
}: {
  label: string
  items: string[]
  onChange?: (value: string) => void
}) {
  const [value, set] = useState(items[0])
  return (
    <NomiSegmented
      ariaLabel={label}
      density="compact"
      value={items.includes(value) ? value : items[0]}
      options={items.map((name) => ({ label: name, value: name }))}
      onChange={(v) => {
        set(v)
        onChange?.(v)
      }}
    />
  )
}
export function Search({ query, set, label }: { query: string; set: (s: string) => void; label: string }) {
  return (
    <DesignSearchInput
      className="w-full"
      size="md"
      value={query}
      onChange={set}
      ariaLabel={label}
      placeholder={label}
    />
  )
}
// Outbound / destructive operations are intent previews in the lab. The reviewer can
// inspect their placement without opening a website, touching the clipboard or writing a file.
export function Intent({
  children,
  primary = false,
  detail,
}: {
  children: string
  primary?: boolean
  detail?: string
}) {
  const [show, set] = useState(false)
  const { t } = useOptions()
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1">
      <Action primary={primary} onClick={() => set(!show)}>
        {children}
      </Action>
      {show && (
        <small role="status" className="break-words text-caption text-nomi-ink-60">
          {detail || t('此操作需在桌面应用中完成。', 'Continue in the desktop app.')}
        </small>
      )}
    </span>
  )
}
export function Fold({ label, children, open = false }: { label: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open || undefined} className="min-w-0 py-2">
      <summary className="cursor-pointer px-3 text-body-sm font-medium text-nomi-ink">{label}</summary>
      <div className="mt-2 space-y-2 [&>p]:px-3">{children}</div>
    </details>
  )
}
export function Bar({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 px-3 py-2">{children}</div>
}
export const MODEL_NAME = 'GPT Image 2.6 Sunburst'
export const LONG_MODEL =
  'Enterprise-Production-Cinematic-Image-to-Video-Multireference-High-Resolution-Preview-2026-12-07'
