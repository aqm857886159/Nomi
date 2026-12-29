// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { hasSeenRegionEditFirstDemo, resetRegionEditFirstDemoForTests } from '../../onboarding/onboardingState'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import ImageCropGridOverlay from '../nodes/render/ImageCropGridOverlay'
import { CROP_ONLY } from '../nodes/render/cropGridGeometry'
import {
  boxedAreas,
  closeRegionEdit,
  openRegionEdit,
  regionDraftOf,
  updateRegionDraft,
  useRegionEditSession,
} from './regionEditSession'
import {
  computeRegionEditDemoSnapshot,
  REGION_DEMO_DRAG_MS,
  REGION_DEMO_FINAL_RECT,
  REGION_DEMO_REDUCED_MOTION_MS,
  REGION_DEMO_TOTAL_MS,
  startRegionEditFirstDemoIfEligible,
  stopRegionEditFirstDemo,
  useRegionEditFirstDemoStore,
} from './regionEditFirstDemo'

function makeImageNode(id = 'node-demo-1'): GenerationCanvasNode {
  return {
    id,
    kind: 'image',
    title: 'Shot 1',
    prompt: '',
    meta: { imageWidth: 1080, imageHeight: 1920 },
    references: [],
    result: {
      url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      kind: 'image',
      updatedAt: '2026-12-29T00:00:00Z',
    },
    runs: [],
  } as unknown as GenerationCanvasNode
}

