import React, { type JSX } from 'react'
import { IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { confirmDialog, DesignModal, ICON_TIERS, IconActionButton } from '../../design'
import { useSettingsEscape } from '../../design/overlayLayers'
import { hasSettingsUnsavedChanges } from '../../workbench/settings/settingsUnsavedChanges'
import type { ModelSettingsDialogEscapeAction } from './modelSettingsNavigation'

export function ModelSettingsDetailDialog({
  label,
  onClose,
  escapeAction,
  children,
}: {
  label: string
  onClose: () => void
  escapeAction: ModelSettingsDialogEscapeAction
  children: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const contentRef = React.useRef<HTMLDivElement>(null)
  const closePromptOpenRef = React.useRef(false)

  const requestClose = React.useCallback(async (): Promise<void> => {
    if (!hasSettingsUnsavedChanges(contentRef.current)) {
      onClose()
      return
    }
    if (closePromptOpenRef.current) return
    closePromptOpenRef.current = true
    try {
      const discard = await confirmDialog({
        title: t('settings.unsaved.title'),
        message: t('settings.unsaved.message'),
        confirmLabel: t('settings.unsaved.discard'),
        danger: true,
      })
      if (discard) onClose()
    } finally {
      closePromptOpenRef.current = false
    }
  }, [onClose, t])

  const escape = useSettingsEscape(contentRef, () => {
    if (escapeAction === 'back') window.dispatchEvent(new CustomEvent('nomi-model-settings-back'))
    if (escapeAction === 'close') void requestClose()
  })

  return (
    <DesignModal
      opened
      onClose={() => { void requestClose() }}
      title={label}
      centered
      size={880}
      padding={0}
      withCloseButton={false}
      {...escape}
      closeOnClickOutside
      returnFocus
      // 高度上限和滚动归属归外壳（设计系统 §3.5）：这里只给工作台的固定高度 640（翻页时弹窗不跳），
      // 窗口更矮时由外壳的上限压住；各页自己的列表在页里滚。
      classNames={{
        content: 'h-[640px] w-full rounded-nomi-lg shadow-nomi-lg',
        header: 'sr-only',
        body: 'relative p-0',
      }}
    >
      <div
        ref={contentRef}
        data-model-settings-dialog
        className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden [&_[data-model-settings-page]>header]:pr-12"
      >
        <IconActionButton
          size={28}
          onClick={() => { void requestClose() }}
          aria-label={t('settings.close')}
          title={t('settings.close')}
          className="absolute right-3 top-3 z-30 !size-7 bg-nomi-paper/95 text-nomi-ink-60 shadow-nomi-sm backdrop-blur-sm hover:bg-nomi-ink-05 hover:text-nomi-ink"
          icon={<IconX size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
        />
        {children}
      </div>
    </DesignModal>
  )
}
