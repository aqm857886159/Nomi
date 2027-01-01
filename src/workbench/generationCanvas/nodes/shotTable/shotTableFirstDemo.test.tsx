// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import { getDesktopBridge } from '../../../../desktop/bridge'
import {
  hydrateModelCatalogBucket,
  notifyModelOptionsRefresh,
  resetCatalogStoreForTests,
  selectModelOptionsState,
} from '../../../../config/modelCatalogCache'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { seedShotTableCatalog } from './shotTableCatalog.testkit'
import { resolveVideoSplitPrimaryAction } from './deconstructLegChoice'
import { lastDeconstructModelChoice } from './shotTableModelChoice'
import { resetVideoSplitFirstDemoForTests, VIDEO_SPLIT_FIRST_DEMO_KEY } from '../../../onboarding/onboardingState'
import { formatCreditValue } from '../../spend/sendCostFormat'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import {
  VIDEO_SPLIT_DEMO_COUNT,
  VIDEO_SPLIT_DEMO_OPACITIES,
  computeFilmstripTileIndex,
  computeVideoSplitVisibleCount,
  dismissVideoSplitFirstDemo,
  estimateDeconstructShotCount,
  maybeStartVideoSplitFirstDemo,
  resetVideoSplitFirstDemoStateForTests,
  resolveVisionPreclickEstimate,
  useVideoSplitFirstDemoStore,
} from './shotTableFirstDemo'
import { createDeconstructionShotTable } from './shotTableFacts'
import { ShotTableFirstDemoStrip } from './ShotTableFirstDemoStrip'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  filmstrip: { status: 'ready', url: 'nomi-local://cache/strip.jpg', tiles: 16, tileAspect: 9 / 16 } as Record<string, unknown>,
  openModelCatalog: vi.fn(),
  deconstructToShotTable: vi.fn(async (_nodeId: string, _project: unknown, _transcribe?: unknown, _shownVision?: unknown) => 'table-1'),
  withProjectAction: vi.fn((fn: (project: { binding: { projectId: string }; signal: AbortSignal }) => unknown) => fn({
    binding: { projectId: 'proj-1' },
    signal: new AbortController().signal,
  })),
  reduceMotion: false,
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
  deconstructToShotTable: (nodeId: string, project: unknown, transcribe?: unknown, shownVision?: unknown) => mocks.deconstructToShotTable(nodeId, project, transcribe, shownVision),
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
    resetCatalogStoreForTests()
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
    resetCatalogStoreForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    document.body.innerHTML = ''
    resetVideoSplitFirstDemoForTests()
    resetVideoSplitFirstDemoStateForTests()
    vi.unstubAllGlobals()
  })


  describe('图 33 冷缓存', () => {
    function LiveStrip() {
      const demo = useVideoSplitFirstDemoStore((s) => s.active)
      return demo
        ? <ShotTableFirstDemoStrip node={sampleVideoNode} demo={demo} reportFeedback={() => {}} />
        : null
    }

    const paint = async (filmstrip: Record<string, unknown>) => {
      mocks.filmstrip = filmstrip
      await act(async () => { root!.render(<MantineProvider><LiveStrip /></MantineProvider>) })
    }
    const tick = async (ms: number) => {
      await act(async () => { vi.advanceTimersByTime(ms) })
    }
    const visible = () => [...document.querySelectorAll<HTMLElement>('[data-video-split-demo-tile]')]
      .filter((el) => Number(el.style.opacity) > 0)
    const connect = () => document.querySelector<HTMLButtonElement>('[data-video-split-demo-cta="connect"]')
    const strip = { status: 'ready', url: 'nomi-local://cache/strip.jpg', tiles: 16, tileAspect: 9 / 16 }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'] })
      seedShotTableCatalog(false)
      root = createRoot(document.body.appendChild(document.createElement('div')))
      expect(maybeStartVideoSplitFirstDemo(sampleVideoNode.id)).toBe(true)
    })

    afterEach(async () => {
      await act(async () => { dismissVideoSplitFirstDemo(sampleVideoNode.id) })
      vi.useRealTimers()
    })

    it('胶片解码后才从第一格起播，缓存等待不抵扣动画时长', async () => {
      await paint({ status: 'pending' })
      await tick(640)
      expect(connect()?.disabled).toBe(false)
      expect.soft(visible()).toHaveLength(0)
      await paint(strip)
      expect(visible()).toHaveLength(1)
      expect(visible()[0]?.querySelector<HTMLElement>('span[style]')?.style.backgroundImage).toContain('strip.jpg')
      await tick(640)
      expect(visible().length).toBeGreaterThan(1)
      expect(visible().length).toBeLessThan(9)
      await tick(680)
      expect(visible()).toHaveLength(9)
      expect(visible().map((tile) => {
        const frame = tile.querySelector<HTMLElement>('span[style]')
        expect(frame?.style.backgroundImage).toContain('strip.jpg')
        return Math.round(parseFloat(frame!.style.backgroundPosition) * 15 / 100)
      })).toEqual([0, 2, 4, 6, 8, 9, 11, 13, 15])
      expect(mocks.deconstructToShotTable).not.toHaveBeenCalled()
    })

    it('在等待中接管，迟到的真帧直接定格，不补播', async () => {
      await paint({ status: 'pending' })
      await tick(320)
      await act(async () => { window.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
      expect.soft(visible()).toHaveLength(0)
      await paint(strip)
      expect(visible()).toHaveLength(9)
      await tick(320)
      expect(visible()).toHaveLength(9)
      expect(connect()?.disabled).toBe(false)
      expect(mocks.deconstructToShotTable).not.toHaveBeenCalled()
    })

    it.each(['pending', 'failed'])('%s 不用封面冒充拆镜，入口始终可用，迟到结果不重开', async (status) => {
      await paint({ status })
      await tick(5000)
      expect.soft(visible()).toHaveLength(0)
      expect(connect()?.disabled).toBe(false)
      await act(async () => { connect()!.click() })
      expect(mocks.openModelCatalog).toHaveBeenCalledTimes(1)
      expect(mocks.deconstructToShotTable).not.toHaveBeenCalled()
      await paint(strip)
      await tick(1600)
      expect(document.querySelector('[data-video-split-demo]')).toBeNull()
      expect(useVideoSplitFirstDemoStore.getState().active).toBeNull()
    })
  })

  it('纯函数：逐格递增、reduced-motion 直接定格、tile 映射与时长镜数估算正确', () => {
    expect(computeVideoSplitVisibleCount(0, false)).toBe(1)
    expect(computeVideoSplitVisibleCount(600, false)).toBeGreaterThan(1)
    expect(computeVideoSplitVisibleCount(1200, false)).toBe(VIDEO_SPLIT_DEMO_COUNT)
    expect(computeVideoSplitVisibleCount(0, true)).toBe(VIDEO_SPLIT_DEMO_COUNT)
    expect(computeFilmstripTileIndex(0, 9, 16)).toBe(0)
    expect(computeFilmstripTileIndex(8, 9, 16)).toBe(15)
    expect(estimateDeconstructShotCount(27)).toBe(9)
    expect(estimateDeconstructShotCount(undefined)).toBe(9)
  })

  it('纯函数：仅在目录有正数单价时给出预估积分，绝不编造写死价', () => {
    const priced = { vendorKey: 'apimart', modelKey: 'gemini-3.5-flash', price: { known: true as const, amount: 0.03 } }
    const unpriced = { ...priced, price: { known: false as const } }
    const other = { ...priced, vendorKey: 'relay', price: { known: true as const, amount: 0.07 } }
    expect(resolveVisionPreclickEstimate(other, 4)).toEqual({ known: true, credits: 0.28 })
    expect(resolveVisionPreclickEstimate(undefined, 9)).toEqual({ known: false })
    expect(resolveVisionPreclickEstimate(priced, 9)).toEqual({ known: true, credits: 0.27 })
    expect(resolveVisionPreclickEstimate(unpriced, 9)).toEqual({ known: false })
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
    seedShotTableCatalog(false)
    expect(selectModelOptionsState('text').status).toBe('catalog_empty')
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(
      <MantineProvider>
        <ShotTableFirstDemoStrip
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

  it.each(['api_unreachable', 'incomplete', 'stale_kept', 'visionModel', 'transcribeModel'])(
    '首次拆片：目录未证实或继承的模型已失效（%s），不误导去接入、不启动拆解',
    async (scenario) => {
      const inherited = scenario === 'visionModel' || scenario === 'transcribeModel'
      if (scenario === 'api_unreachable' || scenario === 'stale_kept') {
        // jsdom 没有桌面桥。让真实读取失败，只有刷新前确实见过的模型才会保留为旧行。
        expect(getDesktopBridge()).toBeNull()
        if (scenario === 'stale_kept') {
          seedShotTableCatalog(true)
          expect(selectModelOptionsState('text').status).toBe('ready')
          notifyModelOptionsRefresh()
        }
        await hydrateModelCatalogBucket('text')
      } else {
        seedShotTableCatalog(inherited, scenario === 'incomplete')
      }
      expect(selectModelOptionsState('text').status).toBe(inherited ? 'ready' : scenario)
      if (inherited) {
        const prior = createDeconstructionShotTable('other-video', 'Other')
        const retired = { vendorKey: 'relay', modelKey: 'retired' }
        const source = { ...prior.source, [scenario]: retired }
        useGenerationCanvasStore.getState().restoreSnapshot({
          nodes: [sampleVideoNode, { ...sampleVideoNode, id: 'other-video' }, {
            id: 'prior', kind: 'shot_table', title: 'Other', position: { x: 0, y: 0 },
            meta: { shotTable: { ...prior, source } },
          }],
          edges: [], groups: [], selectedNodeIds: [sampleVideoNode.id],
        })
        expect(lastDeconstructModelChoice(useGenerationCanvasStore.getState().nodes)).toEqual({ [scenario]: retired })
        expect(selectModelOptionsState('audio', 'transcribe').status).toBe('kind_empty')
      }
      root = createRoot(document.body.appendChild(document.createElement('div')))
      await act(async () => root!.render(
        <MantineProvider>
          <ShotTableFirstDemoStrip node={sampleVideoNode}
            demo={{ nodeId: sampleVideoNode.id, visibleCount: 9, settled: true }}
            reportFeedback={() => {}} />
        </MantineProvider>,
      ))
      const cta = document.querySelector<HTMLButtonElement>('[data-video-split-demo-cta]')
      expect(cta?.dataset.videoSplitDemoCta).toBe('split')
      await act(async () => { cta!.click() })
      expect(mocks.openModelCatalog).not.toHaveBeenCalled()
      expect(mocks.deconstructToShotTable).not.toHaveBeenCalled()
      expect(cta!.disabled).toBe(true)
    },
  )

  it.each(['known', 'unknown', 'unavailable'] as const)('DOM（已接读图模型）：价格和身份必须以主进程读图推荐为准（%s）', async (mode) => {
    const resolveVisionLeg = vi.fn(async () => {
      if (mode === 'unavailable') throw new Error('No text model accepts image input')
      return { vendorKey: 'apimart', modelKey: 'gemini-3.5-flash', price: mode === 'known' ? { known: true as const, amount: 0.03 } : { known: false as const } }
    })
    vi.stubGlobal('nomiDesktop', { video: { resolveVisionLeg } })
    seedShotTableCatalog(true)
    expect(selectModelOptionsState('text').status).toBe('ready')
    const host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await act(async () => root!.render(
      <MantineProvider>
        <ShotTableFirstDemoStrip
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
    expect(resolveVisionLeg).toHaveBeenCalled()
    if (mode === 'known') expect(cta!.textContent).toContain(formatCreditValue(0.27, i18n.language))
    else expect(cta!.textContent).not.toContain(formatCreditValue(0.27, i18n.language))
    expect(mocks.deconstructToShotTable).not.toHaveBeenCalled()

    await act(async () => { cta!.click() })
    expect(mocks.withProjectAction).toHaveBeenCalledTimes(1)
    expect(mocks.deconstructToShotTable).toHaveBeenCalledTimes(1)
    expect(mocks.deconstructToShotTable.mock.calls[0]?.[0]).toBe('video-asset-1')
    expect(mocks.deconstructToShotTable.mock.calls[0]?.[3]).toEqual(mode === 'unavailable' ? undefined : { vendorKey: 'apimart', modelKey: 'gemini-3.5-flash', price: mode === 'known' ? { known: true, amount: 0.03 } : { known: false } })
  })
})