describe('regionEditFirstDemo（图 32：图上框一块第一次）', () => {
  let root: Root | null = null
  let host: HTMLDivElement | null = null
  let surfaceHost: HTMLDivElement | null = null

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    surfaceHost = document.body.appendChild(document.createElement('div'))
    surfaceHost.setAttribute('data-workspace-input-active', 'true')
    const canvasSurface = surfaceHost.appendChild(document.createElement('div'))
    canvasSurface.setAttribute('data-shortcut-surface', 'canvas')
    resetRegionEditFirstDemoForTests()
    stopRegionEditFirstDemo()
    useRegionEditSession.setState({ open: {}, drafts: {}, peekNodeId: null, sizes: {} })
  })

  afterEach(async () => {
    stopRegionEditFirstDemo()
    resetRegionEditFirstDemoForTests()
    useRegionEditSession.setState({ open: {}, drafts: {}, peekNodeId: null, sizes: {} })
    if (root) {
      await act(async () => root!.unmount())
      root = null
    }
    host?.remove()
    host = null
    surfaceHost?.remove()
    surfaceHost = null
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('纯函数按阶段产出拖框、逐字写字与播完清空，且支持 prefers-reduced-motion', () => {
    const demoPrompt: string = i18n.t('generationCommon.regionEdit.firstDemoPrompt')
    const promptLen = demoPrompt.length
    const start = computeRegionEditDemoSnapshot(0, promptLen, false)!
    expect(start.typedChars).toBe(0)
    expect(start.rect.width).toBeLessThan(REGION_DEMO_FINAL_RECT.width)

    const midType = computeRegionEditDemoSnapshot(REGION_DEMO_DRAG_MS + 650, promptLen, false)!
    expect(midType.rect).toEqual(REGION_DEMO_FINAL_RECT)
    expect(midType.typedChars).toBeGreaterThan(0)
    expect(midType.typedChars).toBeLessThanOrEqual(promptLen)

    expect(computeRegionEditDemoSnapshot(REGION_DEMO_TOTAL_MS, promptLen, false)).toBeNull()

    const reduced = computeRegionEditDemoSnapshot(100, promptLen, true)!
    expect(reduced.rect).toEqual(REGION_DEMO_FINAL_RECT)
    expect(reduced.typedChars).toBe(promptLen)
    expect(computeRegionEditDemoSnapshot(REGION_DEMO_REDUCED_MOTION_MS, promptLen, true)).toBeNull()
  })

  it('首次手动打开空草稿会起播且绝不污染 RegionEditDraft / boxedAreas，再次打开不再重复演', () => {
    const node = makeImageNode()
    openRegionEdit(node.id)
    const demoPrompt: string = i18n.t('generationCommon.regionEdit.firstDemoPrompt')
    const promptLen = demoPrompt.length

    expect(hasSeenRegionEditFirstDemo()).toBe(false)
    expect(startRegionEditFirstDemoIfEligible(node, promptLen)).toBe(true)
    expect(useRegionEditFirstDemoStore.getState().active?.nodeId).toBe(node.id)
    expect(hasSeenRegionEditFirstDemo()).toBe(true)

    // 源头无错：演示期间真实草稿与助手可见框区恒为空。
    expect(regionDraftOf(node).rect).toBeNull()
    expect(regionDraftOf(node).text).toBe('')
    expect(boxedAreas([node]).size).toBe(0)

    // 关掉再开第二次，不再演。
    stopRegionEditFirstDemo()
    closeRegionEdit(node.id)
    openRegionEdit(node.id)
    expect(startRegionEditFirstDemoIfEligible(node, promptLen)).toBe(false)
    expect(useRegionEditFirstDemoStore.getState().active).toBeNull()
  })

  it('草稿已有字（如助手预填）时不触发首次演示，也不消费首次标记', () => {
    const node = makeImageNode()
    openRegionEdit(node.id)
    updateRegionDraft(node, { text: 'change jacket color' })

    expect(startRegionEditFirstDemoIfEligible(node, 10)).toBe(false)
    expect(useRegionEditFirstDemoStore.getState().active).toBeNull()
    expect(hasSeenRegionEditFirstDemo()).toBe(false)
  })

  it.each([
    { label: 'pointerdown', fire: () => window.dispatchEvent(new Event('pointerdown')) },
    { label: 'keyup', fire: () => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' })) },
    { label: 'wheel', fire: () => window.dispatchEvent(new Event('wheel')) },
  ])('捕获阶段收到 $label 立刻停掉演示', ({ fire }) => {
    const node = makeImageNode()
    openRegionEdit(node.id)
    expect(startRegionEditFirstDemoIfEligible(node, 8)).toBe(true)
    expect(useRegionEditFirstDemoStore.getState().active).not.toBeNull()

    fire()
    expect(useRegionEditFirstDemoStore.getState().active).toBeNull()
  })

  it('120ms 稳定窗内忽略点击手抖，超过 120ms 后鼠标移动 > 6px 立刻停掉演示', () => {
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const node = makeImageNode()
    openRegionEdit(node.id)
    expect(startRegionEditFirstDemoIfEligible(node, 8)).toBe(true)

    // 50ms 内的微小晃动不打断演示。
    now = 1050
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 100, clientY: 100 }))
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 120, clientY: 120 }))
    expect(useRegionEditFirstDemoStore.getState().active).not.toBeNull()

    // 超过 120ms 先记基准点，再移动超过 6px 立即停。
    now = 1150
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 200, clientY: 200 }))
    expect(useRegionEditFirstDemoStore.getState().active).not.toBeNull()
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 210, clientY: 200 }))
    expect(useRegionEditFirstDemoStore.getState().active).toBeNull()
  })

  it('ImageCropGridOverlay 渲染只读演示虚线框且 pointercancel 不误触发 onDrawn', async () => {
    host = document.body.appendChild(document.createElement('div'))
    host.style.width = '300px'
    host.style.height = '400px'
    root = createRoot(host)

    const onRect = vi.fn()
    const onDrawn = vi.fn()
    const rect = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 }

    // 1) 未画框但有 demo 时：渲染 data-region-demo-box 与 data-region-demo-cursor，且无真实 data-region-box。
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300)
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400)
    await act(async () => {
      root!.render(
        <ImageCropGridOverlay
          imageUrl="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
          gridSize={CROP_ONLY}
          region={{
            rect: null,
            away: false,
            busy: false,
            zoom: 1,
            size: { width: 300, height: 400 },
            label: 'area',
            before: null,
            demo: { rect: REGION_DEMO_FINAL_RECT, cursor: { x: 0.9, y: 0.77 } },
            onRect,
            onBegin: () => undefined,
            onDrawn,
            onNaturalSize: () => undefined,
          }}
        />,
      )
    })
    expect(host.querySelector('[data-region-demo-box]')).not.toBeNull()
    expect(host.querySelector('[data-region-demo-cursor]')).not.toBeNull()
    expect(host.querySelector('[data-region-box]')).toBeNull()

    // 2) 已有框时，手抖不改框。画出同一新框后，只有正常松手才把光标交给写字框。
    await act(async () => {
      root!.render(
        <ImageCropGridOverlay
          imageUrl="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
          gridSize={CROP_ONLY}
          region={{
            rect,
            away: false,
            busy: false,
            zoom: 1,
            size: { width: 300, height: 400 },
            label: 'area',
            before: null,
            demo: null,
            onRect,
            onBegin: () => undefined,
            onDrawn,
            onNaturalSize: () => undefined,
          }}
        />,
      )
    })
    const layer = host.querySelector<HTMLDivElement>('[data-region-edit="edit"]')!
    // jsdom 没有布局。拖动按实际图片矩形折算，不按外层容器的 clientWidth/Height 折算。
    const stage = layer.querySelector<HTMLElement>('[data-crop-stage]')!
    stage.getBoundingClientRect = () => new DOMRect(20, 10, 300, 400)
    layer.setPointerCapture = () => undefined
    await act(async () => {
      layer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 50, clientY: 50 }))
      layer.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 54, clientY: 50 }))
      layer.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 54, clientY: 50 }))
    })
    expect(onRect).not.toHaveBeenCalled()
    expect(onDrawn).not.toHaveBeenCalled()

    const end = { bubbles: true, clientX: 170, clientY: 210 }
    for (const finish of ['pointercancel', 'pointerup']) {
      onRect.mockClear()
      await act(async () => {
        layer.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 50, clientY: 50 }))
        layer.dispatchEvent(new MouseEvent('pointermove', end))
      })
      expect(onRect).toHaveBeenCalledTimes(1)
      expect(onRect).toHaveBeenCalledWith({ x: 0.1, y: 0.1, width: 0.4, height: 0.4 })
      expect(onDrawn).not.toHaveBeenCalled()
      await act(async () => { layer.dispatchEvent(new MouseEvent(finish, end)) })
      expect(onDrawn).toHaveBeenCalledTimes(finish === 'pointercancel' ? 0 : 1)
    }
  })
})
