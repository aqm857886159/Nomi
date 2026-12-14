// @vitest-environment jsdom
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelOption } from '../../../config/models'
import i18n from '../../../i18n'
import type { PlanShot } from '../agent/storyboardPlan'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { nodeShotField } from '../model/storyboardOverrides'
import { StoryboardOverrideBadge } from './StoryboardOverrideBadge'

const model = { value: 'magi-2', label: 'MAGI-2', vendor: 'apimart' }
const shot: PlanShot = {
  index: 1, durationSec: 5, anchorIds: [], prompt: 'Daylight', shotKind: 'video',
  modelKey: model.value, modelVendor: model.vendor, modeId: 't2v',
}
const identity = ['modelKey', 'modelVendor', 'modeId']
function render(fields: string[], meta: Record<string, unknown>, options: ModelOption[] = [model], plan = shot) {
  const node: GenerationCanvasNode = {
    id: 'n', kind: 'video', title: 'Shot', position: { x: 0, y: 0 }, prompt: 'Night <sky> & t2v',
    meta: { shotId: 's', storyboardDesignId: 'd', overriddenFields: fields, ...meta },
  }
  const onResolve = vi.fn()
  const container = document.createElement('div')
  const root = createRoot(container)
  flushSync(() => root.render(<StoryboardOverrideBadge node={node} shot={plan} modelOptions={options} onResolve={onResolve} />))
  const rows = Array.from(container.querySelectorAll('[data-storyboard-override-field]'))
  const values = rows.map(row => row.querySelector('span')!)
  const titles = values.map(span => span.title)
  const texts = values.map(span => span.textContent)
  rows[0]?.querySelectorAll('button').forEach(button => button.click())
  root.unmount()
  return { titles, texts, onResolve, node }
}

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

describe.each([
  { locale: 'zh-CN', mode: i18n.t('onboardingProviders.adapterVerification.mode.text_to_video', { lng: 'zh-CN' }), on: '开启', off: '关闭', auto: '自动', unavailable: '不可用' },
  { locale: 'en', mode: 'Text-to-video', on: 'On', off: 'Off', auto: 'Auto', unavailable: 'Unavailable' },
])('storyboard override labels ($locale)', ({ locale, mode, on, off, auto, unavailable }) => {
  it('shows the effective canvas identity and control labels in both text and title, preserving raw values', async () => {
    await i18n.changeLanguage(locale)
    const { titles, texts, node } = render([...identity, 'params.enhance_prompt', 'params.generate_audio', 'params.seed', 'params.aspect_ratio', 'prompt'], {
      modelKey: model.value, modelVendor: model.vendor, archetype: { modeId: 't2v' },
      enhance_prompt: 'true', generate_audio: false, seed: 0, aspect_ratio: '16:9',
    }, [model], { ...shot, modelKey: 'old', modelVendor: 'old', modeId: 'old' })
    expect(titles).toEqual(['MAGI-2', 'APIMart', mode, on, off, '0', '16:9', 'Night <sky> & t2v'])
    expect(texts).toEqual(titles.map(value => i18n.t('storyboardEditor.overrides.effective', { value })))
    expect(identity.map(field => nodeShotField(node, field))).toEqual(['magi-2', 'apimart', 't2v'])
  })

  it('selects the exact provider and shot kind before translating the model and vendor', async () => {
    await i18n.changeLanguage(locale)
    const selected = { value: 'shared-key', vendor: 'modelscope', label: '可灵 3.0' }
    const { titles } = render(['modelKey', 'modelVendor'], { modelKey: selected.value, modelVendor: selected.vendor }, [
      { ...selected, kind: 'image', label: 'Other image' },
      { ...selected, kind: 'video', vendor: 'kie', label: 'Other provider' },
      { ...selected, kind: 'video' },
    ])
    expect(titles).toEqual(locale === 'en' ? ['Kling 3.0', 'ModelScope'] : ['可灵 3.0', '魔搭'])
  })

  it('uses the plan for unmarked identity fields and localizes adaptive and auto', async () => {
    await i18n.changeLanguage(locale)
    const seedance = { ...model, value: 'doubao-seedance-2.5', label: 'Seedance 2.5' }
    expect(render(['params.size'], {
      modelKey: 'stale', modelVendor: 'stale', archetype: { modeId: 'edit' }, size: 'adaptive',
    }, [seedance], { ...shot, modelKey: seedance.value }).titles).toEqual([auto])
    expect(render(['params.enhance_prompt'], { enhance_prompt: 'auto' }).titles).toEqual([auto])
  })

  it.each(['removed-provider', undefined])('does not substitute a provider for %s and keeps both actions', async modelVendor => {
    await i18n.changeLanguage(locale)
    const { titles, texts, onResolve } = render(['modelVendor', 'modelKey', 'modeId', 'params.seed', 'prompt'], {
      modelKey: model.value, modelVendor, archetype: { modeId: 't2v' }, seed: 42,
    })
    expect(titles).toEqual([unavailable, unavailable, unavailable, unavailable, 'Night <sky> & t2v'])
    expect(texts[0]).toBe(unavailable)
    expect(onResolve.mock.calls).toEqual([['modelVendor', 'adopt'], ['modelVendor', 'discard']])
  })

  it('rejects stale modes, missing controls, unknown choices and raw identity fallbacks', async () => {
    await i18n.changeLanguage(locale)
    expect(render(['modeId', 'params.seed'], { archetype: { modeId: 'retired' }, seed: 1 }).titles).toEqual([unavailable, unavailable])
    expect(render(['params.lost', 'params.enhance_prompt', 'params.aspect_ratio'], {
      lost: 'internal_value', enhance_prompt: 'retired_option',
    }).titles).toEqual([unavailable, unavailable, unavailable])
    const raw = { value: 'internal_model', label: 'internal_model', vendor: 'internal_vendor' }
    expect(render(identity, { modelKey: raw.value, modelVendor: raw.vendor }, [raw]).titles).toEqual(identity.map(() => unavailable))
    expect(render(['modelKey'], { modelKey: 'removed' }).titles).toEqual([unavailable])
  })
})
