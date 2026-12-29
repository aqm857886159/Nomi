import { describe, expect, it } from 'vitest'
import { savedShotSchema, storyboardDraftPlanSchema } from './storyboardPlanSchema'
import {
  openingGeneratedFrame,
  shotFramesOf,
  type ShotFrame,
} from './shotFrames'
import { autoReferencePlan } from '../../../src/workbench/creation/storyboard/exec/storyboardAutoReference'
import { duplicateShotAt } from '../../../src/workbench/generationCanvas/agent/storyboardPlanEdits'
import type { PlanShot, StoryboardPlan } from './storyboardPlan'

const baseShot = (overrides: Partial<PlanShot> = {}): PlanShot => ({
  index: 1,
  shotId: 'shot-1',
  shotKind: 'video',
  durationSec: 5,
  anchorIds: [],
  prompt: '林夏推开玻璃门',
  ...overrides,
})

describe('分镜多画面边界与校验（单主人 shotFrames）', () => {
  it('没有画面的镜头合法读写；角色图跟着生成画面走、不占画面名额，删过的不自动加回', () => {
    const emptyOmitted = savedShotSchema.parse(baseShot())
    const emptyArray = savedShotSchema.parse(baseShot({ frames: [] }))
    expect(shotFramesOf(emptyOmitted)).toEqual([])
    expect(shotFramesOf(emptyArray)).toEqual([])
    expect(openingGeneratedFrame(emptyOmitted)).toBeNull()

    const withCharRef = savedShotSchema.parse(baseShot({
      frames: [{
        id: 'frame-1',
        source: {
          kind: 'generate',
          prompt: '林夏站在站台',
          modelKey: 'gpt-image-2',
          modelVendor: 'apimart',
          referenceBindings: {
            image_ref: [{ url: 'https://example.invalid/hero.png', name: '林夏', anchorId: 'anchor-1' }],
          },
          autoReferenced: ['anchor-1', 'anchor-removed'],
        },
      }],
    }))
    // 角色图不占画面名额：仍是 1 张画面
    expect(shotFramesOf(withCharRef)).toHaveLength(1)
    expect(openingGeneratedFrame(withCharRef)?.source.referenceBindings?.image_ref).toHaveLength(1)

    // 用户移掉过的角色图（记录在 autoReferenced）不再自动补回
    const plan: StoryboardPlan = {
      title: '测试',
      anchors: [
        { id: 'anchor-1', kind: 'character', name: '林夏', description: '红风衣', carrier: 'visual' },
        { id: 'anchor-removed', kind: 'character', name: '站台', description: '老站台', carrier: 'visual' },
      ],
      shots: [withCharRef],
    }
    const afterAuto = autoReferencePlan(plan, [
      { anchorId: 'anchor-1', name: '林夏', url: 'https://example.invalid/hero.png' },
      { anchorId: 'anchor-removed', name: '站台', url: 'https://example.invalid/station.png' },
    ])
    const frameSource = openingGeneratedFrame(afterAuto.shots[0])!.source
    expect(frameSource.referenceBindings?.image_ref?.map((item) => item.anchorId)).toEqual(['anchor-1'])
    expect(frameSource.autoReferenced).toContain('anchor-removed')
  })

  it('同一张图出现三次（A → B → A / 三次同图）保留全部出现、顺序与独立 ID，复制镜头重映射过渡与首尾', () => {
    const urlA = 'nomi-local://asset/p/assets/a.png'
    const urlB = 'nomi-local://asset/p/assets/b.png'
    const frames: ShotFrame[] = [
      { id: 'frame-1', source: { kind: 'asset', binding: { url: urlA, name: '图 A' } } },
      { id: 'frame-2', source: { kind: 'asset', binding: { url: urlB, name: '图 B' } } },
      { id: 'frame-3', source: { kind: 'asset', binding: { url: urlA, name: '图 A' } } },
      { id: 'frame-4', source: { kind: 'asset', binding: { url: urlA, name: '图 A' } } },
    ]
    const parsed = savedShotSchema.parse(baseShot({
      frames,
      frameTransitions: [
        { fromFrameId: 'frame-1', toFrameId: 'frame-2', prompt: '切到 B' },
        { fromFrameId: 'frame-2', toFrameId: 'frame-3', prompt: '回到 A' },
        { fromFrameId: 'frame-3', toFrameId: 'frame-4', prompt: '再推近 A' },
      ],
      endpointChoice: { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-1', 'frame-4'] },
    }))
    expect(parsed.frames?.map((frame) => (frame.source.kind === 'asset' ? frame.source.binding.url : ''))).toEqual([urlA, urlB, urlA, urlA])
    expect(parsed.frames?.map((frame) => frame.id)).toEqual(['frame-1', 'frame-2', 'frame-3', 'frame-4'])

    const duplicated = duplicateShotAt({ title: '重复图', anchors: [], shots: [parsed] }, 0)
    const copy = duplicated.shots[1]
    expect(copy.frames).toHaveLength(4)
    expect(copy.frames!.map((frame) => frame.id)).not.toEqual(parsed.frames!.map((frame) => frame.id))
    expect(copy.endpointChoice?.frameIds).toEqual([copy.frames![0].id, copy.frames![3].id])
    expect(copy.frameTransitions?.map((t) => [t.fromFrameId, t.toFrameId])).toEqual([
      [copy.frames![0].id, copy.frames![1].id],
      [copy.frames![1].id, copy.frames![2].id],
      [copy.frames![2].id, copy.frames![3].id],
    ])
  })

  it('20 张画面与 19 段过渡合法往返，非法重复 ID / 空 ID / 悬空首尾与过渡引用被拒绝', () => {
    const twentyFrames: ShotFrame[] = Array.from({ length: 20 }, (_, i) => ({
      id: `frame-${i + 1}`,
      source: i === 0
        ? { kind: 'generate', prompt: '第 1 张首帧' }
        : { kind: 'asset', binding: { url: `nomi-local://asset/p/assets/f-${i + 1}.png`, name: `图 ${i + 1}` } },
    }))
    const nineteenTransitions = Array.from({ length: 19 }, (_, i) => ({
      fromFrameId: `frame-${i + 1}`,
      toFrameId: `frame-${i + 2}`,
      prompt: `过渡 ${i + 1} → ${i + 2}`,
    }))
    const validPlan = storyboardDraftPlanSchema.parse({
      title: '20 帧快切',
      anchors: [],
      shots: [baseShot({
        frames: twentyFrames,
        frameTransitions: nineteenTransitions,
        endpointChoice: { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-1', 'frame-20'] },
      })],
    })
    expect(validPlan.shots[0].frames).toHaveLength(20)
    expect(validPlan.shots[0].frameTransitions).toHaveLength(19)

    // 重复帧 ID
    expect(savedShotSchema.safeParse(baseShot({
      frames: [
        { id: 'dup', source: { kind: 'generate', prompt: 'a' } },
        { id: 'dup', source: { kind: 'generate', prompt: 'b' } },
      ],
    })).success).toBe(false)

    // 空白帧 ID
    expect(savedShotSchema.safeParse(baseShot({
      frames: [{ id: '   ', source: { kind: 'generate', prompt: 'a' } }],
    })).success).toBe(false)

    // 首尾指向同一个 ID 或指向不存在的 ID
    expect(savedShotSchema.safeParse(baseShot({
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: 'a' } }],
      endpointChoice: { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-1', 'frame-1'] },
    })).success).toBe(false)
    expect(savedShotSchema.safeParse(baseShot({
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: 'a' } }],
      endpointChoice: { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-1', 'missing'] },
    })).success).toBe(false)

    // 过渡指向不存在的 ID 或首尾相同
    expect(savedShotSchema.safeParse(baseShot({
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: 'a' } }],
      frameTransitions: [{ fromFrameId: 'frame-1', toFrameId: 'missing', prompt: 'x' }],
    })).success).toBe(false)
    expect(savedShotSchema.safeParse(baseShot({
      frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: 'a' } }],
      frameTransitions: [{ fromFrameId: 'frame-1', toFrameId: 'frame-1', prompt: 'x' }],
    })).success).toBe(false)
  })
})
