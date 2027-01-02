// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import { enAssetLibrary, zhAssetLibrary } from '../../../../i18n/locales/assetLibrary'
import { CHARACTER_IMAGES } from '../../../../../electron/shared/contracts/characterLibrary'
import type { ModelOption } from '../../../../config/models'
import { buildNomiLocalAssetUrl } from '../../../../media/nomiLocalAssetUrl'
import { addLibraryCharacter } from '../../../assets/characterLibraryAnchor'
import type { AssetRef } from '../../../assets/assetTypes'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { deriveAnchorCardRuntimes } from '../exec/storyboardRowStatus'
import { ShotRowWithMention } from './ShotRowWithMention'
import { TooltipProvider } from '../../../../design'
import ShotReferenceStrip from './ShotReferenceStrip'

const pool = vi.hoisted(() => ({ assets: [] as AssetRef[], loading: false }))
vi.mock('../../../assets/useAssetPool', () => ({ useAssetPool: () => pool }))
vi.mock('./ShotComposerBar', () => ({ default: () => null }))
vi.mock('./StoryboardShotFrame', () => ({ default: () => null }))

it('shows the four saved character references without a model and allows removing one', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const bindings = ['headshot', 'full-body', 'expressions', 'turnaround'].map(name => ({
    url: `https://example.test/${name}.webp`,
    name,
  }))
  const onRemove = vi.fn()
  try {
    await act(async () => {
      root.render(
        <MantineProvider env="test"><TooltipProvider>
          <ShotReferenceStrip mode={null} bindings={{ image_ref: bindings }} showAllBindings
            onEdit={() => null} onRemove={onRemove} canSwitchMode={false}
            notice={{ message: '', show: vi.fn(), showRefused: vi.fn(), clear: vi.fn() }}
            layout={{ placement: 'below', width: 240 }} />
        </TooltipProvider></MantineProvider>,
      )
    })
    expect([...host.querySelectorAll('[data-storyboard-ref-thumb]')].map(tile => tile.getAttribute('title')))
      .toEqual(bindings.map(binding => binding.name))
    expect(host.querySelector('[data-storyboard-ref-add]')).toBeNull()
    const remove = host.querySelector<HTMLButtonElement>('[data-storyboard-ref-thumb="3"] [data-asset-tile-remove]')
    expect(remove).toBeTruthy()
    await act(async () => { remove?.click() })
    expect(onRemove).toHaveBeenCalledWith('image_ref', bindings[2]?.url)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})


it('shows the character and view name after selecting all four images from the shot plus picker', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const previousLanguage = i18n.language
  const images = {
    headshot: buildNomiLocalAssetUrl('p', 'assets/imported/portrait.webp'),
    fullBody: buildNomiLocalAssetUrl('p', 'assets/imported/standing.webp'),
    expressions: buildNomiLocalAssetUrl('p', 'assets/imported/expressions.webp'),
    turnaround: buildNomiLocalAssetUrl('p', 'assets/imported/back.webp'),
  }
  const labels = zhAssetLibrary.characters
  const expected = CHARACTER_IMAGES.map(role => `Mira · ${enAssetLibrary.characters[role]}`)
  pool.assets = Object.values(images).map((renderUrl, index) => ({
    id: String(index),
    kind: 'image',
    name: 'mira-' + index + '-source.webp',
    renderUrl,
    source: 'project',
    origin: { source: 'project', projectId: 'p', relativePath: 'assets/imported/' + index + '.webp' },
  }))
  const modelKey = 'bytedance/seedance-2-5'
  const videoModel: ModelOption = {
    value: modelKey,
    modelKey,
    label: 'Reference test model',
    vendor: 'kie',
    kind: 'video',
    meta: { archetypeId: 'seedance-2.5' },
  }
  const initialShot: PlanShot = { index: 1, shotId: 's1', shotKind: 'video', durationSec: 5, anchorIds: [],
    prompt: 'Dawn', modelKey, modeId: 'omni' }
  const emptyPlan: StoryboardPlan = { title: 'Fixture', anchors: [], shots: [initialShot] }
  const { plan } = addLibraryCharacter(emptyPlan, {
    id: 'mira', name: 'Mira', tags: [], attribution: 'Test fixture', fingerprint: '1'.repeat(24),
  }, images, labels)
  const anchorCards = deriveAnchorCardRuntimes({ plan, designId: 'test', projectId: 'p', nodes: [] })
  const promptSource = { id: 's1', getSnapshot: () => 'Dawn', subscribe: () => () => {} }
  function Row() {
    const [shot, setShot] = React.useState(initialShot)
    return <ShotRowWithMention anchorCards={anchorCards} pool={{ canvasAssets: [], projectAssets: pool.assets, projectId: 'p' }}
      rowProps={{ shot, promptSource, anchors: plan.anchors, aspect: '16:9', frameBox: { width: 240, height: 135 },
        modelOptions: [videoModel], onChangeAspect: () => {}, onRemove: () => {}, onUpdate: edit => {
          const next = { ...shot, ...edit(shot) }
          setShot(next)
          return next
        } }} />
  }

  try {
    await i18n.changeLanguage('en')
    await act(async () => root.render(<MantineProvider env="test"><TooltipProvider><Row /></TooltipProvider></MantineProvider>))
    for (const index of expected.keys()) {
      const add = host.querySelector<HTMLButtonElement>('[data-storyboard-ref-add="own"]')!
      await act(async () => { add.click() })
      const options = document.querySelectorAll<HTMLButtonElement>('[data-testid="asset-picker"] button:has(img)')
      expect(options).toHaveLength(4)
      await act(async () => { options[index]!.click() })
    }
    const chips = host.querySelectorAll('[data-storyboard-ref-thumb]')
    expect([...chips].map(chip => chip.textContent)).toEqual(expected)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    pool.assets = []
    await i18n.changeLanguage(previousLanguage)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
