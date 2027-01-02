import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../../config/models'
import i18n from '../../../../i18n'
import { composerBarSummary } from '../composerBarSummary'
import { summaryFitCandidates } from '../composerHeadlineSummary'
import { resolveArchetypeForOption, resolveRenderedControls } from '../nodeModelArchetype'
import { ParameterControlBody, ParameterPanelGroup } from './ParameterControlBody'
import { ensureArchetypeNodeMeta } from './archetypeMeta'
import { isParameterControl, type DynamicModelControl } from './parameterControlModel'

/**
 * D-1220-duration-auto：文档列了「交给模型自选」（-1）的型号，时长控件里多一档「自动」；没列的型号不出。
 * 控件从真档案经画布同一个投影（resolveRenderedControls）拿，证明 autoValue 一路带到面板，不是手搭的假控件。
 */
const option = (modelKey: string): ModelOption => ({ value: modelKey, label: modelKey, vendor: 'apimart', modelKey })

function controlsOf(modelKey: string, archetypeId: string) {
  const meta = { modelKey, modelVendor: 'apimart', archetype: { id: archetypeId, modeId: 't2v' } }
  const controls = resolveRenderedControls(option(modelKey), meta, false, true, { plannedModeId: 't2v' })
  const duration = controls.find((control) => control.key === 'duration')
  if (!duration || !isParameterControl(duration)) throw new Error(`${modelKey} 没有时长控件`)
  return { controls, duration }
}

const render = (control: DynamicModelControl, meta: Record<string, unknown>): string => renderToStaticMarkup(
  <MantineProvider env="test">
    <ParameterControlBody control={control} meta={meta} onCatalogControlChange={() => undefined} onParameterControlChange={() => undefined} />
  </MantineProvider>,
)

describe('时长控件里的「自动」档', () => {
  const { controls, duration: seedance } = controlsOf('doubao-seedance-2.5', 'seedance-2.5-apimart')
  const { duration: kling } = controlsOf('kling-v4.5-preview', 'kling-v4.5-preview')

  it('Seedance 2.5（文档列了 -1）：有「自动」档；存 -1 时它是按下的、滑杆读数是「—」', () => {
    const html = render(seedance, { duration: -1 })
    expect(html).toContain('data-parameter-auto-tier="duration"')
    expect(html).toContain('data-auto-selected="true"')
    expect(html).toMatch(/aria-pressed="true"[^>]*>自动</)
    expect(html).toMatch(/<input(?=[^>]*placeholder="—")(?=[^>]*disabled)[^>]*>/)
    expect(html).toMatch(/data-disabled="true"/)
  })

  it('Seedance 2.5 定了 8 秒：「自动」没按下，读数是 8', () => {
    const html = render(seedance, { duration: 8 })
    expect(html).toContain('data-auto-selected="false"')
    expect(html).toMatch(/aria-pressed="false"[^>]*>自动</)
    expect(html).toMatch(/<input(?=[^>]*aria-label=)(?=[^>]*value="8")[^>]*>/)
  })

  it('可灵 4.5 Preview（文档没列 -1）：没有「自动」档', () => {
    const html = render(kling, { duration: 5 })
    expect(html).not.toContain('data-parameter-auto-tier')
    expect(html).not.toContain('>自动<')
  })

  it.each(['zh-CN', 'en'] as const)('%s 底栏区分自动比例和自动时长，挤到只剩时长时仍能认出', (locale) => {
    const ratio = i18n.t('generationCommon.parameters.auto', { lng: locale })
    const duration = i18n.t('generationCommon.composerBarV1.autoSeconds', { lng: locale })
    const summary = composerBarSummary({
      t: (key, values) => {
        expect(i18n.exists(key, { lng: locale, fallbackLng: false }), key).toBe(true)
        return i18n.t(key, { ...values, lng: locale, defaultValue: key })
      },
      workflowParamCount: undefined, mode: null, sendCost: null, spokenLine: '',
      isImageLike: false, isVideoLike: true, controls, meta: { size: 'adaptive', duration: -1 },
    })
    expect(summary.summaryOverride).toBe(`${ratio} · 720p · ${duration}`)
    expect(summaryFitCandidates(summary.summaryParts ?? [])).toEqual([
      `${ratio} · 720p · ${duration}`, `720p · ${duration}`, duration,
    ])
  })
})

it('旧卡缺少参考视频时说明如何保留原声，不把尚未采用的自动档画成已选', () => {
  const modelKey = 'kling-v4-flash'
  const meta = { modelKey, modelVendor: 'apimart', archetype: { id: modelKey, modeId: 'ref' }, audio_setting: 'origin' }
  const control = resolveRenderedControls(option(modelKey), meta, false, true, { plannedModeId: 'ref', counts: { video_ref: 0, image_ref: 1 } })
    .find(item => item.key === 'audio_setting')!
  const panel = (values: Record<string, unknown>) => renderToStaticMarkup(
    <MantineProvider env="test">
      <ParameterPanelGroup control={control} meta={values} onCatalogControlChange={() => undefined} onParameterControlChange={() => undefined} />
    </MantineProvider>,
  )
  const pending = panel(meta)
  expect(pending).toContain('data-parameter-notice="audio_setting"')
  expect(pending).not.toContain('aria-checked="true"')
  expect(pending).not.toContain('origin')
  const fixed = panel({ ...meta, audio_setting: 'auto' })
  expect(fixed).not.toContain('data-parameter-notice="audio_setting"')
  expect(fixed).toContain('aria-checked="true"')
})

it('renders the old Agnes resolution correction and effective selection in the shared parameter panel', () => {
  const modelKey = 'agnes-video-2.5'
  const option = { value: modelKey, label: modelKey, modelKey, vendor: 'agnes' } as ModelOption
  const archetype = resolveArchetypeForOption(option, { variantId: undefined, modelId: modelKey })!
  const meta = ensureArchetypeNodeMeta({ modelKey, modelVendor: 'agnes', size: '960P' }, archetype)!
  const control = resolveRenderedControls(option, meta, false, true, { plannedModeId: 'text' }).find((item) => item.key === 'size')!
  const renderGroup = (values: Record<string, unknown>) => renderToStaticMarkup(
    <MantineProvider env="test">
      <ParameterPanelGroup control={control} meta={values} onCatalogControlChange={() => undefined} onParameterControlChange={() => undefined} />
    </MantineProvider>,
  )
  const old = renderGroup(meta)
  expect(old).toContain('data-parameter-notice="size"')
  expect(old).toContain(i18n.t('generationCommon.parameters.dropdownFallback', { from: '960p', to: '720p' }))
  expect(old).toMatch(/aria-checked="true"[^>]*title="720p"/)
  expect(renderGroup({ ...meta, size: '1080P' })).not.toContain('data-parameter-notice="size"')
})

it('renders only the locked square ratio for Agnes 1K and all ratios for 1080P', () => {
  const modelKey = 'agnes-video-2.5'
  const option = { value: modelKey, label: modelKey, modelKey, vendor: 'agnes' } as ModelOption
  const meta = { modelKey, modelVendor: 'agnes', archetype: { id: modelKey, modeId: 'text' }, aspect_ratio: '9:16' }
  const ratioPanel = (size: string) => {
    const values = { ...meta, size }
    const control = resolveRenderedControls(option, values, false, true, { plannedModeId: 'text' }).find((item) => item.key === 'aspect_ratio')!
    return render(control, values)
  }
  const square = ratioPanel('1K')
  expect(square).toContain('title="1:1"')
  expect(square).not.toContain('title="9:16"')
  expect(ratioPanel('1080P')).toContain('title="9:16"')
})
