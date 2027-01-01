import React, { useCallback, useEffect, useRef, useState } from 'react'
import { WorkbenchButton } from '../../../../design'
import type { ModelParameterControl } from '../../../../config/modelCatalogMeta'
import { useTranslation } from 'react-i18next'
import { hasNumericBounds, numericRangeOf } from '../../../../../electron/shared/videoCapabilities/paramConstraints'
import { admitNumber } from '../../../../../electron/shared/videoCapabilities/paramValue'
import { archetypeChoiceInMeta } from '../../../../../electron/shared/modelArchetypes'
import { chosenBeforeModeSwitch } from '../../../../../electron/shared/videoCapabilities/resolveModelParams'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { controlDisplayValue } from '../composerHeadlineSummary'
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

/** 同一个模型、同一档，眼下是哪种方式。换模型和换档位不算换方式：那边整份重铺，不加说明。 */
function modeOf(meta: Values) {
  const { id, modeId, variantId } = archetypeChoiceInMeta(meta)
  return { model: [meta.modelVendor, meta.modelKey, id, variantId].join('|'), modeId }
}

type NotCarried = { was: ModelParameterControl; from: string; now?: ModelParameterControl; to?: string }

/** 刚换了方式：他调过、却没原样带过来的那几项。默认值换了不说。 */
function notCarried(
  before: { controls: readonly DynamicModelControl[]; meta: Values }, controls: readonly DynamicModelControl[], meta: Values,
  shown: (control: ModelParameterControl, values: Values) => string,
): NotCarried[] | undefined {
  const [was, now] = [modeOf(before.meta), modeOf(meta)]
  if (was.model !== now.model || was.modeId === now.modeId || !now.modeId) return undefined
  return chosenBeforeModeSwitch(before.controls.filter(isParameterControl), controls.filter(isParameterControl), before.meta).flatMap((pair) => {
    const from = shown(pair.was, before.meta)
    if (!pair.now) return [{ was: pair.was, from }]
    const to = shown(pair.now, meta)
    return from === to ? [] : [{ was: pair.was, from, now: pair.now, to }]
  })
}

/** 留在组件里的一句回执。打开旧项目只有建议，不能借挂载或重绘改写节点。 */
export function useParameterAdjustment(
  controls: readonly DynamicModelControl[], meta: Values,
  onAdopt: (control: ModelParameterControl, value: string) => void, cost?: string,
) {
  const { t } = useTranslation()
  const shown = useCallback((control: ModelParameterControl, values: Values) => {
    const value = controlDisplayValue({ ...control, binding: 'parameter' }, values, t('generationCommon.parameters.auto'))
    if (control.type === 'boolean') return t(value === 'true' ? 'onboardingProviders.workspace.capability.editor.booleanTrue' : 'onboardingProviders.workspace.capability.editor.booleanFalse')
    return control.key === 'duration' && admitNumber(value) !== undefined ? t('generationCommon.parameters.secondsValue', { value }) : translateModelDisplayText(value)
  }, [t])
  const previous = useRef({ controls, meta })
  const [recent, setRecent] = useState<ReturnType<typeof adjustment>>()
  const [left, setLeft] = useState<{ modeId: string | undefined; model: string; lines: NotCarried[] }>()
  useEffect(() => {
    const { controls: earlier, meta: before } = previous.current
    previous.current = { controls, meta }
    const lines = before !== meta ? notCarried({ controls: earlier, meta: before }, controls, meta, shown) : undefined
    if (lines) { setLeft({ ...modeOf(meta), lines }); setRecent(undefined); return }
    const changed = before !== meta && adjustment(controls, before, meta)
    if (changed) setRecent(changed)
    else if (recent) {
      const { key } = recent.control
      const stillApplies = adjustment(controls, { ...meta, [key]: recent.from })
      if (admitNumber(meta[key]) !== recent.to || stillApplies?.control.key !== key || stillApplies.to !== recent.to) setRecent(undefined)
    }
  }, [controls, meta, recent, shown])
  // 旧卡打开时不会触发断线手势。没有参考视频时不能拿尚未选过的自动档生成。
  for (const control of controls) {
    const blocked = isVoiceVideoOutput(control) && videoOutputState(control, meta).blocked
    if (!blocked && !missingOriginalAudio(control, meta)) continue
    const text = t(blocked ? 'generationCommon.parameters.videoNeedsSourceOrDisable' : 'generationCommon.parameters.originalNeedsVideo')
    const notice = <span role="status" className="text-caption text-nomi-warning">{text}</span>
    return { control, text, notice, pending: true }
  }
  const pending = adjustment(controls, meta)
  const { model, modeId } = modeOf(meta)
  // 他又改过的那一项、又换过的方式，那句话就不成立了。
  const lines = left?.model === model && left.modeId === modeId ? left.lines.filter(({ now, to }) => !now || shown(now, meta) === to) : []
  if (!pending && lines.length) {
    const texts = lines.map(({ was, from, to }) => t(to === undefined ? 'generationCommon.parameters.modeHasNoSetting' : 'generationCommon.parameters.adjustedValue',
      { label: translateModelDisplayText(was.label), from, to }))
    const notice = (
      <div role="status" data-parameter-left-behind="" className="flex min-w-0 flex-col gap-y-1 text-caption leading-snug text-nomi-ink-80">
        {texts.map((line) => <span key={line}>{line}</span>)}
      </div>
    )
    return { control: lines[0].now ?? lines[0].was, text: texts.join(' '), notice, pending: false }
  }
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
