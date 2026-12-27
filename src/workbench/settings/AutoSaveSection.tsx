import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconFolder } from '@tabler/icons-react'
import type { AutoSavePrefs, AutoSaveSettings } from '../../../electron/shared/contracts/autoSave'
import { DesignButton, DesignSwitch, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { SettingsGroup, SettingsRow } from './SettingsPrimitives'

/** 自动另存：开关；开着时下面一行是存到哪 + 选文件夹。开关上显示的永远是主进程回来的那份，写不进就停在原样并说一句。 */
export function AutoSaveSection(): JSX.Element | null {
  const { t } = useTranslation()
  const assets = getDesktopBridge()?.assets
  const [settings, setSettings] = React.useState<AutoSaveSettings | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [readVersion, retry] = React.useReducer((version: number) => version + 1, 0)
  const [error, setError] = React.useState<'readFailed' | 'saveFailed' | null>(null)

  React.useEffect(() => {
    let active = true
    void assets?.getAutoSavePrefs?.()
      .then((value) => {
        if (!active) return
        setSettings(value)
        setError(null)
      })
      .catch(() => {
        if (!active) return
        setSettings(null)
        setError('readFailed')
      })
    return () => { active = false }
  }, [assets, readVersion])

  if (!assets?.getAutoSavePrefs || !assets.setAutoSavePrefs || !assets.pickSaveDir) return null
  const { setAutoSavePrefs, pickSaveDir } = assets
  const enabled = settings?.enabled ?? false
  const dir = settings?.dir ?? ''

  // next 回 null = 用户在系统对话框里点了取消，什么都不改。
  const change = async (next: () => Promise<AutoSavePrefs | null>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const prefs = await next()
      if (prefs) setSettings(await setAutoSavePrefs(prefs))
    } catch {
      setError('saveFailed')
    } finally {
      setBusy(false)
    }
  }
  const pickFolder = async (): Promise<AutoSavePrefs | null> => {
    const picked = await pickSaveDir()
    return picked.dir ? { enabled: true, dir: picked.dir } : null
  }
  // 还没选过文件夹就打开：先选文件夹，选好才算开。「开着但没地方存」这个状态从界面上走不出来。
  const toggle = (on: boolean): void => {
    void change(on && !dir ? pickFolder : async () => ({ enabled: on, dir }))
  }

  const problem = error ? t(error === 'readFailed' ? 'settings.autoSave.readFailed' : 'settings.autoSave.saveFailed')
    : enabled && !dir ? t('settings.autoSave.noFolderYet')
      : enabled && settings?.folderMissing ? t('settings.autoSave.folderMissing') : null

  return (
    <SettingsGroup title={t('settings.autoSave.title')} sectionId="auto-save">
      <SettingsRow
        wideHint
        title={t('settings.autoSave.switch')}
        trailing={settings ? (
          <DesignSwitch
            aria-label={t('settings.autoSave.switch')}
            checked={enabled}
            disabled={busy}
            onChange={(event) => toggle(event.currentTarget.checked)}
          />
        ) : error === 'readFailed' ? (
          <DesignButton type="button" size="xs" variant="default" onClick={() => { setError(null); retry() }}>
            {t('common.retry')}
          </DesignButton>
        ) : null}
      />
      {enabled || problem ? (
        <div className="space-y-2 p-3">
          {enabled ? (
            <div className="flex items-center gap-2">
              {dir ? (
                <div className="min-w-0 flex-1 break-all rounded-nomi-sm border border-nomi-line bg-nomi-ink-05 px-3 py-1.5 font-mono text-caption text-nomi-ink-80" data-auto-save-path title={dir}>{dir}</div>
              ) : null}
              <DesignButton
                type="button"
                size="xs"
                variant="default"
                className="shrink-0"
                disabled={busy}
                leftSection={<IconFolder size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
                onClick={() => { void change(pickFolder) }}
              >
                {t('settings.autoSave.pick')}
              </DesignButton>
            </div>
          ) : null}
          {problem ? (
            <p role="alert" data-auto-save-problem className="m-0 text-caption text-workbench-danger-ink">{problem}</p>
          ) : null}
        </div>
      ) : null}
    </SettingsGroup>
  )
}
