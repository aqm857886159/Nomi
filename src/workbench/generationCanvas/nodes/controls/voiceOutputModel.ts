import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'
import { controlInitialValue, isParameterControl, type DynamicModelControl, type DynamicParameterControl } from './parameterControlModel'

const SUBTITLE_ROWS = [
  ['include_srt', 'include_jsonl'],
  ['include_source_srt', 'include_source_jsonl'],
] as const

export type ParameterEdits = readonly { control: ModelParameterControl; value: string }[]
type SubtitleFormat = 'SRT' | 'JSONL'

/** 原声和译文分开，按实际档案中的布尔参数组装一行。 */
export function subtitleChoices(control: DynamicModelControl, controls: readonly DynamicModelControl[]) {
  if (!isParameterControl(control) || control.type !== 'boolean') return
  const row = SUBTITLE_ROWS.find(keys => keys.some(key => key === control.key))
  if (!row) return
  const formats = controls.filter((candidate): candidate is DynamicParameterControl =>
    isParameterControl(candidate) && candidate.type === 'boolean' && row.some(key => key === candidate.key))
  return [...formats].sort((a, b) => Number(a.key.endsWith('_jsonl')) - Number(b.key.endsWith('_jsonl')))
}

export function subtitleGroupLabelKey(formats: readonly DynamicParameterControl[], hasSource: boolean, short = false) {
  if (!hasSource) return 'generationCommon.parameters.subtitles'
  if (formats[0]?.key.startsWith('include_source_')) {
    return short ? 'generationCommon.parameters.subtitlesSourceShort' : 'generationCommon.parameters.subtitlesSource'
  }
  return short ? 'generationCommon.parameters.subtitlesTranslatedShort' : 'generationCommon.parameters.subtitlesTranslated'
}

export function isVoiceVideoOutput(control: DynamicModelControl): control is DynamicParameterControl {
  return isParameterControl(control) && control.type === 'boolean' && control.key === 'include_video'
}

/** 未接原片的旧稿可能仍在要求输出视频。开关和发送保护必须读同一份状态。 */
export function videoOutputState(control: DynamicParameterControl, meta: Record<string, unknown>) {
  const needsVideo = !voiceOutputAllows(control, true)
  const on = controlInitialValue(control, meta) === 'true'
  return { needsVideo, on, blocked: needsVideo && on }
}

export function voiceOutputAllows(control: DynamicParameterControl, enabled: boolean): boolean {
  return control.options.some(option => option.value === enabled)
}

/** 选项按真实参考槽收窄后，勾选和摘要都不把旧稿中已经不可用的 true 算作产物。 */
export function voiceOutputEnabled(control: DynamicParameterControl, meta: Record<string, unknown>): boolean {
  return voiceOutputAllows(control, true) && controlInitialValue(control, meta) === 'true'
}

export const subtitleFormatOf = (control: DynamicParameterControl): SubtitleFormat => control.key.endsWith('_srt') ? 'SRT' : 'JSONL'

export function selectedSubtitleFormats(formats: readonly DynamicParameterControl[], meta: Record<string, unknown>): SubtitleFormat[] {
  return formats.filter(control => voiceOutputEnabled(control, meta)).map(subtitleFormatOf)
}
