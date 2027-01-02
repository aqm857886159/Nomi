import React, { useEffect, useRef, useState } from 'react'
import { WorkbenchButton } from '../../../../design'
import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'
import { useTranslation } from 'react-i18next'
import { hasNumericBounds, numericRangeOf } from '../../../../../electron/shared/videoCapabilities/paramConstraints'
import { admitNumber } from '../../../../../electron/shared/videoCapabilities/paramValue'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { dropdownFallbackChange, isParameterControl, missingOriginalAudio, type DynamicModelControl } from './parameterControlModel'
import { isVoiceVideoOutput, videoOutputState } from './voiceOutputModel'

type Values = Record<string, unknown>

function adjustment(controls: readonly DynamicModelControl[], before: Values, after?: Values) {
  for (const control of controls) {
    if (!isParameterControl(control) || !hasNumericBounds(control)) continue
    const from = admitNumber(before[control.key])
    if (from === undefined || (after && from === admitNumber(after[control.key]))) continue
    const to = admitNumber(dropdownFallbackChange(control, before)?.to)
    if (to !== undefined && (!after || to === admitNumber(after[control.key]))) return { control, from, to }
  }
}

/** 留在组件里的一句回执。打开旧项目只有建议，不能借挂载或重绘改写节点。 */
export function useParameterAdjustment(
  controls: readonly DynamicModelControl[], meta: Values,
  onAdopt: (control: ModelParameterControl, value: string) => void, cost?: string,
) {
  const { t } = useTranslation()
  const previous = useRef(meta)
  const [recent, setRecent] = useState<ReturnType<typeof adjustment>>()
  useEffect(() => {
    const before = previous.current
    previous.current = meta
    const changed = before !== meta && adjustment(controls, before, meta)
    if (changed) setRecent(changed)
    else if (recent) {
      const { key } = recent.control
      const stillApplies = adjustment(controls, { ...meta, [key]: recent.from })
      if (admitNumber(meta[key]) !== recent.to || stillApplies?.control.key !== key || stillApplies.to !== recent.to) setRecent(undefined)
    }
  }, [controls, meta, recent])
  // 旧卡打开时不会触发断线手势。没有参考视频时不能拿尚未选过的自动档生成。
  for (const control of controls) {
    const blocked = isVoiceVideoOutput(control) && videoOutputState(control, meta).blocked
    if (!blocked && !missingOriginalAudio(control, meta)) continue
    const text = t(blocked ? 'generationCommon.parameters.videoNeedsSourceOrDisable' : 'generationCommon.parameters.originalNeedsVideo')
    const notice = <span role="status" className="text-caption text-nomi-warning">{text}</span>
    return { control, text, notice, pending: true }
  }
  const pending = adjustment(controls, meta)
  const current = pending ?? recent
  if (!current) return null
  const { control, from, to } = current
  const seconds = control.key === 'duration'
  const value = seconds ? t('generationCommon.parameters.secondsValue', { value: to }) : String(to)
  const original = seconds && from === -1 ? t('generationCommon.composerBarV1.autoSeconds') : from
  const detail = { from: original, to, label: translateModelDisplayText(control.label), resolution: String(meta.resolution ?? '') }
  const limited = seconds && from > to && to === numericRangeOf(control)?.max && control.optionConstraints?.some(
    rule => 'key' in rule.when && rule.when.key === 'resolution' && rule.when.value === meta.resolution,
  )
  const text = limited
    ? t(pending ? 'generationCommon.parameters.durationLimit' : 'generationCommon.parameters.durationReduced', detail)
    : t(pending ? 'generationCommon.parameters.unavailableValue' : 'generationCommon.parameters.adjustedValue', detail)
  const notice: React.ReactNode = (
    <div role="status" data-parameter-adjustment={control.key} className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-caption leading-snug text-nomi-ink-80">
      <span>{text}</span>
      {cost ? <span className="tabular-nums">{cost}</span> : null}
      {pending ? (
        <WorkbenchButton size="xs" onClick={() => onAdopt(control, String(to))}>
          {t('generationCommon.parameters.useValue', { value })}
        </WorkbenchButton>
      ) : null}
    </div>
  )
  return { control, text, notice, pending: Boolean(pending) }
}
