import { describe, expect, it } from 'vitest'
import { storyboardPlanToCreateNodesArgs, type StoryboardPlan } from './storyboardPlan'
import { buildAgentModelEntries } from './availableModels'
import type { ModelOption } from '../../../config/models'
import { previewStoryboardPatchShots } from './storyboardPatchShots'
import { shotKindPatch, updateShotAt } from './storyboardPlanEdits'
import { buildModelEntryIndex, buildPlannedNodeMeta } from '../../../../electron/shared/canvas/plannedNodeMeta'

/**
 * 端到端（纯函数链）：整片默认 → 落画布参数 → **runner 真正读的那份 node.meta**。
 *
 * 为什么要单独钉这一段：`storyboardPlanToCreateNodesArgs` 只产出 `PlanCreatedNode.params`，
 * 真正发出去的是 `buildPlannedNodeMeta` 铺完档案默认、再按档案校验过的那份 meta。
 * 两段之间有一道「模型档案没有这个控件就丢掉」的闸——所以「节点参数里有 9:16」不等于
 * 「请求带着 9:16」。这一族 bug 的教训正是这个：显示成立不代表请求成立。
 *
 * 根因合同：docs/fixes/2026-09-12-storyboard-plan-defaults-passthrough.root-cause.json
 */
const entries = buildModelEntryIndex(
  buildAgentModelEntries([
    // GPT Image 2：档案声明 canonical `aspect_ratio`（`electron/shared/modelArchetypes/gptImage2.ts`）。
    { value: 'gpt-image-2', label: 'GPT Image 2', modelKey: 'gpt-image-2', vendor: 'kie', kind: 'image' },
    // 魔搭图像（Tongyi-MAI/Z-Image-Turbo）：档案只声明像素 `size`，**没有** aspect_ratio 控件。
    { value: 'Tongyi-MAI/Z-Image-Turbo', label: 'Z-Image Turbo (ModelScope)', modelKey: 'Tongyi-MAI/Z-Image-Turbo', vendor: 'modelscope', kind: 'image' },
  ] satisfies ModelOption[]),
)

const planOf = (modelKey: string, vendor: string): StoryboardPlan => ({
  title: 't',
  anchors: [],
  aspectRatio: '9:16',
  shots: [{ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: '镜一', modelKey, modelVendor: vendor }],
})

const requestMeta = (plan: StoryboardPlan): Record<string, unknown> | undefined => {
  const node = storyboardPlanToCreateNodesArgs(plan).nodes.find((candidate) => candidate.prompt === '镜一')!
  return buildPlannedNodeMeta(node, entries)
}

describe('整片默认 → runner 读的那份 meta', () => {
  it('档案声明了 aspect_ratio 的模型：整片画幅真的进了请求参数', () => {
    expect(requestMeta(planOf('gpt-image-2', 'kie'))?.aspect_ratio).toBe('9:16')
  })

  it.each([
    ['手动', (plan: StoryboardPlan) => updateShotAt(plan, 0, shotKindPatch(plan.shots[0], 'image'))],
    ['助手', (plan: StoryboardPlan) => previewStoryboardPatchShots(plan, { operation: 'patch_shots', select: { kind: 'all' }, patch: { shotKind: 'image' } }).nextPlan],
  ])('%s把视频镜头换成图片：清晰度、时长清掉，画幅还是片子的', (_way, toImage) => {
    const video = planOf('seedance-2-0', 'apimart')
    Object.assign(video.shots[0], { shotKind: 'video', durationSec: 5, params: { resolution: '720p' } })
    const image = toImage(video)
    expect(image.shots[0]).toMatchObject({ shotKind: 'image', params: undefined })
    const node = storyboardPlanToCreateNodesArgs(image, { defaultImageModelKey: 'gpt-image-2', defaultImageModelVendor: 'kie' }).nodes[0]
    expect(buildPlannedNodeMeta(node, entries)).toMatchObject({ modelKey: 'gpt-image-2', aspect_ratio: '9:16' })
  })

  it.each([
    ['手动', (plan: StoryboardPlan, kind: 'image' | 'video') => updateShotAt(plan, 0, shotKindPatch(plan.shots[0], kind))],
    ['助手', (plan: StoryboardPlan, kind: 'image' | 'video') => previewStoryboardPatchShots(plan, { operation: 'patch_shots', select: { kind: 'all' }, patch: { shotKind: kind } }).nextPlan],
  ])('%s把视频镜切到图片再切回，保留手改画面、过渡和已选首尾', (_way, changeKind) => {
    const video = planOf('seedance-2-0', 'apimart')
    const original = video.shots[0]
    original.shotKind = 'video'
    original.durationSec = 5
    original.frames = ['远景', '中景', '近景'].map((prompt, i) => ({
      id: `frame-${i + 1}`,
      source: { kind: 'generate', prompt },
    }))
    original.frameTransitions = [{ fromFrameId: 'frame-1', toFrameId: 'frame-2', prompt: '慢推' }]
    original.endpointChoice = { modelKey: 'seedance-2-0', modeId: 'first_last', frameIds: ['frame-1', 'frame-2'] }
    const image = changeKind(video, 'image')
    expect(image.shots[0]).toMatchObject({ shotKind: 'image', frames: original.frames })
    const restored = changeKind(image, 'video').shots[0]
    expect(restored).toMatchObject({
      shotKind: 'video',
      frames: original.frames,
      frameTransitions: original.frameTransitions,
      endpointChoice: original.endpointChoice,
    })
    expect(restored.inactiveFirstFrameDraft).toBeUndefined()
    expect(restored.modelKey).toBeUndefined()
  })

  it('行覆盖同样贯通到底', () => {
    const plan = planOf('gpt-image-2', 'kie')
    plan.shots[0].params = { aspect_ratio: '1:1' }
    expect(requestMeta(plan)?.aspect_ratio).toBe('1:1')
  })

  it('整片默认未定 → 请求参数回落档案默认（gpt-image-2 的 auto），不是我们编的值', () => {
    const plan = planOf('gpt-image-2', 'kie')
    delete plan.aspectRatio
    expect(requestMeta(plan)?.aspect_ratio).toBe('auto')
  })

  it('只有像素尺寸可选的模型（魔搭图像）：整片竖屏落到它的竖图，不多带一个它不认的键', () => {
    const meta = requestMeta(planOf('Tongyi-MAI/Z-Image-Turbo', 'modelscope'))
    expect(meta?.aspect_ratio).toBeUndefined()
    expect(meta?.size).toBe('720x1280')
  })
})
