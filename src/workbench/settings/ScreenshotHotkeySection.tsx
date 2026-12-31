/**
 * 设置 · 通用 · 全局截图热键。
 *
 * 默认关（用户 2026-08-02 拍板）：全局热键会抢占用户在别的软件里的按键、macOS 还要「屏幕录制」系统权限，
 * 装完就默认占一组键 + 弹权限框太打扰。
 *
 * 这一块的诚实交付有两处，缺一不可：
 * ① **键没抢到要说**——Electron 的 globalShortcut.register 在键被别的应用占用时**只静默返回 false**，
 *    不说的话用户会一直按一直没反应；
 * ② **权限没给要指路**——macOS 的屏幕录制权限**没法程序化申请**（askForMediaAccess 只支持
 *    microphone/camera），只能带用户去系统设置，并说清「改完要重开 Nomi」。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconExternalLink } from '@tabler/icons-react'
import { DesignButton, DesignSwitch, ICON_TIERS, NomiSegmented } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { ScreenshotHotkeyStatus } from '../../desktop/bridge'
import { shellChromePlatform } from '../../ui/app-shell/shellGeometry'
import { notify } from '../../ui/notificationPolicy'
import { SettingsRow } from './SettingsPrimitives'

/** 可选的几组键：都刻意避开系统占死的（⌘⇧3/4/5 截图、⌘⇧Q 注销）。 */
const ACCELERATORS = ['Alt+Shift+Q', 'Alt+Shift+S', 'Alt+Shift+A', 'CommandOrControl+Alt+Q']

export function ScreenshotHotkeySection(): JSX.Element {
  const { t } = useTranslation()
  const [status, setStatus] = React.useState<ScreenshotHotkeyStatus | null>(null)
  const [busy, setBusy] = React.useState(false)

  React.useEffect(() => {
    void getDesktopBridge()?.screenshot?.get?.().then((next) => setStatus(next ?? null)).catch(() => undefined)
  }, [])

  const [applyError, setApplyError] = React.useState<string | null>(null)

  const apply = React.useCallback((enabled: boolean, accelerator: string) => {
    setBusy(true)
    void getDesktopBridge()
      ?.screenshot?.set?.({ enabled, accelerator })
      .then((next) => {
        setApplyError(null)
        if (next) setStatus(next)
      })
      // 主进程没设成：开关 / 组合键留在原值（status 只在成功时更新），就地说明，不再无反应。
      .catch(() => notify({
        identity: 'settings:screenshot-hotkey',
        reason: 'set-failed',
        message: t(status?.enabled === enabled ? 'settings.general.screenshotKeyChangeFailed' : enabled ? 'settings.general.screenshotEnableFailed' : 'settings.general.screenshotDisableFailed'),
        type: 'error',
        level: 'inline',
        present: setApplyError,
      }))
      .finally(() => setBusy(false))
  }, [t, status?.enabled])

  const enabled = status?.enabled ?? false
  const accelerator = status?.accelerator ?? ACCELERATORS[0] ?? 'Alt+Shift+Q'
  const needsPermission = enabled && status !== null && status.screenAccess !== 'granted'
  const keyTaken = enabled && status !== null && status.screenAccess === 'granted' && !status.registered

  const formatAccelerator = (option: string): string =>
    shellChromePlatform() === 'mac'
      ? option.replace('CommandOrControl', '⌘').replace('Alt', '⌥').replace('Shift', '⇧').replace(/\+/g, '')
      : option.replace('CommandOrControl', 'Ctrl')

  return (
    <div className="divide-y divide-nomi-line-soft">
      <SettingsRow
        wideHint
        title={t('settings.general.screenshot')}
        subtitle={t('settings.general.screenshotHint')}
        trailing={(
          <>
            {!enabled ? (
              <span
                className="font-mono text-caption text-nomi-ink-60"
                title={t('settings.general.screenshotKey')}
              >
                {formatAccelerator(accelerator)}
              </span>
            ) : null}
            <DesignSwitch
              checked={enabled}
              disabled={busy}
              onChange={(event) => apply(event.currentTarget.checked, accelerator)}
              aria-label={t('settings.general.screenshot')}
            />
          </>
        )}
      />

      {enabled ? (
        <SettingsRow
          title={t('settings.general.screenshotKey')}
          trailing={(
            <NomiSegmented
              ariaLabel={t('settings.general.screenshotKey')}
              density="compact"
              fit="content"
              value={accelerator}
              onChange={(option) => { if (!busy) apply(enabled, option) }}
              itemClassName="font-mono"
              options={ACCELERATORS.map((option) => ({
                value: option,
                label: formatAccelerator(option),
                disabled: busy,
                dataAttrs: { 'data-screenshot-accelerator': option },
              }))}
            />
          )}
        />
      ) : null}

      {applyError ? (
        <p role="alert" data-screenshot-warning="set-failed" className="m-0 px-3 py-2 text-caption text-nomi-danger-ink">
          {applyError}
        </p>
      ) : null}

      {keyTaken ? (
        <div
          data-screenshot-warning="taken"
          className="flex items-start gap-2 bg-nomi-ink-05 px-3 py-2 text-caption leading-4 text-nomi-ink-80"
        >
          <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="mt-0.5 flex-none text-nomi-warning-ink" aria-hidden />
          <span>{t('settings.general.screenshotKeyTaken')}</span>
        </div>
      ) : null}

      {needsPermission ? (
        <SettingsRow
          data-screenshot-warning="permission"
          title={t('settings.general.screenshotPermissionTitle')}
          subtitle={t('settings.general.screenshotNeedsPermission')}
          trailing={(
            <DesignButton
              type="button"
              size="xs"
              variant="default"
              leftSection={<IconExternalLink size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />}
              onClick={() => void getDesktopBridge()?.screenshot?.openPermissionSettings?.().catch(() => undefined)}
            >
              {t('settings.general.screenshotOpenSettings')}
            </DesignButton>
          )}
        />
      ) : null}
    </div>
  )
}
