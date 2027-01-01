import { aspectRatioControlsOf, authoredRatioOf, placeAspectRatio, shapeControlKey } from '../aspectRatioValue'
import { ASPECT_EXPLICIT_META_KEY } from '../canvas/aspectExplicit'
import { ASPECT_RATIO_ALIAS_KEY } from '../canvas/videoAspectSeed'
import { clampToRange, isParamValueAllowed, nearestParameterValue, type ParamRange } from './paramConstraints'
import { admitParamValue, isFiniteNumber, SECONDS_KEYS } from './paramValue'
import type { ModelParameterControl } from './types'

type ParamValue = string | number | boolean

/** Legacy catalog controls supply their existing storage codec's output. */
type StoredParamControl = { key: string; storedDefaults: Record<string, unknown> }

/** Storage facts from the existing control codec, before any switch decision. */
export type StoredNodeParameter = { key: string; storedKeys: readonly string[]; aspect: boolean }

/** Resolution aliases also used by the catalog control deduplication codec. */
export const RESOLUTION_CONTROL_KEYS = ['resolution', 'videoResolution', 'video_resolution', 'output_resolution', 'outputResolution', 'resolution_type', 'mode', 'upscale_factor']
export const SIZE_CONTROL_KEYS = ['size', 'imageSize', 'videoSize', 'video_size', 'image_size']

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

function modelSwitchRemovalKeys(previous: readonly StoredNodeParameter[], meta: ParameterValues, planned?: ParameterValues) {
  const keepAspect = planned && meta[ASPECT_EXPLICIT_META_KEY] === true && planned[ASPECT_EXPLICIT_META_KEY] !== true
  const keys = new Set(previous.flatMap(control => keepAspect && control.aspect ? [] : [control.key, ...control.storedKeys]))
  if (planned && !keepAspect) keys.add(ASPECT_RATIO_ALIAS_KEY)
  if (!planned) keys.add(ASPECT_EXPLICIT_META_KEY)
  if (planned) for (const key of Object.keys(planned)) keys.delete(key)
  return keys
}

