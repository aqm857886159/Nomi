import type { WorkbenchMenuAction } from '../../../design/menu'
import { useTranslation } from 'react-i18next'
import { useCanvasMenuPreferenceStore } from '../store/canvasMenuPreferenceStore'
import { DEFAULT_CANVAS_MENU_PREFERENCE_SETTINGS } from '../../../../electron/shared/contracts/canvasMenuPreference'
import { notify } from '../../../ui/notificationPolicy'
import { moveCanvasIntentUp, type CanvasAddIntentId } from './canvasToolbarModel'

type AddMenuPreferenceActionId = 'reset' | 'hide' | 'up'

const ADD_MENU_DATA_ATTRIBUTES: Record<AddMenuPreferenceActionId, Record<string, string>> = {
  reset: { 'data-add-menu-reset': 'true' },
  hide: { 'data-add-menu-hide': 'true' },
  up: { 'data-add-menu-up': 'true' },
}

export function useCanvasAddPreferenceActions(onFeedback: (message: string) => void) {
  const { t } = useTranslation()
  const preference = useCanvasMenuPreferenceStore((state) => state.preference)
  const save = useCanvasMenuPreferenceStore((state) => state.save)

  return (
    intentId?: CanvasAddIntentId,
    previousIntentId?: CanvasAddIntentId,
    onDone?: () => void,
  ): WorkbenchMenuAction[] => {
    const apply = (value: typeof preference) => {
      onFeedback('')
      void save(value).then(() => {
        onFeedback('')
        onDone?.()
      }).catch(() => notify({
        identity: `canvas-menu:${intentId ?? 'reset'}`,
        reason: 'save-failed',
        message: t('canvas.menuPreference.saveFailed'),
        type: 'error',
        level: 'inline',
        present: onFeedback,
      }))
    }

    const action = (
      id: AddMenuPreferenceActionId,
      label: string,
      value: typeof preference,
    ): WorkbenchMenuAction => ({
      id,
      label,
      button: <button type="button" />,
      closeOnSelect: false,
      dataAttributes: ADD_MENU_DATA_ATTRIBUTES[id],
      onSelect: () => apply(value),
    })

    if (!intentId) {
      return preference.hiddenIntentIds.length || preference.orderedIntentIds.length
        ? [action('reset', t('canvas.menuPreference.reset'), DEFAULT_CANVAS_MENU_PREFERENCE_SETTINGS)]
        : []
    }

    const moved = previousIntentId
      ? moveCanvasIntentUp(preference, intentId, previousIntentId)
      : preference

    return [
      action('hide', t('canvas.menuPreference.hide'), {
        ...preference,
        hiddenIntentIds: [...preference.hiddenIntentIds, intentId],
      }),
      {
        ...action('up', t('canvas.menuPreference.moveUp'), moved),
        disabled: moved === preference,
      },
    ]
  }
}
