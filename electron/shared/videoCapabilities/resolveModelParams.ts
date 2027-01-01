import { aspectRatioControlsOf, placeAspectRatio } from '../aspectRatioValue'
import { clampToRange, isParamValueAllowed, nearestParameterValue, type ParamRange } from './paramConstraints'
import { admitParamValue, isFiniteNumber } from './paramValue'
import type { ModelParameterControl } from './types'

type ParamValue = string | number | boolean

/** Legacy catalog controls supply their existing storage codec's output. */
type StoredParamControl = { key: string; storedDefaults: Record<string, unknown> }

export type ModelParamChange = {
  key: string
  from: unknown
  to: unknown
  reason: 'reset' | 'param.unknown' | 'param.value' | 'param.clamped' | 'duration.clamped'
  details: Record<string, string | number>
}

type ParameterValues = Record<string, unknown>
type Controls = readonly (ModelParameterControl | StoredParamControl)[]
type Result = { params: ParameterValues; changes: ModelParamChange[] }

function changeLog() {
  const changes: ModelParamChange[] = []
  const change = (key: string, from: unknown, to: unknown, reason: ModelParamChange['reason'], details: ModelParamChange['details'] = {}) => {
    changes.push({ key, from, to, reason, details })
  }
  return { changes, change }
}

/** 切换模型：先让出旧参数，再从新声明铺默认值。其他节点内容不动。 */
export function parametersAfterModelSwitch(
  controls: Controls, previousParams: ParameterValues = {}, previousKeys: readonly string[] = [],
): Result {
  const { changes, change } = changeLog()
  const remove = new Set(previousKeys)
  const params = Object.fromEntries(Object.entries(previousParams).filter(([key]) => !remove.has(key)))
  for (const control of controls) {
    Object.assign(params, 'type' in control
      ? control.defaultValue === undefined ? {} : { [control.key]: control.defaultValue }
      : control.storedDefaults)
  }
  for (const key of new Set([...Object.keys(previousParams), ...Object.keys(params)])) {
    if (!Object.is(previousParams[key], params[key])) change(key, previousParams[key], params[key], 'reset')
  }
  return { params, changes }
}

/** 编辑现有选项：只纠正已经写下、如今不再可用的值。 */
export function parametersAfterEdit(controls: Controls, previousParams: ParameterValues): Result {
  const { changes, change } = changeLog()
  let params = previousParams
  for (const control of controls) {
    if (!canReconcile(control) || params[control.key] == null) continue
    const stored = params[control.key]
    // 值先过门：存的是 "8"、档位是 8 → 同一档，按内部类型 8 发（不是「不在选项里」被换成默认）。
    const value = admitParamValue(control, stored)
    if (isScalar(value) && isParamValueAllowed(control, value)) {
      if (!Object.is(value, stored)) params = { ...params, [control.key]: value }
      continue
    }
    params = { ...params }
    const next = nearestParameterValue(control, value) ?? control.defaultValue
    if (next !== undefined) params[control.key] = next
    else delete params[control.key]
    change(control.key, stored, next, 'param.value')
  }
  return { params, changes }
}

/** 方案落到节点：先铺默认，再接纳方案中确实能用的值。 */
export function parametersForPlannedNode(
  controls: readonly ModelParameterControl[], previousParams: ParameterValues, aspect?: string,
): Result {
  const { changes, change } = changeLog()
  const params: ParameterValues = {}
  for (const control of controls) {
    if (control.defaultValue !== undefined) params[control.key] = control.defaultValue
  }
  const raw = placeAspectRatio(
    aspect === undefined ? previousParams : { ...previousParams, aspectRatio: aspect },
    aspectRatioControlsOf(controls),
  ).parameters
  for (const control of controls) {
    const value = admitParamValue(control, raw[control.key])
    if (value === undefined) continue
    if (isScalar(value) && isParamValueAllowed(control, value)) params[control.key] = value
    else {
      const nearest = nearestParameterValue(control, value)
      if (nearest !== undefined) params[control.key] = nearest
      change(control.key, raw[control.key], params[control.key], 'param.value')
    }
  }
  return { params, changes }
}

/** 复核分镜和提交前的方案，保留问题的先后顺序。时长来自镜头自身。 */
export function reviewShotParameters(
  controls: readonly ModelParameterControl[], previousParams: ParameterValues,
  durationRange?: ParamRange | null, duration?: number,
): Result {
  const { changes, change } = changeLog()
  const params: ParameterValues = {}
  for (const [key, stored] of Object.entries(previousParams)) {
    const control = controls.find(item => item.key === key)
    if (!control) { change(key, stored, undefined, 'param.unknown', { key }); continue }
    const value = admitParamValue(control, stored)
    if (!isScalar(value) || key === 'duration') continue
    if (isParamValueAllowed(control, value)) { params[key] = value; continue }
    const nearest = nearestParameterValue(control, value)
    if (!control.options.length && control.type === 'number' && isFiniteNumber(value) && nearest !== undefined) {
      const min = typeof control.min === 'number' ? control.min : Number.NEGATIVE_INFINITY
      const max = typeof control.max === 'number' ? control.max : Number.POSITIVE_INFINITY
      const clamped = nearest
      params[key] = clamped
      change(key, value, clamped, 'param.clamped', { key, value, min, max, clamped })
    } else {
      const next = nearest ?? control.defaultValue
      if (next !== undefined) params[key] = next
      change(key, value, params[key], 'param.value', {
        key, value: String(value), allowed: control.options.length ? control.options.map(option => String(option.value)).join(' / ') : control.type,
      })
    }
  }
  if (durationRange && duration !== undefined) {
    const { min, max } = durationRange
    const clamped = clampToRange(duration, durationRange)
    params.duration = clamped.value
    if (clamped.changed) change('duration', duration, clamped.value, 'duration.clamped', { wanted: duration, min, max, clamped: clamped.value })
  }
  return { params, changes }
}

export const DEFAULT_STORYBOARD_DURATION_RANGE = { min: 4, max: 15 } as const

export function plannedShotDuration(seconds: number, range: ParamRange = DEFAULT_STORYBOARD_DURATION_RANGE): number {
  return clampToRange(seconds, range).value
}

function canReconcile(control: ModelParameterControl | StoredParamControl): control is ModelParameterControl {
  if (!('type' in control) || control.retainUnavailableValue) return false
  return control.type === 'number' || (control.options.length > 0 && (control.type === 'select' || Boolean(control.optionConstraints?.length)))
}

function isScalar(value: unknown): value is ParamValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}
