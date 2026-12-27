// @vitest-environment jsdom
/**
 * 编辑框那一块在生成页挂好后趁空闲先拉（2026-12-27）。
 * 坏法：第一次点卡片先出骨架、300 多毫秒后才换成编辑框，画布跟着晚挪，创作者正好在点下一张，点空了。
 */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import GenerationWorkspace from './GenerationWorkspace'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const composerLoaded = vi.hoisted(() => vi.fn())
vi.mock('../generationCanvas/nodes/NodeGenerationComposer', () => { composerLoaded(); return { default: () => null } })
vi.mock('./list/GenerationListView', () => ({ GenerationListView: () => null }))
vi.mock('../timeline/TimelinePanel', () => ({ default: () => null }))
vi.mock('../ai/pointer/NodePointerReturnDock', () => ({ NodePointerReturnDock: () => null }))

it('机器一空闲就拉编辑框，不等第一次点卡片', async () => {
  let idle: (() => void) | undefined
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { idle = callback; return 1 })
  vi.stubGlobal('cancelIdleCallback', vi.fn())
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () => { root.render(<GenerationWorkspace active canvas={<div />} />) })
    expect(composerLoaded).not.toHaveBeenCalled()
    idle!()
    await vi.waitFor(() => expect(composerLoaded).toHaveBeenCalledTimes(1))
  } finally {
    await act(async () => { root.unmount() })
    vi.unstubAllGlobals()
  }
})
