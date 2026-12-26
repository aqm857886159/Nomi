// @vitest-environment jsdom
// 真窗口量过（2026-12-27）：块早就下载好了，第一次点卡片仍先出骨架、328 毫秒才换成编辑框；第二张卡 19 毫秒。
import React from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { lazyWithChunkBoundary } from './chunkBoundary'

// 浏览器的 import()：模块在手也要隔一个任务才还。
const importLikeBrowser = () => new Promise<{ default: () => React.JSX.Element }>((resolve) => {
  setTimeout(() => resolve({ default: () => <p>editor</p> }), 0)
})

it.each([['先拉过：直接出内容，骨架一次都不露', true, 0], ['没拉过：先出骨架', false, 1]] as const)('%s', async (_, preloaded, skeletons) => {
  const Skeleton = vi.fn(() => null)
  const Block = lazyWithChunkBoundary('test', importLikeBrowser)
  if (preloaded) await Block.preload()
  const host = document.createElement('div')
  const root = createRoot(host)
  root.render(<React.Suspense fallback={<Skeleton />}><Block /></React.Suspense>)
  await vi.waitFor(() => expect(host.textContent).toBe('editor'))
  expect(Skeleton).toHaveBeenCalledTimes(skeletons)
  root.unmount()
})

it('先拉失败不记死：下次再拉会重新下载', async () => {
  vi.useFakeTimers()
  try {
    const factory = vi.fn(() => Promise.reject(new Error('gone')))
    const Block = lazyWithChunkBoundary('test', factory)
    for (const calls of [3, 6]) {
      const failed = expect(Block.preload()).rejects.toThrow('gone')
      await vi.runAllTimersAsync()
      await failed
      expect(factory).toHaveBeenCalledTimes(calls)
    }
  } finally { vi.useRealTimers() }
})
