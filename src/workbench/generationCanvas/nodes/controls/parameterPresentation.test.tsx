import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { describe, expect, it } from 'vitest'
import { taskTemplateParams } from '../../../../../electron/catalog/taskParams'
import type { ModelOption } from '../../../../config/models'
import { resolveRenderedControls } from '../nodeModelArchetype'
import { ParameterPanelGroup } from './ParameterControlBody'
import { defaultPatchForCatalogControl, isParameterControl, parameterControlChangePatch, type DynamicModelControl } from './parameterControlModel'
import { declaredStep, displayedAmount, fitsRange, numberPresentation, rawRangeValue } from './parameterPresentation'
import { hasQuantityPicker, parameterChipOptions } from '../primaryParameterChips'

const ticks = Array.from({ length: 27 }, (_, i) => i + 4)
const render = (control: DynamicModelControl, selected: unknown, meta: Record<string, unknown> = {}) => renderToStaticMarkup(
  <MantineProvider env="test">
    <ParameterPanelGroup control={control} meta={{ ...meta, [control.key]: selected }}
      onParameterControlChange={() => { throw Error('render wrote a parameter') }}
      onCatalogControlChange={() => { throw Error('render wrote a catalog value') }} />
  </MantineProvider>,
)

function project(meta: unknown, key: string) {
  const option = { value: 'example-video', label: 'Example', modelKey: 'example-video', vendor: 'local', meta } as ModelOption
  const control = resolveRenderedControls(option, {}, false, true).find(c => c.key === key)
  if (!control) throw Error(key)
  return control
}

describe('实际面板：不管从哪个目录来，不能摊开连续档或改写报文', () => {
  it.each(['duration', 'duration_sec', 'duration_seconds', 'seconds'])('%s 从旧平铺目录传入，选到的价格不能丢', key => {
    const options = ticks.map(value => ({ value, label: value + 's', priceLabel: value * 17 + ' credits' }))
    const control = project({ parameters: [{ key, type: 'select', label: 'Duration (seconds)', options }] }, key)
    const html = render(control, 12)
    expect(html.match(/role="slider"/g)).toHaveLength(1)
    expect(html).not.toContain('role="radio"')
    expect(html).toContain('204 credits')
    expect(html).not.toContain('221 credits')
  })

  it.each(['auto', 'AUTO', -1])('声明的自动档 %s 只按原始值回填', auto => {
    const control = project({ videoOptions: { durationOptions: [
      { value: auto, label: 'Auto' }, ...ticks.map(value => ({ value, label: value + 's' })),
    ] } }, 'durationSeconds')
    if (isParameterControl(control)) throw Error('expected catalog')
    expect(render(control, auto)).toContain('data-auto-selected="true"')
    const stored = defaultPatchForCatalogControl({ ...control, defaultValue: String(auto) })
    expect(stored.durationSeconds).toBe(auto)
    expect(taskTemplateParams({ extras: stored }).duration).toBe(auto)
    expect(defaultPatchForCatalogControl({ ...control, defaultValue: '9' }).durationSeconds).toBe(9)
  })

  it('原片跟随仍是一档，限制说明紧挨范围标题', () => {
    const control: DynamicModelControl = {
      key: 'duration', label: 'Duration', binding: 'parameter', type: 'number',
      min: 1, max: 5, step: 1, options: [], omitToFollowSource: true,
      optionConstraints: [{ when: { key: 'resolution', value: '2K' }, max: 5 }],
    }
    const html = render(control, '', { resolution: '2K' })
    expect(html).toContain('data-auto-selected="true"')
    expect(html).toMatch(/data-parameter-range-header[^>]*>[\s\S]*data-parameter-duration-cap[^>]*>[^<]*2K[^<]*<\/span>/)
    expect(html).toMatch(/<input(?=[^>]*placeholder="—")(?=[^>]*disabled)[^>]*>/)
    expect(render(control, 3, { resolution: '1080p' })).not.toContain('data-parameter-duration-cap')
  })

  it.each(['videoOptions', 'durs'])('%s 小数时长不能截断成 0 或丢掉单价', path => {
    const values = ticks.map(n => ({ value: n / 2, label: n / 2 + 's', priceLabel: n * 2 + ' credits' }))
    const control = project(path === 'videoOptions' ? { videoOptions: { durationOptions: values } }
      : { durs: values.map(row => ({ ...row, key: row.value })) }, 'durationSeconds')
    expect(render(control, 2.5)).toContain('10 credits')
    const range = numberPresentation(control)
    if (range?.kind !== 'range' || isParameterControl(control)) throw Error('not a catalog range')
    expect(range.step).toBe(0.5)
    expect(fitsRange(2.7, range)).toBe(false)
    expect(taskTemplateParams({ extras: defaultPatchForCatalogControl({ ...control, defaultValue: '2.5' }) }).duration).toBe(2.5)
  })

  it.each(['units', 'zeros', 'half', 'decimal'])('%s 每一档都能从数字框回到原报文', mode => {
    const options = ticks.map(n => ({
      value: mode === 'units' ? n + 's' : mode === 'zeros' ? String(n).padStart(2, '0') : n / (mode === 'half' ? 2 : 10),
      label: n + 's',
    }))
    const control = { key: 'duration', label: 'Duration', binding: 'parameter', type: 'select', options } as const
    const range = numberPresentation(control)
    if (range?.kind !== 'range') throw Error('missing range')
    for (const { value } of options) {
      const position = displayedAmount(range, String(value))!
      const raw = rawRangeValue(range, position)!
      expect(parameterControlChangePatch(control, raw).duration).toBe(value)
    }
    expect(rawRangeValue(range, range.max + range.step)).toBeUndefined()
  })

  it('不能把 6 到 8 之间补成 7，也不能给同一位置两个编号', () => {
    for (const values of [[2, 3, 4, 5, 6, 8, 10], [4, 5, 6, 6, 7], [2, 4, 6, 8]]) {
      const options = values.map(value => ({ label: String(value), value }))
      const control = { key: 'duration', label: 'Duration', binding: 'parameter', type: 'select', options } as const
      expect(numberPresentation(control)).toBeUndefined()
      expect(render(control, 4)).not.toContain('role="slider"')
    }
  })

  it.each([1, 2, 3, 4, 5, 15, 27])('剩 %d 张仍在底栏，至多四张用按钮', max => {
    const control: DynamicModelControl = { binding: 'parameter', key: 'n', type: 'number', label: '数量', options: [], min: 1, max, step: 1 }
    expect(hasQuantityPicker(control)).toBe(true)
    const html = render(control, 1)
    if (max <= 4) {
      expect(html.match(/role="radio"/g)).toHaveLength(max)
      expect(parameterChipOptions(control)).toHaveLength(max)
    } else expect(html).toContain('role="slider"')
  })
})

it('a narrow range without a declared step stays a free number box', () => {
  // 自接模型常见的形状：按 1 切不出两档，本来就是自由数字框；不能因为推步长变成两三格的滑杆。
  for (const [min, max, defaultValue] of [[0, 1, 0.5], [0.5, 2, 1]]) {
    expect(declaredStep({ min, max, defaultValue })).toBe(1)
  }
  expect(declaredStep({ min: 0.1, max: 10, defaultValue: 1 })).toBe(0.1)
})
