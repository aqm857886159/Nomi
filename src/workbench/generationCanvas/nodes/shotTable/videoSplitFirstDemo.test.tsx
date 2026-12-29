// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import { resetVideoSplitFirstDemoForTests, VIDEO_SPLIT_FIRST_DEMO_KEY } from '../../../onboarding/onboardingState'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import {
  VIDEO_SPLIT_DEMO_COUNT,
  VIDEO_SPLIT_DEMO_OPACITIES,
  computeFilmstripTileIndex,
  computeVideoSplitTileSize,
  computeVideoSplitVisibleCount,
  dismissVideoSplitFirstDemo,
  estimateDeconstructShotCount,
  maybeStartVideoSplitFirstDemo,
  resetVideoSplitFirstDemoStateForTests,
  resolveVideoSplitPrimaryAction,
  resolveVisionPreclickEstimate,
  useVideoSplitFirstDemoStore,
} from './videoSplitFirstDemo'
import { VideoSplitFirstDemoStrip } from './VideoSplitFirstDemoStrip'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  visionChoice: {
    options: [] as Array<Record<string, unknown>>,
    eligibleOptions: [] as Array<Record<string, unknown>>,
    stale: false,
    noModel: true,
    loading: false,
    catalogError: null as string | null,
  },
  filmstrip: { status: 'ready', url: 'nomi-local://cache/strip.jpg', tiles: 16, tileAspect: 9 / 16 } as Record<string, unknown>,
  openModelCatalog: vi.fn(),
  deconstructToShotTable: vi.fn(async (_nodeId: string, _project: unknown) => 'table-1'),
  withProjectAction: vi.fn((fn: (project: { binding: { projectId: string }; signal: AbortSignal }) => unknown) => fn({
    binding: { projectId: 'proj-1' },
    signal: new AbortController().signal,
  })),
  reduceMotion: false,
}))

vi.mock('./deconstructLegChoice', () => ({
  useDeconstructLegChoice: () => mocks.visionChoice,
}))
vi.mock('../../../../media/useFilmstrip', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../media/useFilmstrip')>()),
  useFilmstrip: () => mocks.filmstrip,
}))
vi.mock('../../../../design/motion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../design/motion')>()),
  shouldReduceMotion: () => mocks.reduceMotion,
}))
vi.mock('../../../../ui/onboarding/apimartConnectRoute', () => ({
  openApimartConnect: () => mocks.openModelCatalog(),
}))
vi.mock('./factBridge', () => ({
  deconstructToShotTable: (nodeId: string, project: unknown) => mocks.deconstructToShotTable(nodeId, project),
}))
vi.mock('../../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (fn: (project: { binding: { projectId: string }; signal: AbortSignal }) => unknown) => mocks.withProjectAction(fn),
}))
vi.mock('../composerAnchor', () => ({
  ComposerAnchor: ({ children, inFlow: _inFlow, anchorRef: _ref, visualSize: _size, ...rest }: Record<string, unknown>) =>
    React.createElement('div', rest, children as React.ReactNode),
}))

const sampleVideoNode: GenerationCanvasNode = {
  id: 'video-asset-1',
  kind: 'asset',
  title: 'demo',
  categoryId: 'shots',
  position: { x: 0, y: 0 },
  size: { width: 210, height: 373 },
  meta: { durationSeconds: 27, videoWidth: 1080, videoHeight: 1920 },
  result: {
    id: 'res-1',
    type: 'video',
    url: 'nomi-local://asset/proj-1/demo.mp4',
    thumbnailUrl: 'nomi-local://asset/proj-1/poster.jpg',
    durationSeconds: 27,
    createdAt: 1,
  },
} as GenerationCanvasNode

