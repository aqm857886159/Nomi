import React from 'react'
import { IconEye, IconEyeOff } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { CredentialField, KnownVendor } from '../../config/knownVendors'
import { DesignButton, ICON_TIERS, IconActionButton } from '../../design'
import { cn } from '../../utils/cn'

type Props = {
  directory: KnownVendor
  vendorName: string
  layout: 'page' | 'card'
  id?: string
  formRef?: React.Ref<HTMLFormElement>
  firstInputRef?: React.Ref<HTMLInputElement>
  locked?: boolean
  busy: boolean
  onSave: (apiKey: string) => void
  saveError?: string
  onEdit?: () => void
}

export function KnownVendorCredentialForm({
  directory, vendorName, layout, id, formRef, firstInputRef, locked = false, busy, onSave, onEdit, saveError,
}: Props) {
  const { t } = useTranslation()
  const page = layout === 'page'
  const declared = directory.credentialFields
  const fields: readonly CredentialField[] = declared ?? [{
    key: 'apiKey',
    label: t('onboardingProviders.keyOnly.keyLabel', { name: vendorName }),
    placeholder: directory.credentialPlaceholder ?? t(page
      ? 'onboardingProviders.keyOnly.keyPlaceholder' : 'onboardingProviders.vendorCard.defaultKeyPlaceholder'),
    secret: true,
  }]
  const [missing, setMissing] = React.useState<string[]>([])
  const [revealed, setRevealed] = React.useState<string>()
  const errorId = React.useId()

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (locked || busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const parts = fields.map(field => String(values.get(field.key) ?? '').trim())
    const empty = fields.filter((_, index) => !parts[index]).map(field => field.key)
    setMissing(empty)
    if (empty.length) {
      const first = form.elements.namedItem(empty[0])
      if (first instanceof HTMLInputElement) first.focus()
      return
    }
    onSave(parts.join(directory.credentialJoin ?? ':'))
  }

  return (
    <form id={id} ref={formRef} onSubmit={submit} className="flex min-w-0 flex-col gap-2.5">
      {fields.map((field, index) => {
        const inputId = !declared && page ? `key-only-${directory.vendorKey}` : `${directory.vendorKey}-${field.key}`
        const label = declared ? `${vendorName} ${field.label}` : field.label
        const invalid = missing.includes(field.key) || Boolean(saveError)
        const visible = !locked && revealed === field.key
        const toggle = declared && field.secret && !locked
        return (
          <div key={field.key} className="flex min-w-0 flex-col gap-1">
            <label htmlFor={inputId} className={page || declared ? 'text-caption font-medium text-nomi-ink-80' : 'sr-only'}>
              {field.label}
            </label>
            <div className="relative">
              <input
                ref={index === 0 ? firstInputRef : undefined}
                id={inputId}
                name={field.key}
                type={locked || (field.secret && !visible) ? 'password' : 'text'}
                defaultValue={locked ? '••••••••' : ''}
                placeholder={field.placeholder}
                disabled={locked || busy}
                autoFocus={page && !locked && index === 0}
                data-model-settings-autofocus={page && !locked && index === 0 ? '' : undefined}
                data-model-connection-field="apiKey"
                aria-label={label}
                aria-invalid={invalid || undefined}
                aria-describedby={[field.hint && inputId + '-hint', invalid && errorId].filter(Boolean).join(' ') || undefined}
                onChange={(event) => {
                  if (missing.includes(field.key) && event.currentTarget.value.trim()) setMissing(keys => keys.filter(key => key !== field.key))
                  onEdit?.()
                }}
                className={cn(
                  'w-full rounded-nomi-sm border bg-nomi-paper text-body-sm text-nomi-ink',
                  'placeholder:text-nomi-ink-40 disabled:text-nomi-ink-40 disabled:opacity-100',
                  page ? 'h-10 px-3' : 'h-8 px-2.5', toggle && 'pr-10',
                  invalid ? 'border-workbench-danger' : 'border-nomi-line',
                )}
              />
              {toggle ? (
                <IconActionButton
                  size={28}
                  disabled={busy}
                  aria-controls={inputId}
                  aria-label={t(visible ? 'onboardingProviders.vendorCard.hideField' : 'onboardingProviders.vendorCard.showField', { name: field.label })}
                  title={t(visible ? 'onboardingProviders.vendorCard.hideField' : 'onboardingProviders.vendorCard.showField', { name: field.label })}
                  onClick={() => setRevealed(visible ? undefined : field.key)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 !size-7 text-nomi-ink-60"
                  icon={visible ? <IconEyeOff size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} /> : <IconEye size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} />}
                />
              ) : null}
            </div>
            {field.hint && <span id={inputId + '-hint'} className="text-micro text-nomi-ink-60">{field.hint}</span>}
          </div>
        )
      })}
      {(missing.length > 0 || saveError) && (
        <p id={errorId} role="alert" className="text-caption text-workbench-danger-ink">
          {saveError || t(declared ? 'onboardingProviders.vendorCard.fillAllCredentials' : page
            ? 'onboardingProviders.keyOnly.keyRequired' : 'onboardingProviders.vendorCard.pasteApiKeyFirst')}
        </p>
      )}
      {/* The card's DecisionBar sits alongside this form. Supply its native Enter submitter. */}
      {!page && (
        <DesignButton
          type="submit"
          size="xs"
          hidden
          aria-hidden="true"
          tabIndex={-1}
          aria-label={t('onboardingProviders.vendorCard.save')}
          className="hidden"
          disabled={busy}
        />
      )}
    </form>
  )
}
