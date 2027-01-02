import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { DesignCheckbox, DesignSwitch } from '../../../../design'
import type { DynamicParameterControl } from './parameterControlModel'
import type { ParameterControlWiring } from './ParameterControlBody'
import {
  subtitleFormatOf,
  subtitleGroupLabelKey,
  voiceOutputAllows,
  voiceOutputEnabled,
  videoOutputState,
  type ParameterEdits,
} from './voiceOutputModel'

export function VideoOutputSwitch({ control, meta, onParameterControlChange }: {
  control: DynamicParameterControl
} & Pick<ParameterControlWiring, 'meta' | 'onParameterControlChange'>): JSX.Element {
  const { t } = useTranslation()
  const label = t('generationCommon.parameters.videoCopy')
  const { needsVideo, on } = videoOutputState(control, meta)
  const hint = needsVideo ? t(on ? 'generationCommon.parameters.videoNeedsSourceOrDisable' : 'generationCommon.parameters.videoNeeded') : undefined
  return (
    <div className="grid h-8 min-w-0 grid-cols-[auto_1fr_auto] items-center gap-2" data-voice-video-output={control.key}>
      <span className="text-caption text-nomi-ink-80">{label}</span>
      {hint && <span className="text-micro text-nomi-ink-60">{hint}</span>}
      <DesignSwitch
        className="col-start-3"
        size="sm"
        aria-label={label}
        aria-description={hint}
        disabled={needsVideo && !on}
        checked={on}
        onChange={(event) => {
          if (!event.currentTarget.checked || !needsVideo) onParameterControlChange(control, String(event.currentTarget.checked))
        }}
      />
    </div>
  )
}

export function SubtitleChoices({ formats, hasSource, meta, onParameterControlsChange }: {
  formats: readonly DynamicParameterControl[]
  hasSource: boolean
  meta: Record<string, unknown>
  onParameterControlsChange: (edits: ParameterEdits) => void
}): JSX.Element {
  const { t } = useTranslation()
  const heading = t(subtitleGroupLabelKey(formats, hasSource))
  const shortHeading = t(subtitleGroupLabelKey(formats, hasSource, true))
  return (
    <div className="grid h-8 min-w-0 grid-cols-[1fr_auto] items-center gap-2" role="group" aria-label={heading} data-subtitle-options={formats[0]?.key}>
      <span className="whitespace-nowrap text-caption text-nomi-ink-80" title={heading}>{shortHeading}</span>
      <div className="flex items-center gap-4">
        {formats.map(control => {
          const format = subtitleFormatOf(control)
          const checked = voiceOutputEnabled(control, meta)
          const hint = t(format === 'SRT' ? 'generationCommon.parameters.editSubtitles' : 'generationCommon.parameters.timedText')
          return (
            <DesignCheckbox
              key={control.key}
              size="xs"
              classNames={{ label: 'whitespace-nowrap text-caption pl-1.5' }}
              label={format}
              checked={checked}
              disabled={!voiceOutputAllows(control, !checked)}
              wrapperProps={{ title: hint }}
              aria-description={hint}
              onChange={event => {
                const enabled = event.currentTarget.checked
                if (voiceOutputAllows(control, enabled)) {
                  onParameterControlsChange([{ control, value: String(enabled) }])
                }
              }}
            />
          )
        })}
      </div>
    </div>
  )
}
