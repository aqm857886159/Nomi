/**
 * 目标：以后给一镜加一格内容，漏接哪一处都编不过；助手说写了一格，那一格真有家。
 *
 * 前半截是给编译器看的：每条 `@ts-expect-error` 都是一种漏法，哪天它编得过了，`check:test-types` 就红（多余的 expect-error）。
 * vitest 不查类型，所以跑测试只会执行后半截。
 */
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { canvasWriteSemanticInputSchema } from '../agentCapabilities/canvasWrite'
import { generationPlanInputSchema } from '../agentCapabilities/generationPlanSchemas'
import { SHOT_FIELDS, cell, off, type Checked } from './shotFields'
import type { PlanShot, StoryboardPlan } from './storyboardPlan'
import { authoredShotSchema, planShotSchema } from './storyboardPlanSchema'
import { patchStoryboardSubject } from './storyboardSubjectAdapter'

const mood = z.string().optional()
const ask = { whole: z.string(), patch: z.string(), inApp: ['mood'] } as const
const rest = { goesWith: false, inherit: false } as const

const 漏一处都编不过 = () => [
  cell(mood, { ask, ...rest }),
  // @ts-expect-error 漏了整稿那一列：外部助手一次交整份时这一格静默没了
  cell(mood, { ask: { patch: ask.patch, inApp: ask.inApp }, ...rest }),
  // @ts-expect-error 漏了改镜那一列
  cell(mood, { ask: { whole: ask.whole, inApp: ask.inApp }, ...rest }),
  // @ts-expect-error 漏了软件里的助手那一列
  cell(mood, { ask: { whole: ask.whole, patch: ask.patch }, ...rest }),
  // @ts-expect-error 漏了「换模型时清不清」
  cell(mood, { ask, inherit: false }),
  // @ts-expect-error 漏了「后面加一镜跟不跟」
  cell(mood, { ask, goesWith: false }),
  // @ts-expect-error 不给助手，却不说为什么
  cell(mood, { ask: { ...ask, patch: off('') }, ...rest }),
  // @ts-expect-error 软件里的助手那一列写了「能写」却一个词都没有
  cell(mood, { ask: { ...ask, inApp: [] }, ...rest }),
  // @ts-expect-error 收助手一个数，盘上那一格存的是字
  cell(mood, { ask: { ...ask, whole: z.number() }, ...rest }),
  // @ts-expect-error 不过 `cell` 直接写一行，进不了表
  ({ mood: { schema: mood, ask, ...rest } }) satisfies Record<string, Checked>,
]
void 漏一处都编不过

/** 类型和盘上那一份是同一张表生成的：少一格、多一格都赋不过去。 */
const 类型就是表 = (row: Omit<PlanShot, 'index' | 'shotId'>): { [K in keyof typeof SHOT_FIELDS]?: unknown } => row
void 类型就是表

describe('镜名还没有家，哪个助手入口都不收', () => {
  const shot = { index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '推门' } as const
  const plan: StoryboardPlan = { title: '雨夜', anchors: [], shots: [{ ...shot, anchorIds: [] }] }
  const video = { providerId: 'kie', modelId: 'bytedance/seedance-2', prompt: '推门', taskKind: 'text_to_video' }

  it.each([
    ['外部助手写整稿', () => canvasWriteSemanticInputSchema.parse({ operation: 'propose_storyboard_plan', title: '雨夜', anchors: [], shots: [{ index: 1, durationSec: 5, anchorIds: [], prompt: '推门', title: '推门' }] })],
    ['外部助手改镜', () => canvasWriteSemanticInputSchema.parse({ operation: 'patch_shots', select: { kind: 'all' }, patch: { title: '推门' } })],
    ['起草时写在分镜那一段里', () => generationPlanInputSchema.parse({ operation: 'create', shots: [{ ...video, storyboard: { title: '推门' } }] })],
    ['改稿时写在分镜那一段里', () => patchStoryboardSubject(plan, 'shot-1', { storyboard: { title: '推门' } })],
    ['改稿时写在外面', () => patchStoryboardSubject(plan, 'shot-1', { title: '推门' })],
  ])('%s：当场说不收', (_name, write) => {
    expect(write).toThrowError(/title/)
  })

  it('同样的写法去掉镜名就收下（不是整条路都关了）', () => {
    expect(canvasWriteSemanticInputSchema.parse({ operation: 'propose_storyboard_plan', title: '雨夜', anchors: [], shots: [{ index: 1, durationSec: 5, anchorIds: [], prompt: '推门' }] })).toMatchObject({ shots: [{ prompt: '推门' }] })
    expect(generationPlanInputSchema.parse({ operation: 'create', shots: [{ ...video, storyboard: { sceneId: 's1' } }] })).toMatchObject({ shots: [{ storyboard: { sceneId: 's1' } }] })
    expect(patchStoryboardSubject(plan, 'shot-1', { storyboard: { sceneId: 's1' } })).toMatchObject({ sceneId: 's1', prompt: '推门' })
  })

  it('自己有入口的格子不从「分镜那一段」混进来', () => {
    for (const key of ['prompt', 'modelKey']) {
      expect(() => patchStoryboardSubject(plan, 'shot-1', { storyboard: { [key]: 'x' } })).toThrowError(new RegExp(key))
    }
  })

  it('规划师交来的方案：只有镜名这一格不收', () => {
    expect(Object.keys(planShotSchema.shape).filter((key) => !(key in authoredShotSchema.shape))).toEqual(['title'])
  })
})
