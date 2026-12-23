import { beforeEach, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'

const probe = vi.hoisted(() => ({ seconds: vi.fn<(url: string) => Promise<number | null>>() }))
vi.mock('../../../media/videoDurationProbe', () => ({ readVideoDurationSeconds: probe.seconds }))
import { clipNodeSourceFromGenerationNode } from './clipNodeDrop'

const node = (result: Partial<GenerationNodeResult>): GenerationCanvasNode => ({
  id: 'shot', kind: 'video', title: '镜头一', position: { x: 0, y: 0 },
  result: { id: 'r', type: 'video', url: 'https://cdn.test/shot.mp4', createdAt: 1, ...result },
})

beforeEach(() => { probe.seconds.mockReset(); probe.seconds.mockResolvedValue(8) })

it('视频放进剪辑节点是真实长度：存好的直接用；还没有就现读一次，不是抄死的 6 秒', async () => {
  expect(await clipNodeSourceFromGenerationNode(node({ durationSeconds: 3.2 }))).toMatchObject({ durationSeconds: 3.2, trimEnd: 3.2 })
  expect(probe.seconds).not.toHaveBeenCalled()
  expect(await clipNodeSourceFromGenerationNode(node({}))).toMatchObject({ durationSeconds: 8, trimStart: 0, trimEnd: 8 })
  expect(probe.seconds).toHaveBeenCalledWith('https://cdn.test/shot.mp4')
  probe.seconds.mockResolvedValue(null)
  expect(await clipNodeSourceFromGenerationNode(node({}))).toMatchObject({ durationSeconds: 6 })
})

it('图片没有长度可读：拖进来 4 秒，连线灌进来 6 秒；不是画面的结果不收', async () => {
  expect(await clipNodeSourceFromGenerationNode(node({ type: 'image', url: 'https://cdn.test/a.png' }))).toMatchObject({ type: 'image', durationSeconds: 4 })
  expect(await clipNodeSourceFromGenerationNode(node({ type: 'image', url: 'https://cdn.test/a.png' }), 6)).toMatchObject({ durationSeconds: 6 })
  expect(probe.seconds).not.toHaveBeenCalled()
  expect(await clipNodeSourceFromGenerationNode(node({ type: 'audio' }))).toBeNull()
})
