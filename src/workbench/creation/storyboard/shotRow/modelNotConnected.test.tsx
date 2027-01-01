// @vitest-environment jsdom
// 用户故事：这一镜当时选的是 A 家，后来 A 家断开了。点生成之前就说是谁没接，旁边能直接换一家；不替他换，也开不出生成。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelOption } from '../../../../config/models'
import { seedModelCatalogForTests } from '../../../../config/modelCatalogCache'
import { TooltipProvider } from '../../../../design'
import i18n from '../../../../i18n'
import type { ModelCatalogModelDto } from '../../../api/modelCatalogApi'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import StoryboardShotRow from './StoryboardShotRow'
import ShotFrameEditorBar from './ShotFrameEditorBar'

vi.mock('./StoryboardShotFrame', () => ({ default: () => null }))
vi.mock('./StoryboardFrameActions', () => ({ default: () => null }))

const connected = { value: 'nano-banana-2', label: 'Nano Banana 2', vendor: 'kie', modelKey: 'nano-banana-2', kind: 'image', meta: { archetypeId: 'nano-banana-2' } } as ModelOption
const row = (vendorKey: string, modelKey: string, labelZh: string, reason?: string) => ({
  vendorKey, modelKey, labelZh, kind: 'image', enabled: Boolean(reason), ...(reason ? { availability: { usable: false, reason } } : {}), createdAt: '', updatedAt: '',
}) as unknown as ModelCatalogModelDto
const shot = (modelKey: string, modelVendor: string): PlanShot => ({ index: 1, shotId: 's1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: '雨夜巷口', modelKey, modelVendor })

const onGenerate = vi.fn()
const onUpdate = vi.fn()
const onPatch = vi.fn()
let root: ReturnType<typeof createRoot>
const render = (node: React.ReactNode) => act(async () => { root.render(<MantineProvider env="test"><TooltipProvider>{node}</TooltipProvider></MantineProvider>) })
const mountRow = async (value: PlanShot, options: ModelOption[] = [connected]) => {
  await render(<StoryboardShotRow
    shot={value} aspect="16:9" anchors={[]} frameBox={{ width: 240, height: 135 }} modelOptions={options}
    promptSource={{ id: 's1', getSnapshot: () => value.prompt, subscribe: () => () => {} }}
    onUpdate={onUpdate} onChangeAspect={() => {}} onRemove={() => {}} onGenerate={onGenerate}
  />)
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
  seedModelCatalogForTests(
    { ok: true, counts: { vendors: 1, enabledVendors: 0, models: 2, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 }, byKind: [], issues: [] },
    [], [row('my-relay', 'studio-paint', 'Studio Paint'), row('apimart', 'paused-img', 'Paused Img', 'model_paused')],
  )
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
    expect(document.querySelector('[data-bar-segment="model-params"] button[aria-expanded="true"]')).toBeTruthy()
    expect(document.body.textContent).toContain('Nano Banana 2')
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('首帧那一格：同一句、同一颗「换一家」', async () => {
    await mountFrame('studio-paint', 'my-relay')
    expect(line()?.textContent).toContain(sentence('Studio Paint', 'my-relay'))
    expect(document.querySelector<HTMLButtonElement>('[data-shot-frame-generate="f1"]')?.disabled).toBe(true)
    await act(async () => { switchButton()!.click() })
    expect(document.querySelector('[data-shot-frame-model-slot] button[aria-expanded="true"]')).toBeTruthy()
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
