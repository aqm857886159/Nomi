import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlay, IconPlayerStop } from '@tabler/icons-react'
import { DesignButton, DesignCheckbox, DesignSwitch, ICON_TIERS } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { ATTENTION_SOUND_LIMITS, type AttentionSoundSettings } from '../../../electron/shared/contracts/attentionSound'
import { SettingsRow } from './SettingsPrimitives'

export function AttentionSoundSection(): JSX.Element {
  const { t } = useTranslation()
  const api = getDesktopBridge()?.settings?.attentionSound
  const [settings, setSettings] = React.useState<AttentionSoundSettings | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [playing, setPlaying] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    if (api) void api.get().then((value) => { if (mounted.current) setSettings(value) }).catch(() => setError('saveError'))
    return () => { mounted.current = false; clearTimeout(timer.current); void api?.stop().catch(() => undefined) }
  }, [api])
  const perform = async (operation: () => Promise<AttentionSoundSettings>): Promise<void> => {
    setBusy(true); setError(null)
    try { const value = await operation(); if (mounted.current) setSettings(value) }
    catch { if (mounted.current) setError('saveError') }
    finally { if (mounted.current) setBusy(false) }
  }
  const stop = async (): Promise<void> => {
    clearTimeout(timer.current); setPlaying(false)
    await api?.stop().catch(() => undefined)
  }
  const preview = async (): Promise<void> => {
    if (!api) return
    if (playing) { await stop(); return }
    setError(null); setPlaying(true)
    try {
      const result = await api.preview()
      if (!mounted.current) { await api.stop(); return }
      if (!result.ok) { setPlaying(false); setError('previewError'); return }
      timer.current = setTimeout(() => { setPlaying(false) }, ATTENTION_SOUND_LIMITS.previewMs)
    } catch { setPlaying(false); setError('previewError') }
  }
  const pick = async (): Promise<void> => {
    if (!api) return
    await stop(); setBusy(true); setError(null)
    try {
      const result = await api.pick()
      if (result.ok) setSettings(result.settings)
      else if (result.reason !== 'canceled') setError(result.reason === 'invalid' ? 'invalid' : 'saveError')
    } catch { setError('saveError') }
    finally { setBusy(false) }
  }
  const unavailable = !api || !settings
  return (
    <section
      data-settings-section="attention-sound"
      data-sound-state={playing ? 'playing' : settings?.custom ? 'custom' : settings?.enabled ? 'on' : 'off'}
      className="divide-y divide-nomi-line-soft"
    >
      <SettingsRow
        wideHint
        title={t('settings.sound.title')}
        subtitle={t('settings.sound.description')}
        trailing={(
          <span title={unavailable ? t('settings.sound.unavailable') : undefined}>
            <DesignSwitch
              aria-label={t('settings.sound.enabled')}
              checked={settings?.enabled ?? false}
              disabled={unavailable || busy}
              onChange={(event) => {
                const enabled = event.currentTarget.checked
                void stop()
                void perform(() => api!.set({ ...settings, enabled }))
              }}
            />
          </span>
        )}
      />
      <SettingsRow
        title={
          settings?.custom
            ? `${settings.custom.name} · ${t('settings.sound.duration', { seconds: settings.custom.durationSeconds.toFixed(1) })}`
            : t('settings.sound.brand')
        }
        trailing={(
          <>
            <DesignButton
              variant="default"
              size="xs"
              disabled={unavailable || busy}
              title={unavailable ? t('settings.sound.unavailable') : undefined}
              onClick={() => { void preview() }}
              leftSection={playing ? <IconPlayerStop size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} /> : <IconPlayerPlay size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} />}
            >
              {t(playing ? 'settings.sound.stop' : 'settings.sound.preview')}
            </DesignButton>
            <DesignButton
              variant="default"
              size="xs"
              disabled={unavailable || busy}
              title={unavailable ? t('settings.sound.unavailable') : t('settings.sound.formats')}
              onClick={() => { void pick() }}
            >
              {t('settings.sound.replace')}
            </DesignButton>
            {settings?.custom ? (
              <DesignButton
                variant="subtle"
                size="xs"
                disabled={busy}
                onClick={() => { void stop(); void perform(() => api!.reset()) }}
              >
                {t('settings.sound.reset')}
              </DesignButton>
            ) : null}
          </>
        )}
      />
      <fieldset
        disabled={unavailable || busy || !settings?.enabled}
        title={!settings?.enabled ? t('settings.sound.enableFirst') : undefined}
        className="m-0 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-0 px-3 py-3 disabled:opacity-40"
      >
        <legend className="sr-only">{t('settings.sound.events')}</legend>
        {(['decision', 'completed', 'slow'] as const).map((event) => (
          <DesignCheckbox
            key={event}
            size="xs"
            label={event === 'decision' ? t('settings.sound.decision') : event === 'completed' ? t('settings.sound.completed') : t('settings.sound.slow')}
            checked={settings?.events[event] ?? false}
            onChange={(input) => {
              const checked = input.currentTarget.checked
              void perform(() => api!.set({ ...settings, events: { ...settings!.events, [event]: checked } }))
            }}
          />
        ))}
      </fieldset>
      {error ? (
        <p role="alert" className="m-0 px-3 py-2 text-caption text-nomi-danger-ink">
          {error === 'invalid' ? t('settings.sound.invalid') : error === 'previewError' ? t('settings.sound.previewError') : t('settings.sound.saveError')}
        </p>
      ) : null}
    </section>
  )
}
