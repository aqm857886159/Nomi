import React, { useState } from 'react'
import { DesignCheckbox, DesignSwitch, NomiSegmented } from '../../../../design'
import { useNomiColorScheme } from '../../../../theme/colorScheme'
import { enSettings, zhSettings } from '../../../../i18n/locales/settings'
import { Action, Group, Row } from './Layout'
import { useOptions } from './optionsContext'
import { Privacy } from './GeneralPrivacy'

function Interaction() {
  const { en, scenario, t } = useOptions()
  const { general, sound } = en ? enSettings : zhSettings
  const [gesture, setGesture] = useState('zoom')
  const [hotkey, setHotkey] = useState(scenario === 'error')
  const [shortcut, setShortcut] = useState('⌥⇧Q')
  const [permission, setPermission] = useState(false)
  const [enabled, setEnabled] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [custom, setCustom] = useState(scenario === 'long')
  const [events, setEvents] = useState({ decision: true, completed: true, slow: false })

  return (
    <Group title={general.groupInteraction}>
      <Row
        label={general.canvasGesture}
        hint={gesture === 'zoom' ? general.canvasGestureZoomHint : general.canvasGesturePanHint}
      >
        <NomiSegmented
          ariaLabel={general.canvasGesture}
          density="compact"
          fit="content"
          value={gesture}
          onChange={setGesture}
          options={[
            { value: 'zoom', label: general.canvasGestureZoom },
            { value: 'pan', label: general.canvasGesturePan },
          ]}
        />
      </Row>
      <Row
        label={general.screenshot}
        hint={t('Nomi 在后台时也能截图到画布。', 'Capture to the canvas even while Nomi is in the background.')}
      >
        <span className="font-mono text-caption text-nomi-ink-60">{shortcut}</span>
        <DesignSwitch
          aria-label={general.screenshot}
          checked={hotkey}
          onChange={(e) => setHotkey(e.currentTarget.checked)}
        />
      </Row>
      {hotkey && (
        <Row label={general.screenshotKey}>
          <NomiSegmented
            ariaLabel={general.screenshotKey}
            density="compact"
            fit="content"
            value={shortcut}
            onChange={setShortcut}
            options={['⌥⇧Q', '⌥⇧S', '⌥⇧A', '⌘⌥Q'].map((value) => ({ value, label: value }))}
          />
        </Row>
      )}
      {hotkey && scenario === 'error' && (
        <Row
          label={t('屏幕录制权限', 'Screen recording permission')}
          hint={
            permission
              ? t('系统设置 › 隐私与安全性 › 屏幕录制', 'System Settings › Privacy & Security › Screen Recording')
              : general.screenshotNeedsPermission
          }
        >
          <Action onClick={() => setPermission(true)}>{general.screenshotOpenSettings}</Action>
        </Row>
      )}
      <Row label={sound.title} hint={sound.description}>
        <DesignSwitch
          aria-label={sound.enabled}
          checked={enabled}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
        />
      </Row>
      <Row label={custom ? 'Studio chime.wav' : sound.brand}>
        <Action onClick={() => setPlaying(!playing)}>{playing ? sound.stop : sound.preview}</Action>
        <Action onClick={() => setCustom(true)}>{sound.replace}</Action>
        {custom && <Action onClick={() => setCustom(false)}>{sound.reset}</Action>}
      </Row>
      <fieldset
        disabled={!enabled}
        className="m-0 flex min-w-0 flex-wrap gap-x-4 gap-y-2 border-0 px-4 py-3 disabled:opacity-50"
      >
        <legend className="sr-only">{sound.events}</legend>
        {(['decision', 'completed', 'slow'] as const).map((event) => (
          <DesignCheckbox
            key={event}
            size="xs"
            label={sound[event]}
            checked={events[event]}
            disabled={!enabled}
            onChange={(e) => setEvents({ ...events, [event]: e.currentTarget.checked })}
          />
        ))}
      </fieldset>
    </Group>
  )
}

export function General() {
  const { en, t, setTheme, setEn } = useOptions()
  const general = (en ? enSettings : zhSettings).general
  const { preference } = useNomiColorScheme()
  return (
    <>
      <Group title={general.groupAppearance}>
        <Row label={t('外观', 'Appearance')} hint={general.appearanceHint}>
          <NomiSegmented
            ariaLabel={t('外观', 'Appearance')}
            density="compact"
            itemClassName="!px-1 whitespace-nowrap"
            fit="content"
            value={preference}
            options={[
              { value: 'light', label: t('浅色', 'Light') },
              { value: 'dark', label: t('深色', 'Dark') },
              { value: 'system', label: general.appearanceSystem },
            ]}
            onChange={(v) => {
              setTheme(v === 'light' || v === 'dark' ? v : 'system')
            }}
          />
        </Row>
        <Row label={t('界面语言', 'Language')} hint={general.languageHint}>
          <NomiSegmented
            ariaLabel={t('界面语言', 'Language')}
            density="compact"
            fit="content"
            value={en ? 'en' : 'zh'}
            onChange={(v) => setEn(v === 'en')}
            options={[
              { value: 'zh', label: '中文' },
              { value: 'en', label: 'English' },
            ]}
          />
        </Row>
      </Group>
      <Interaction />
      <Privacy />
    </>
  )
}
