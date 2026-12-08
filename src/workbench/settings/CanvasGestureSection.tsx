/**
 * 设置 · 通用 · 画布滚轮语义（需求 #832，2026-07-31 用户拍板 / 2026-08-03 补齐）。
 *
 * 为什么是「二选一」而不是定死一个：两拨人的肌肉记忆相反——鼠标党要滚轮=缩放（ComfyUI），
 * 触控板党要双指滑=平移（Figma）。定死任何一个都会让另一拨每天别扭，且没有退路。
 *
 * 芯片行的样式与选中态照抄同页 [[ScreenshotHotkeySection]]，不另发明一套控件（P4/设计一致性）。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { NomiSegmented } from '../../design'
import {
  setCanvasGestureScheme,
  useCanvasGestureScheme,
  type CanvasGestureScheme,
} from '../../utils/canvasGesturePreference'
import { SettingsRow } from './SettingsPrimitives'

const OPTIONS: { id: CanvasGestureScheme; labelKey: string; hintKey: string }[] = [
  { id: 'wheel-zoom', labelKey: 'settings.general.canvasGestureZoom', hintKey: 'settings.general.canvasGestureZoomHint' },
  { id: 'modifier-zoom', labelKey: 'settings.general.canvasGesturePan', hintKey: 'settings.general.canvasGesturePanHint' },
]

export function CanvasGestureSection(): JSX.Element {
  const { t } = useTranslation()
  const scheme = useCanvasGestureScheme()
  const active = OPTIONS.find((option) => option.id === scheme) ?? OPTIONS[0]

  return (
    <SettingsRow
      title={t('settings.general.canvasGesture')}
      subtitle={t(active.hintKey)}
      trailing={(
        <NomiSegmented
          ariaLabel={t('settings.general.canvasGesture')}
          density="compact"
          fit="content"
          value={scheme}
          onChange={(next) => setCanvasGestureScheme(next as CanvasGestureScheme)}
          options={OPTIONS.map((option) => ({
            value: option.id,
            label: t(option.labelKey),
            dataAttrs: { 'data-canvas-gesture-scheme': option.id },
          }))}
        />
      )}
    />
  )
}
