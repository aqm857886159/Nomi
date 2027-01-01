import type { TFunction } from 'i18next'
import { BUILTIN_VOICE_SUCCESSORS, isSeedAudioVoice } from '../../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { controlInitialValue, isParameterControl, type DynamicModelControl, type DynamicParameterControl } from './parameterControlModel'

/** 音色独占模型旁的入口。参考音频槽、音效和语音增强仍按原分组。 */
export function isVoiceChoice(control: DynamicModelControl): control is DynamicParameterControl {
  return isParameterControl(control) && (control.type === 'text' || control.type === 'select')
    && ['preset_voice', 'voice', 'voice_id', 'voice_preset_id'].includes(control.key)
}

/** 只对上官方音色表的才写特点。其余保留原来的姓名与描述，不从名字猜语言、年龄或性别。 */
export function voiceMenu(control: DynamicParameterControl, meta: Record<string, unknown>, t: TFunction) {
  const voices = BUILTIN_VOICE_SUCCESSORS
  const description = new Map([
    [voices.alloy!.presetVoice, t('generationCommon.parameters.multilingualFemale')],
    [voices.echo!.presetVoice, t('generationCommon.parameters.chineseMale')],
    [voices.fable!.presetVoice, t('generationCommon.parameters.englishReader')],
    [voices.onyx!.presetVoice, t('generationCommon.parameters.chineseNarrator')],
    [voices.nova!.presetVoice, t('generationCommon.parameters.chineseFemale')],
    [voices.shimmer!.presetVoice, t('generationCommon.parameters.chineseFemale')],
  ])
  const value = controlInitialValue(control, meta)
  const canType = control.type === 'text'
  const options = (control.presets?.length ? control.presets : control.options).map(option => {
    const raw = String(option.value)
    const text = translateModelDisplayText(option.label)
    const [name, ...more] = text.split(/\s*·\s*/)
    return { raw, label: name || text, description: description.get(raw) || more.join(' · ') }
  })
  const defaultId = String(control.defaultValue ?? '')
  if (canType && defaultId && !options.some(entry => entry.raw === defaultId)) {
    options.unshift({
      raw: defaultId,
      label: t('generationCommon.parameters.defaultVoice'),
      description: '',
    })
  }
  const selected = options.find(option => option.raw === value)
  const custom = canType && !selected && value !== ''
  const label = selected?.label || (custom ? t('generationCommon.parameters.customVoice') : t('generationCommon.parameters.pickVoice'))
  const canClear = canType && !!value && !defaultId
  return { options, label, value, canType, canClear, custom, selected }
}

/** Custom entries are an ID, not free text. Seed Audio's own wire contract takes a speaker or registered file reference. */
export function isValidCustomVoice(control: DynamicParameterControl, draft: string): boolean {
  const value = draft.trim()
  if (!value || /\s/.test(value)) return false
  return control.key !== 'preset_voice' || (isSeedAudioVoice(value) && value !== 'speaker://' && value !== 'file://voice-')
}
