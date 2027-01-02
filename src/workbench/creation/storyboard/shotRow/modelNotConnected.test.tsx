// @vitest-environment jsdom
// 用户故事：这一镜当时选的是 A 家，后来 A 家断开了。点生成之前就说是谁没接，旁边能直接换一家；不替他换，也开不出生成。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelOption } from '../../../../config/models'
import { applyPushedCatalogSnapshot, resetCatalogStoreForTests } from '../../../../config/modelCatalogCache'
import { TooltipProvider } from '../../../../design'
import i18n from '../../../../i18n'
import type { ModelCatalogModelDto } from '../../../api/modelCatalogApi'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { shotPriceKey, StoryboardRowCostsContext } from '../exec/storyboardRowPrices'
import { publishRecommendationRows, recommendationRowsForOptions } from '../../../../../tests/parity/generationRecommendations.testkit'
import StoryboardShotRow from './StoryboardShotRow'
import ShotFrameEditorBar from './ShotFrameEditorBar'

vi.mock('./StoryboardShotFrame', () => ({ default: () => null }))
vi.mock('./StoryboardFrameActions', () => ({ default: () => null }))

const connected = { value: 'nano-banana-2', label: 'Nano Banana 2', vendor: 'kie', modelKey: 'nano-banana-2', kind: 'image', meta: { archetypeId: 'nano-banana-2' } } as ModelOption
const row = (vendorKey: string, modelKey: string, labelZh: string, enabled: boolean, reason?: string) => ({
  vendorKey, modelKey, labelZh, kind: 'image', enabled, published: true, publishedModes: ['text_to_image', 'image_edit'],
  availability: reason ? { usable: false, reason } : { usable: enabled }, createdAt: '', updatedAt: '',
}) as unknown as ModelCatalogModelDto
const shot = (modelKey: string, modelVendor: string): PlanShot => ({ index: 1, shotId: 's1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: '雨夜巷口', modelKey, modelVendor })

const onGenerate = vi.fn()
const onUpdate = vi.fn()
const onPatch = vi.fn()
let root: ReturnType<typeof createRoot>
const render = (node: React.ReactNode) => act(async () => { root.render(<MantineProvider env="test"><TooltipProvider>{node}</TooltipProvider></MantineProvider>) })
const mountRow = async (value: PlanShot, options: ModelOption[] = [connected], price?: string) => {
  await render(<StoryboardRowCostsContext.Provider value={new Map(price ? [[shotPriceKey(value), { text: price, description: price }]] : [])}><StoryboardShotRow
    shot={value} aspect="16:9" anchors={[]} frameBox={{ width: 240, height: 135 }} modelOptions={options}
    promptSource={{ id: 's1', getSnapshot: () => value.prompt, subscribe: () => () => {} }}
    onUpdate={onUpdate} onChangeAspect={() => {}} onRemove={() => {}} onGenerate={onGenerate}
  /></StoryboardRowCostsContext.Provider>)
  await act(async () => { await vi.waitFor(() => expect(document.querySelector('.ProseMirror')).toBeTruthy()) })
}
const mountFrame = (modelKey: string, modelVendor: string) => render(<ShotFrameEditorBar
  frame={{ id: 'f1', source: { kind: 'generate', prompt: 'x', modelKey, modelVendor } }} frameIndex={0} frameCount={1} imageModelOptions={[connected]}
  onPatchGeneratedPlan={onPatch} onPickAsset={() => {}} onUsePreviousTail={() => {}} onSwitchToGenerate={() => {}}
  onMoveLeft={() => {}} onMoveRight={() => {}} onDeleteFrame={() => {}} onGenerateImage={onGenerate}
/>)
const line = () => document.querySelector<HTMLElement>('[data-storyboard-model-not-connected]')
const switchButton = () => document.querySelector<HTMLButtonElement>('[data-storyboard-switch-provider]')
const sentence = (model: string, vendor: string) => i18n.t('storyboardEditor.composerBar.notConnectedVendor', { model, vendor })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  Element.prototype.scrollIntoView ??= () => undefined
  resetCatalogStoreForTests()
  expect(applyPushedCatalogSnapshot({
    revision: 1,
    health: { ok: true, counts: { vendors: 3, enabledVendors: 2, models: 4, enabledModels: 2, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 }, byKind: [], issues: [] },
    vendors: [{ key: 'kie', name: 'KIE', enabled: true }, { key: 'apimart', name: 'APIMart', enabled: true }, { key: 'my-relay', name: 'my-relay', enabled: false }],
    mappings: [],
    models: [row('kie', 'nano-banana-2', 'Nano Banana 2', true), row('apimart', 'nano-banana-2', 'Nano Banana 2', true),
      row('my-relay', 'studio-paint', 'Studio Paint', false), row('my-relay', 'nano-banana-2', 'Nano Banana 2', false), row('apimart', 'paused-img', 'Paused Img', true, 'model_paused')],
  })).toBe('applied')
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('记着的那一家没接', () => {
  it('镜头行：说清是哪个型号、哪一家；按钮灰着并说同一句，快捷键也开不出来；「换一家」只打开模型框', async () => {
    await mountRow(shot('studio-paint', 'my-relay'))
    const text = sentence('Studio Paint', 'my-relay')
    expect(text).toContain('Studio Paint')
    expect(line()?.textContent).toContain(text)
    const send = document.querySelector<HTMLElement>('[data-storyboard-generate-state]')!
    await act(async () => { send.click() })
    await act(async () => { document.querySelector('[data-storyboard-row]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })) })
    expect(onGenerate).not.toHaveBeenCalled()
    await act(async () => { switchButton()!.click() })
    expect(document.querySelector('[data-bar-segment="model-params"] [aria-expanded="true"]')).toBeTruthy()
    expect(document.body.textContent).toContain('Nano Banana 2')
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('断开的那家的同一个型号别家也接着：「换一家」点开，紧挨着原来那行就是它，点一下换过去', async () => {
    const other = { value: 'other', label: 'Aurora', vendor: 'kie', modelKey: 'other', kind: 'image' } as ModelOption
    await mountRow(shot('nano-banana-2', 'my-relay'), [other, connected])
    expect(line()?.textContent).toContain(sentence('Nano Banana 2', 'my-relay'))
    await act(async () => { switchButton()!.click() })
    const rows = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(rows.slice(0, 2).map((option) => option.textContent)).toEqual([expect.stringContaining('Nano Banana 2'), expect.stringContaining('Nano Banana 2')])
    await act(async () => { rows[1].click() })
    expect(onUpdate.mock.calls[0]![0](shot('nano-banana-2', 'my-relay'))).toMatchObject({ modelKey: 'nano-banana-2', modelVendor: 'kie' })
  })

  it('首帧那一格：同一句、同一颗「换一家」', async () => {
    await mountFrame('studio-paint', 'my-relay')
    expect(line()?.textContent).toContain(sentence('Studio Paint', 'my-relay'))
    expect(document.querySelector<HTMLButtonElement>('[data-shot-frame-generate="f1"]')?.disabled).toBe(true)
    await act(async () => { switchButton()!.click() })
    expect(document.querySelector('[data-shot-frame-model-slot] [aria-expanded="true"]')).toBeTruthy()
    expect(onPatch).not.toHaveBeenCalled()
  })

  it('一家都没接：照样说没接，没有可换的就不给那颗按钮', async () => {
    await mountRow(shot('studio-paint', 'my-relay'), [])
    expect(line()).toBeTruthy()
    expect(switchButton()).toBeNull()
  })

  it('不多说：接着的、被停用的（会回来）、已下线的都不写「没接」', async () => {
    await mountRow(shot('nano-banana-2', 'kie'))
    expect(line()).toBeNull()
    await act(async () => { document.querySelector<HTMLElement>('[data-storyboard-generate-state]')!.click() })
    expect(onGenerate).toHaveBeenCalledTimes(1)
    await mountRow(shot('paused-img', 'apimart'))
    expect(line()).toBeNull()
    await mountRow(shot('gemini-2.5-flash-image-preview', 'apimart'))
    expect(line()).toBeNull()
  })
})

// 0.26.0 存的老项目里有只记着型号的镜头：点之前就得看见会用哪一家、多少钱，点了才算同意。
describe('没记着哪一家', () => {
  const apimart = { ...connected, vendor: 'apimart' }
  const button = () => document.querySelector<HTMLElement>('[data-storyboard-generate-state]')!
  const bare = { ...shot('nano-banana-2', ''), modelVendor: undefined }

  it('好几家都接着：会用的那家写在价前面；没价也写', async () => {
    for (const price of ['~4.8', i18n.t('generationCommon.composer.sendCost.unknownPill')]) {
      await mountRow(bare, [connected, apimart], price)
      expect(button().textContent).toContain(`Kie · ${price}`)
    }
    // 那一家没有公开价可印：价空着，哪一家照写。
    await mountRow(bare, [connected, apimart])
    expect(button().textContent).toContain('Kie')
  })

  it('没选型号、跟着默认走的镜头：底栏写此刻真会用的型号和那一家，不写「默认模型」——点了就是同意这一份', async () => {
    const options = [connected, apimart]
    await act(async () => { publishRecommendationRows(recommendationRowsForOptions(options), undefined, [], 2) })
    await mountRow({ ...bare, modelKey: undefined }, options, '~4.8')
    const pill = () => document.querySelector<HTMLElement>('[data-bar-segment="model-params"] [data-board="bar.model"]')!
    await act(async () => { await vi.waitFor(() => expect(pill().textContent).toContain('Nano Banana 2')) })
    expect(pill().textContent).not.toContain(i18n.t('storyboardEditor.defaultModel'))
    expect(button().textContent).toContain('Kie · ~4.8')
  })

  it.each([
    ['只有一家接着', bare, [connected]],
    ['这一镜记着哪一家', shot('nano-banana-2', 'apimart'), [connected, apimart]],
  ])('%s：只写价', async (_name, value, options) => {
    await mountRow(value, options as ModelOption[], '~4.8')
    expect(button().textContent).toContain('~4.8')
    expect(button().textContent).not.toMatch(/KIE|APIMart/i)
  })
})