/** 切换模型：先让出旧参数，再从新声明铺默认值。方案应用保留明确画幅；手动换模型重铺全部默认。 */
export function parametersAfterModelSwitch(
  controls: Controls, previousParams: ParameterValues = {}, previous: readonly StoredNodeParameter[] = [], planned?: ParameterValues,
): Result {
  const { changes, change } = changeLog()
  const remove = modelSwitchRemovalKeys(previous, previousParams, planned)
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

type ModeSwitchIntent = { authoredParams?: boolean; explicitAspect?: boolean }
type ModeControls = readonly ModelParameterControl[]
type ModeFacts = { controls: ModeControls; shape?: string }
type RecordChange = ReturnType<typeof changeLog>['change']

function factsForMode(controls: ModeControls): ModeFacts {
  const shape = shapeControlKey(aspectRatioControlsOf(controls))
  return { controls, ...(shape ? { shape } : {}) }
}

function modeRole(control: ModelParameterControl, mode: ModeFacts) {
  if (mode.shape === control.key) return 'aspect'
  if (SECONDS_KEYS.some(key => key === control.key)) return 'duration'
  if (RESOLUTION_CONTROL_KEYS.includes(control.key) || SIZE_CONTROL_KEYS.includes(control.key)) return 'resolution'
  return undefined
}

function previousModeControl(previous: ModeFacts, next: ModeFacts, control: ModelParameterControl) {
  const role = modeRole(control, next)
  const sameKey = previous.controls.find(item => item.key === control.key)
  // A reused name can change semantics (size can describe resolution or shape).
  if (sameKey && modeRole(sameKey, previous) === role) return sameKey
  if (!role || next.controls.filter(item => modeRole(item, next) === role).length !== 1) return undefined
  const candidates = previous.controls.filter(item => modeRole(item, previous) === role)
  return candidates.length === 1 ? candidates[0] : undefined
}

function writeModeValue(params: ParameterValues, change: RecordChange, key: string, value: unknown) {
  if (Object.is(params[key], value)) return
  change(key, params[key], value, 'reset')
  if (value !== undefined) params[key] = value
  else delete params[key]
}

function switchedValue(control: ModelParameterControl, old: ModelParameterControl | undefined, stored: unknown, explicit: boolean, next: ModeFacts) {
  const wasDefault = !explicit && old?.defaultValue !== undefined && Object.is(admitParamValue(old, stored), old.defaultValue)
  if (wasDefault && control.defaultValue !== undefined) return control.defaultValue
  if (!old || old.key === control.key) return stored
  if (modeRole(control, next) === 'aspect') {
    return placeAspectRatio({ [ASPECT_RATIO_ALIAS_KEY]: stored }, aspectRatioControlsOf(next.controls)).parameters[control.key]
  }
  const value = admitParamValue(control, stored)
  return isScalar(value) && isParamValueAllowed(control, value) ? value : nearestParameterValue(control, value) ?? control.defaultValue
}

function switchModeControl(
  previous: ModeFacts, next: ModeFacts, control: ModelParameterControl, previousParams: ParameterValues,
  params: ParameterValues, intent: ModeSwitchIntent, change: RecordChange,
) {
  const key = control.key
  const role = modeRole(control, next)
  if (control.omitToFollowSource) {
    for (const oldKey of role === 'duration' ? SECONDS_KEYS : [key]) writeModeValue(params, change, oldKey, undefined)
    return
  }
  const old = previousModeControl(previous, next, control)
  const source = old && old.key in previousParams ? old : undefined
  const sourceKey = source?.key ?? key
  const reusedKey = !source && previous.controls.some(item => item.key === key && modeRole(item, previous) !== role)
  if (reusedKey) { writeModeValue(params, change, key, undefined); return }
  if (!(sourceKey in previousParams)) return
  const explicit = Boolean(intent.authoredParams || (intent.explicitAspect && role === 'aspect'))
  const stored = previousParams[sourceKey]
  const value = switchedValue(control, source, stored, explicit, next)
  if (sourceKey !== key && !next.controls.some(item => item.key === sourceKey)) {
    // The semantic canvas alias is also the explicit choice when the real key changes.
    const keepAspect = explicit && role === 'aspect' && sourceKey === ASPECT_RATIO_ALIAS_KEY
    if (!keepAspect) writeModeValue(params, change, sourceKey, undefined)
  }
  // Keep the user's original shape intent even if the new real key cannot represent it.
  if (explicit && role === 'aspect' && sourceKey !== key && !intent.authoredParams) {
    const said = previousParams[ASPECT_RATIO_ALIAS_KEY] ?? authoredRatioOf(stored, aspectRatioControlsOf(previous.controls), previousParams)
    if (typeof said === 'string' && (key !== ASPECT_RATIO_ALIAS_KEY || value === undefined)) {
      writeModeValue(params, change, ASPECT_RATIO_ALIAS_KEY, said)
      if (key === ASPECT_RATIO_ALIAS_KEY) return
    }
  }
  writeModeValue(params, change, key, value)
}

function reviewAuthoredModeParams(previous: ModeFacts, next: ModeFacts, previousParams: ParameterValues, result: Result): Result {
  // 分镜参数袋只存作者写过的字段。画幅语义槽是原话；即使目标没有这一档也不改写原话。
  const rawAspect = previousParams[ASPECT_RATIO_ALIAS_KEY]
  const legacyAspect = previous.shape && previous.shape !== next.shape
    ? authoredRatioOf(previousParams[previous.shape], aspectRatioControlsOf(previous.controls), previousParams) : undefined
  const aspect = typeof rawAspect === 'string' && rawAspect ? rawAspect : legacyAspect
  const { [ASPECT_RATIO_ALIAS_KEY]: _aspect, ...rest } = result.params
  const reviewed = reviewShotParameters(next.controls, rest)
  if (typeof aspect === 'string' && aspect) {
    if (next.shape) delete reviewed.params[next.shape]
    reviewed.params[ASPECT_RATIO_ALIAS_KEY] = aspect
  }
  return { params: reviewed.params, changes: [...result.changes, ...reviewed.changes] }
}

/** 人手换方式：旧方式铺的默认让给新方式；作者明确写过的合法选择继续用。 */
export function parametersAfterModeSwitch(
  previous: ModeControls, next: ModeControls, previousParams: ParameterValues, intent: ModeSwitchIntent = {},
): Result {
  const { changes, change } = changeLog()
  const params = { ...previousParams }
  if (!next.length) return { params, changes }
  const before = factsForMode(previous)
  const after = factsForMode(next)
  const authoredAspect = intent.authoredParams && typeof params[ASPECT_RATIO_ALIAS_KEY] === 'string' && params[ASPECT_RATIO_ALIAS_KEY]
  for (const control of next) {
    if (authoredAspect && control.key === after.shape) continue
    switchModeControl(before, after, control, previousParams, params, intent, change)
  }
  return intent.authoredParams ? reviewAuthoredModeParams(before, after, previousParams, { params, changes }) : { params, changes }
}

/**
 * 人手换方式时他自己调过的那几项，连同新方式里接着管它的那一项；没有 `now` = 新方式选不了它。
 * 停在默认的不算；画幅只有他亲手选过才算（不然是替他铺的）。
 */
export function chosenBeforeModeSwitch(
  previous: ModeControls, next: ModeControls, previousParams: ParameterValues,
): Array<{ was: ModelParameterControl; now?: ModelParameterControl }> {
  const before = factsForMode(previous)
  const after = factsForMode(next)
  return previous.flatMap(was => {
    const value = admitParamValue(was, previousParams[was.key])
    const placed = modeRole(was, before) === 'aspect' && previousParams[ASPECT_EXPLICIT_META_KEY] !== true
    if (value === undefined || value === '' || Object.is(value, was.defaultValue) || placed) return []
    const now = next.find(control => previousModeControl(before, after, control) === was)
    return [now ? { was, now } : { was }]
  })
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
