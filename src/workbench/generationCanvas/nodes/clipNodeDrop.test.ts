import { beforeEach, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'

const probe = vi.hoisted(() => ({ seconds: vi.fn<(url: string) => Promise<number | null>>() }))
vi.mock('../../../media/videoDurationProbe', () => ({ readVideoDurationSeconds: probe.seconds }))
import { clipNodeSourceFromGenerationNode } from './clipNodeDrop'

const node = (result: Partial<GenerationNodeResult>, meta?: Record<string, unknown>): GenerationCanvasNode => ({
  id: 'shot', kind: 'video', title: '镜头一', position: { x: 0, y: 0 },
  ...(meta ? { meta } : {}),
  result: { id: 'r', type: 'video', url: 'https://cdn.test/shot.mp4', createdAt: 1, ...result },
})

beforeEach(() => { probe.seconds.mockReset(); probe.seconds.mockResolvedValue(8) })

it('视频放进剪辑节点是真实长度：存好的直接用；还没有就现读一次，读不出才回落主轴默认 5 秒', async () => {
  expect(await clipNodeSourceFromGenerationNode(node({ durationSeconds: 3.2 }))).toMatchObject({ durationSeconds: 3.2, trimEnd: 3.2 })
  expect(probe.seconds).not.toHaveBeenCalled()
  expect(await clipNodeSourceFromGenerationNode(node({}))).toMatchObject({ durationSeconds: 8, trimStart: 0, trimEnd: 8 })
  expect(probe.seconds).toHaveBeenCalledWith('https://cdn.test/shot.mp4')
  probe.seconds.mockResolvedValue(null)
  expect(await clipNodeSourceFromGenerationNode(node({}))).toMatchObject({ durationSeconds: 5 })
})

it('图片默认时长与主时间轴一致为 3 秒（分镜自定义 imageDurationSec 沿用）；不是画面的结果不收', async () => {
  expect(await clipNodeSourceFromGenerationNode(node({ type: 'image', url: 'https://cdn.test/a.png' }))).toMatchObject({ type: 'image', durationSeconds: 3 })
  expect(await clipNodeSourceFromGenerationNode(node({ type: 'image', url: 'https://cdn.test/a.png' }, { imageDurationSec: 4.5 }))).toMatchObject({ type: 'image', durationSeconds: 4.5 })
  expect(probe.seconds).not.toHaveBeenCalled()
  expect(await clipNodeSourceFromGenerationNode(node({ type: 'audio' }))).toBeNull()
})
