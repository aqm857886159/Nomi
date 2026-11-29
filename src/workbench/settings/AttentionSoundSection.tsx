import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlay, IconPlayerStop } from '@tabler/icons-react'
import { DesignButton, DesignSwitch, DesignCheckbox } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { ATTENTION_SOUND_LIMITS, type AttentionSoundSettings } from '../../../electron/shared/contracts/attentionSound'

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
  return <section data-settings-section="attention-sound" data-sound-state={playing ? 'playing' : settings?.custom ? 'custom' : settings?.enabled ? 'on' : 'off'} className="px-3.5 py-3">
    <div className="flex items-center justify-between gap-4" title={unavailable ? t('settings.sound.unavailable') : undefined}>
      <div className="min-w-0 flex-1">
        <div className="text-body-sm font-medium text-nomi-ink">{t('settings.sound.title')}</div>
        <p className="mt-0.5 text-caption leading-snug text-nomi-ink-60">{t('settings.sound.description')}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <DesignButton variant="default" size="xs" disabled={unavailable || busy} title={unavailable ? t('settings.sound.unavailable') : undefined} onClick={() => { void preview() }}
          leftSection={playing ? <IconPlayerStop size={13} stroke={1.8} /> : <IconPlayerPlay size={13} stroke={1.8} />}>
          {t(playing ? 'settings.sound.stop' : 'settings.sound.preview')}
        </DesignButton>
        <DesignSwitch aria-label={t('settings.sound.enabled')} checked={settings?.enabled ?? false} disabled={unavailable || busy}
          onChange={(event) => { const enabled = event.currentTarget.checked; void stop(); void perform(() => api!.set({ ...settings, enabled })) }} />
      </div>
    </div>
    {settings?.custom ? <div className="mt-2 truncate text-caption text-nomi-ink-60" title={settings.custom.name}>{settings.custom.name} · {t('settings.sound.duration', { seconds: settings.custom.durationSeconds.toFixed(1) })}</div> : null}
    <fieldset disabled={unavailable || busy || !settings?.enabled} title={!settings?.enabled ? t('settings.sound.enableFirst') : undefined} className="m-0 mt-3 grid min-w-0 gap-2 border-0 p-0 pb-3 disabled:opacity-40">
      <legend className="mb-1.5 text-caption text-nomi-ink-60">{t('settings.sound.events')}</legend>
      {(['decision', 'completed', 'slow'] as const).map((event) => <DesignCheckbox key={event}
        label={event === 'decision' ? t('settings.sound.decision') : event === 'completed' ? t('settings.sound.completed') : t('settings.sound.slow')} checked={settings?.events[event] ?? false}
        onChange={(input) => { const checked = input.currentTarget.checked; void perform(() => api!.set({ ...settings, events: { ...settings!.events, [event]: checked } })) }} />)}
    </fieldset>
    <div className="border-t border-nomi-line-soft pt-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-caption text-nomi-ink-80">{t('settings.sound.custom')}</span>
        <div className="flex gap-1" title={unavailable ? t('settings.sound.unavailable') : undefined}>
          <DesignButton variant="default" size="xs" disabled={unavailable || busy} onClick={() => { void pick() }}>{t('settings.sound.replace')}</DesignButton>
          {settings?.custom ? <DesignButton variant="subtle" size="xs" disabled={busy} onClick={() => { void stop(); void perform(() => api!.reset()) }}>{t('settings.sound.reset')}</DesignButton> : null}
        </div>
      </div>
      <p className="mt-1.5 text-micro text-nomi-ink-40">{t('settings.sound.formats')}</p>
    </div>
    {error ? <p role="alert" className="mt-2 text-caption text-nomi-danger">{error === 'invalid' ? t('settings.sound.invalid') : error === 'previewError' ? t('settings.sound.previewError') : t('settings.sound.saveError')}</p> : null}
  </section>
}
