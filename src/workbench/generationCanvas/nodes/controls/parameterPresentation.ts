import { admitNumber, isWholeNumber } from '../../../../../electron/shared/videoCapabilities/paramValue'
import {
  advancedParameterClass, isParameterControl, optionValue, parameterControlRole,
  type DynamicModelControl, type DynamicParameterControl, type ParameterRole,
} from './parameterControlModel'
import { hasUsableSliderStep } from './numericDraft'

export type ParameterRange = {
  kind: 'range'
  min: number
  max: number
  step: number
  auto?: string
  initial: number
  choices?: { raw: string; amount: number; caption?: string }[]
}

type DiscreteNumbers = { kind: 'buttons'; values: string[] }
type Presentation = ParameterRange | DiscreteNumbers

function rangeOf(control: DynamicModelControl, min: number, max: number, step: number, auto?: string): ParameterRange {
  const preferred = admitNumber(control.defaultValue)
  const initial = preferred !== undefined && preferred >= min && preferred <= max ? preferred : min
  return { kind: 'range', min, max, step, auto, initial }
}

/**
 * 已列举的连续整数与按上下限声明的整数共用一个控件。只折叠数字本身；
 * 保留「05」「5s」等自定义编码、档名和各档价格。缺少任一中间档则不插值。
 * 模型原文仍交给原有的输入门判定类型。
 */
export function numberPresentation(control: DynamicModelControl): Presentation | undefined {
  const role = parameterControlRole(control)
  const parameter = isParameterControl(control) ? control : null
  if (parameter && (advancedParameterClass(parameter) === 'seed' || parameter.presets?.length)) return
  if (!control.options.length) return parameter ? declaredNumberPresentation(parameter, role) : undefined
  return listedNumberPresentation(control, parameter, role)
}

function shortIntegerRange(parameter: DynamicParameterControl, role: ParameterRole | null, min: number, max: number, step: number): boolean {
  return (role === 'quantity' || (role === 'duration' && parameter.step === 1))
    && step === 1 && parameter.autoValue === undefined && isWholeNumber(min) && isWholeNumber(max)
    && max - min < (role === 'quantity' ? 4 : 2)
}

/** 档案没写步长时：下限、上限、默认值都要落在格子上（格子从下限起算），取落得上的最大一档。都落不上 = 不做滑杆。 */
export function declaredStep({ min, max, step, defaultValue }: Pick<DynamicParameterControl, 'min' | 'max' | 'step' | 'defaultValue'>): number | undefined {
  if (step !== undefined || min === undefined || max === undefined) return step
  // 按 1 本来就切不出两档的窄区间是自由数字框，照旧；推更细的步长会把它变成两三格的滑杆。
  if (!hasUsableSliderStep(min, max, 1)) return 1
  const preferred = admitNumber(defaultValue)
  const marks = preferred !== undefined && preferred >= min && preferred <= max ? [max, preferred] : [max]
  return [1, 0.5, 0.1].find(candidate => marks.every(mark => fitsRange(mark, { min, max, step: candidate } as ParameterRange)))
}

function declaredNumberPresentation(parameter: DynamicParameterControl, role: ParameterRole | null): Presentation | undefined {
  if (parameter.type !== 'number') return
  const { min, max, autoValue } = parameter
  const step = declaredStep(parameter)
  if (min === undefined || max === undefined || !Number.isFinite(min) || !Number.isFinite(max) || max < min || step === undefined || !(step > 0)) return
  if (shortIntegerRange(parameter, role, min, max, step)) {
    return { kind: 'buttons', values: Array.from({ length: max - min + 1 }, (_, i) => String(min + i)) }
  }
  if (!hasUsableSliderStep(min, max, step)) return
  const auto = parameter.omitToFollowSource ? '' : autoValue === undefined ? undefined : String(autoValue)
  return rangeOf(parameter, min, max, step, auto)
}

type RangeChoice = NonNullable<ParameterRange['choices']>[number]

function choiceCaption(option: Exclude<DynamicModelControl['options'][number], string>, raw: string, amount: number, role: ParameterRole | null): string | undefined {
  const label = option.label.trim()
  const numberOnly = label === raw || label === String(amount) || (role === 'duration' && label.replace(/\s*(?:s|秒)$/i, '') === String(amount))
  const price = option.priceLabel?.trim()
  return numberOnly ? price : [label, price && !label.includes(price) ? price : ''].filter(Boolean).join(' ')
}

