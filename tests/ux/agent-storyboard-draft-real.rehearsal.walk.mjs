#!/usr/bin/env node
// 「挂分镜技能起草 13 镜」付费走查（agent-storyboard-draft-real.paid.mjs）的零额度演练：真 Electron、真 IPC、真 Agent lane，
// 大脑是夹具里写好剧本的那个，一分钱不花。与真付费走查共用同一份步骤和判分（_agentStoryboardDraftSteps.mjs）。
// 剧本大脑：第一步 list_models，第二步按**现行分镜技能教的字段名**（每镜 `model`，关键帧 `storyboard.keyframe.model`，值是完整名）
// 一次写 13 镜（后 8 镜带关键帧模型）。演练要求：第一次就收、关键帧无 unrecognized_keys、不触发熔断、回合成功、没有媒体创建请求。
// 它证的是「走查脚本走得通、读数读得出、判分判得对」，不证真模型自己会不会写对（那只有真付费能证）。
import { expect } from './_assert.mjs'
import { createRuntimeWalk, hasToolResult, toolNames } from './agent-runtime-walk-support.mjs'
import { runStoryboardDraftJourney } from './_agentStoryboardDraftSteps.mjs'

const IMAGE_MODEL = 'gpt-image-2@apimart'
const VIDEO_MODEL = 'doubao-seedance-2.0@apimart'
const SHOT_COUNT = 13

const walk = await createRuntimeWalk('agent-storyboard-draft-rehearsal', { generationProvider: 'apimart' })
walk.fixture.respond({
  label: 'rehearsal brain · storyboard draft (13 shots, keyframes on shots 6-13)',
  match: body => toolNames(body).includes('draft_shots'),
  reply: body => {
    if (!hasToolResult(body, 'sb-list')) return { type: 'tool', id: 'sb-list', name: 'list_models', args: { kind: 'video' } }
    if (!hasToolResult(body, 'sb-draft')) {
      return { type: 'tool', id: 'sb-draft', name: 'draft_shots', args: {
        newPlan: true,
        shots: Array.from({ length: SHOT_COUNT }, (_, index) => ({
          title: `镜头 ${index + 1}`, prompt: `渔港故事第 ${index + 1} 镜：雾里的老渔夫`, taskKind: 'text_to_video',
          durationSec: 4, aspectRatio: '16:9', model: VIDEO_MODEL,
          storyboard: { keyframe: { enabled: true, prompt: `第 ${index + 1} 镜的首帧：雾里的渔港`, ...(index >= 5 ? { model: IMAGE_MODEL } : {}) } },
        })),
      } }
    }
    return { type: 'text', text: '13 镜分镜已起草好，未生成。' }
  },
})
let failure
try {
  const numbers = await runStoryboardDraftJourney({ walk, brainLabel: () => 'Fixture 文本', mediaPosts: () => walk.fixture.images.length + walk.fixture.videos.length })
  expect(numbers, '演练：第一次就收、关键帧无 unrecognized_keys、不触发熔断、回合成功、没有媒体创建请求').toMatchObject({
    draftCalls: 1, rejectedCalls: 0, firstDraftAccepted: true, keyframeUnrecognized: 0, breakerTripped: false,
    turnSucceeded: true, shotsInAcceptedDraft: SHOT_COUNT, mediaCreateRequests: 0,
  })
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure, { unscriptedFixture: true }) }
