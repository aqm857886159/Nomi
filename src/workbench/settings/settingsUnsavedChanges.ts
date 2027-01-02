import React from 'react'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design/confirmDialogStore'

export const SETTINGS_UNSAVED_CHANGES_SELECTOR = '[data-settings-unsaved="true"]'

export function hasSettingsUnsavedChanges(
  root: { querySelector: (selector: string) => unknown } | null,
): boolean {
  return Boolean(root?.querySelector(SETTINGS_UNSAVED_CHANGES_SELECTOR))
}

/** 同一个编辑面里的退出和切换共用一次决定。没有改动时当场执行，保留原有焦点和事件顺序。 */
export function useSettingsDiscard() {
  const { t } = useTranslation()
  const asking = React.useRef(false)
  return React.useCallback(async (
    dirty: boolean,
    leave: () => void,
    switching?: { message: string; title?: string },
  ): Promise<void> => {
    if (asking.current) return
    if (!dirty) return leave()
    asking.current = true
    try {
      const discard = await confirmDialog({
        title: switching?.title ?? t('settings.unsaved.title'),
        message: switching?.message ?? t('settings.unsaved.message'),
        confirmLabel: switching ? t('settings.unsaved.scopeDiscardConfirm') : t('settings.unsaved.discard'),
        danger: true,
      })
      if (discard) leave()
    } finally {
      asking.current = false
    }
  }, [t])
}