function listedRangeChoice(option: DynamicModelControl['options'][number], raw: string, role: ParameterRole | null, numericRole: boolean): RangeChoice | undefined {
  // 仅用作滑杆坐标，不改变控件声明的类型和内容。
  const withUnit = role === 'duration' ? /^(\d+(?:\.\d+)?)(?:\s*(?:s|秒))?$/i.exec(raw) : undefined
  const amount = withUnit ? Number(withUnit[1]) : admitNumber(raw)
  if (amount === undefined || !Number.isFinite(amount) || Math.abs(amount) > Number.MAX_SAFE_INTEGER) return
  if (typeof option === 'string') return { amount, raw }
  if (!numericRole && option.label !== raw) return
  return { amount, raw, caption: choiceCaption(option, raw, amount, role) }
}

function isAutomaticChoice(raw: string, role: ParameterRole | null, parameter: DynamicParameterControl | null): boolean {
  return (role === 'duration' && (raw === '-1' || raw.toLowerCase() === 'auto'))
    || (parameter?.autoValue !== undefined && raw === String(parameter.autoValue))
}

function listedNumberPresentation(control: DynamicModelControl, parameter: DynamicParameterControl | null, role: ParameterRole | null): ParameterRange | undefined {
  const numericRole = role === 'duration' || role === 'quantity'
  if (!numericRole && (role || control.options.length < 5)) return
  const choices: RangeChoice[] = []
  let auto: string | undefined
  for (const option of control.options) {
    const raw = optionValue(option)
    if (isAutomaticChoice(raw, role, parameter)) {
      if (auto !== undefined) return
      auto = raw
      continue
    }
    const choice = listedRangeChoice(option, raw, role, numericRole)
    if (!choice) return
    choices.push(choice)
  }
  return rangeFromChoices(control, role, choices, auto)
}

function rangeFromChoices(control: DynamicModelControl, role: ParameterRole | null, choices: RangeChoice[], auto: string | undefined): ParameterRange | undefined {
  choices.sort((a, b) => a.amount - b.amount)
  if (choices.length < (role === 'quantity' ? 5 : 3)) return
  const min = choices[0]!.amount
  const max = choices[choices.length - 1]!.amount
  const step = Number((choices[1]!.amount - min).toPrecision(12))
  if (step <= 0 || step > 1 || (role === 'quantity' && step !== 1)) return
  if (choices.some((choice, i) => Math.abs((choice.amount - min) / step - i) > 1e-8)) return
  const initial = choices.find(c => c.raw === String(control.defaultValue))?.amount ?? min
  return { kind: 'range', min, max, step, auto, initial, choices }
}

/** 含补零、带单位的枚举仍按原来的字面值取回，绝不把坐标直接送出。 */
export function rawRangeValue(range: ParameterRange, n: number): string | undefined {
  if (!fitsRange(n, range)) return
  return range.choices ? range.choices[Math.round((n - range.min) / range.step)]?.raw : String(n)
}

export function displayedAmount(range: ParameterRange, value: string): number | undefined {
  return range.choices ? range.choices.find(c => c.raw === value)?.amount : admitNumber(value)
}

/** 草稿只在完整、没越界且正好落在步长上时提交。 */
export function fitsRange(n: number, { min, max, step }: ParameterRange): boolean {
  const ticks = (n - min) / step
  return Number.isFinite(n) && n >= min && n <= max && Math.abs(ticks - Math.round(ticks)) < 1e-8
}

/** 范围外、步长中间的数落到最近能用的那个。 */
export function nearestInRange({ min, max, step }: ParameterRange, n: number): number {
  const ticks = Math.round((Math.min(max, Math.max(min, n)) - min) / step)
  const nearest = Number((min + ticks * step).toFixed(8))
  return nearest > max ? Number((nearest - step).toFixed(8)) : nearest
}

export function durationLimit(control: DynamicModelControl, meta: Record<string, unknown>) {
  if (!isParameterControl(control) || parameterControlRole(control) !== 'duration') return
  for (const rule of control.optionConstraints ?? []) {
    if ('values' in rule || !('key' in rule.when) || !Object.is(meta[rule.when.key], rule.when.value)) continue
    if (control.max === rule.max) return { resolution: String(rule.when.value), seconds: rule.max }
  }
}

export function panelOrder(control: DynamicModelControl): number {
  const role = parameterControlRole(control)
  if (role === 'aspect') return 0
  if (role === 'resolution') return 1
  if (role === 'duration') return 2
  return isParameterControl(control) && control.type === 'boolean' ? 4 : 3
}