describe('videoSplitFirstDemo（图 33：拆片子第一次）', () => {
  let root: ReturnType<typeof createRoot> | null = null

  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const workspaceHost = document.body.appendChild(document.createElement('div'))
    workspaceHost.setAttribute('data-workspace-input-active', 'true')
    const canvasSurface = workspaceHost.appendChild(document.createElement('div'))
    canvasSurface.setAttribute('data-shortcut-surface', 'canvas')
    mocks.visionChoice = {
      options: [],
      eligibleOptions: [],
      stale: false,
      noModel: true,
      loading: false,
      catalogError: null,
    }
    mocks.filmstrip = { status: 'ready', url: 'nomi-local://cache/strip.jpg', tiles: 16, tileAspect: 9 / 16 }
    mocks.openModelCatalog.mockReset()
    mocks.deconstructToShotTable.mockReset()
    mocks.withProjectAction.mockClear()
    mocks.reduceMotion = false
    resetVideoSplitFirstDemoForTests()
    resetVideoSplitFirstDemoStateForTests()
  })

  afterEach(async () => {
    if (root) {
      await act(async () => root!.unmount())
      root = null
    }
    document.body.innerHTML = ''
    resetVideoSplitFirstDemoForTests()
    resetVideoSplitFirstDemoStateForTests()
    vi.unstubAllGlobals()
  })

  it('纯函数：逐格递增、reduced-motion 直接定格、tile 映射与画幅尺寸计算正确', () => {
    expect(computeVideoSplitVisibleCount(0, false)).toBe(1)
    expect(computeVideoSplitVisibleCount(600, false)).toBeGreaterThan(1)
    expect(computeVideoSplitVisibleCount(1200, false)).toBe(VIDEO_SPLIT_DEMO_COUNT)
    expect(computeVideoSplitVisibleCount(0, true)).toBe(VIDEO_SPLIT_DEMO_COUNT)
    expect(computeFilmstripTileIndex(0, 9, 16)).toBe(0)
    expect(computeFilmstripTileIndex(8, 9, 16)).toBe(15)
    expect(estimateDeconstructShotCount(27)).toBe(9)
    expect(estimateDeconstructShotCount(undefined)).toBe(9)
    expect(computeVideoSplitTileSize(9 / 16)).toEqual({ width: 88, height: 156 })
    expect(computeVideoSplitTileSize(16 / 9).width).toBe(112)
  })

  it('纯函数：仅在目录有正数单价时给出预估积分，绝不编造写死价', () => {
    const priced = {
      value: 'v',
      label: 'Vision',
      vendor: 'apimart',
      modelKey: 'gemini-3.5-flash',
      pricing: { enabled: true, cost: 0.03 },
      meta: { supportsImageInput: true },
    } as never
    const unpriced = {
      value: 'v2',
      label: 'Vision Free',
      vendor: 'apimart',
      modelKey: 'gemini-3.5-flash',
      meta: { supportsImageInput: true },
    } as never
    expect(resolveVisionPreclickEstimate([priced], undefined, 9)).toEqual({ known: true, credits: 0.27 })
    expect(resolveVisionPreclickEstimate([unpriced], undefined, 9)).toEqual({ known: false })
    expect(resolveVisionPreclickEstimate([priced, unpriced], undefined, 9)).toEqual({ known: false })
    expect(resolveVideoSplitPrimaryAction({ noModel: true, loading: false, paused: false })).toEqual({ kind: 'connect' })
    expect(resolveVideoSplitPrimaryAction({ noModel: false, loading: false, paused: false })).toEqual({ kind: 'split', disabled: false })
  })

  it('跨会话只演一次，首次动画期间按下或按键立刻定格到 9 格且保留可点状态', () => {
    expect(maybeStartVideoSplitFirstDemo('video-asset-1')).toBe(true)
    expect(window.localStorage.getItem(VIDEO_SPLIT_FIRST_DEMO_KEY)).toBe('1')
    expect(useVideoSplitFirstDemoStore.getState().active).toEqual({
      nodeId: 'video-asset-1',
      visibleCount: 1,
      settled: false,
    })

    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true }))
    expect(useVideoSplitFirstDemoStore.getState().active).toEqual({
      nodeId: 'video-asset-1',
      visibleCount: 9,
      settled: true,
    })

    dismissVideoSplitFirstDemo('video-asset-1')
    expect(maybeStartVideoSplitFirstDemo('video-asset-1')).toBe(false)
  })

  it('DOM（没接读图模型）：9 格尾部渐隐 + 提问 + 「连接模型」只打开接入且绝不发拆解', async () => {
    mocks.visionChoice = { options: [], eligibleOptions: [], stale: false, noModel: true, loading: false, catalogError: null }
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(
      <MantineProvider>
        <VideoSplitFirstDemoStrip
          node={sampleVideoNode}
          demo={{ nodeId: sampleVideoNode.id, visibleCount: 9, settled: true }}
          reportFeedback={() => {}}
        />
      </MantineProvider>,
    ))

    const tiles = [...document.querySelectorAll<HTMLElement>('[data-video-split-demo-tile]')]
    expect(tiles).toHaveLength(9)
    expect(tiles.map((el) => Number(el.style.opacity))).toEqual([...VIDEO_SPLIT_DEMO_OPACITIES])
    expect(document.querySelector('[data-video-split-demo-question]')?.textContent).toBe(i18n.t('shotTable.firstDemo.question'))

    const cta = document.querySelector<HTMLButtonElement>('[data-video-split-demo-cta="connect"]')
    expect(cta).not.toBeNull()
    expect(cta!.textContent).toContain(i18n.t('shotTable.firstDemo.connect'))

    await act(async () => { cta!.click() })
    expect(mocks.openModelCatalog).toHaveBeenCalledTimes(1)
    expect(mocks.deconstructToShotTable).not.toHaveBeenCalled()
  })

  it('DOM（已接读图模型）：展示「拆开」，仅点击后才经 withProjectAction 启动拆解', async () => {
    const pricedVision = {
      value: 'g',
      label: 'Gemini 3.5 Flash',
      vendor: 'apimart',
      vendorName: 'APIMart',
      modelKey: 'gemini-3.5-flash',
      pricing: { enabled: true, cost: 0.03 },
      meta: { supportsImageInput: true, textProtocol: 'google-generative-ai' },
    }
    mocks.visionChoice = {
      options: [{ value: 'apimart::gemini-3.5-flash', label: 'Gemini 3.5 Flash · APIMart' }],
      eligibleOptions: [pricedVision],
      stale: false,
      noModel: false,
      loading: false,
      catalogError: null,
    }
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(
      <MantineProvider>
        <VideoSplitFirstDemoStrip
          node={sampleVideoNode}
          demo={{ nodeId: sampleVideoNode.id, visibleCount: 9, settled: true }}
          reportFeedback={() => {}}
        />
      </MantineProvider>,
    ))

    const cta = document.querySelector<HTMLButtonElement>('[data-video-split-demo-cta="split"]')
    expect(cta).not.toBeNull()
    expect(cta!.disabled).toBe(false)
    expect(cta!.textContent).toContain(i18n.t('shotTable.firstDemo.split'))
    expect(mocks.deconstructToShotTable).not.toHaveBeenCalled()

    await act(async () => { cta!.click() })
    expect(mocks.withProjectAction).toHaveBeenCalledTimes(1)
    expect(mocks.deconstructToShotTable).toHaveBeenCalledTimes(1)
    expect(mocks.deconstructToShotTable.mock.calls[0]?.[0]).toBe('video-asset-1')
  })
})
