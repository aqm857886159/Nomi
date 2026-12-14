#!/usr/bin/env node
// 量具第二场（零花费）：「真模型今天的写法」——13 镜都写 图生视频 + 开关键帧，前 3 镜再引用宿主编号的锚（anchor-N）。
// 与 agent-storyboard-draft-real.rehearsal.walk.mjs 共用同一份步骤本体 _agentStoryboardDraftSteps.mjs，只换大脑剧本。
// 它证的是量具判得出「第一稿被收下 + 每镜真有首帧图并连进视频 + 方式没被降成文生视频 + 锚边落了」，不证真模型会不会写。
// 今天（实现 PR 合入前）应红：见 PR 说明。故意不叫 *.walk.mjs / *.rehearsal.walk.mjs，免得夜间走查与演练批抓到一条必红的东西；
// 第 2 段实现 PR 把它转绿后，同一提交把文件名改成 agent-storyboard-draft-keyframe-i2v.rehearsal.walk.mjs 进夜间批。
// 剧本变体由环境变量 NOMI_GAUGE_VARIANT 选：
//   i2v（默认）          13 镜图生视频 + 关键帧，前 3 镜再引用锚——今天的真模型写法；今天被整批拒（J1 红）；
//   i2v-anchored        同上但 13 镜都引用锚——今天能被收下（探针二的形状），收下后 J2 / J3 / J4 红；
//   t2v                 反例：全部降成文生视频、关键帧照开——量具必须同样红（J2 / J3）。
import { expect } from './_assert.mjs'
import { createRuntimeWalk, hasToolResult, toolNames } from './agent-runtime-walk-support.mjs'
import { runStoryboardDraftJourney } from './_agentStoryboardDraftSteps.mjs'

const IMAGE_MODEL = 'gpt-image-2@apimart'
const VIDEO_MODEL = 'doubao-seedance-2.0@apimart'
const SHOT_COUNT = 13
const VARIANT = ['t2v', 'i2v-anchored'].includes(process.env.NOMI_GAUGE_VARIANT) ? process.env.NOMI_GAUGE_VARIANT : 'i2v'
const IS_I2V = VARIANT !== 't2v'

const anchors = ['老渔夫', '少年', '渔港', '小船', '雾'].map((title, index) => ({
  role: 'anchor', title, prompt: `${title}的设定图`, taskKind: 'text_to_image', model: IMAGE_MODEL,
  storyboard: { kind: index < 2 ? 'character' : index === 4 ? 'style' : 'scene' },
}))
const shots = Array.from({ length: SHOT_COUNT }, (_, index) => ({
  title: `镜头 ${index + 1}`, prompt: `渔港故事第 ${index + 1} 镜：雾里的老渔夫，缓推`,
  taskKind: IS_I2V ? 'image_to_video' : 'text_to_video', durationSec: 5, aspectRatio: '16:9', model: VIDEO_MODEL,
  ...(IS_I2V ? { modeId: 'i2v' } : {}),
  storyboard: { ...(IS_I2V && (index < 3 || VARIANT === 'i2v-anchored') ? { anchorIds: ['anchor-1', 'anchor-3'] } : {}),
    keyframe: { enabled: true, prompt: `第 ${index + 1} 镜的首帧：雾里的渔港`, model: IMAGE_MODEL } },
}))

const walk = await createRuntimeWalk('agent-storyboard-draft-keyframe-i2v-gauge', { generationProvider: 'apimart' })
walk.fixture.respond({
  label: `gauge brain · ${VARIANT} + keyframe (+ anchors)`,
  match: body => toolNames(body).includes('draft_shots'),
  reply: body => {
    if (!hasToolResult(body, 'sb-list')) return { type: 'tool', id: 'sb-list', name: 'list_models', args: { kind: 'video' } }
    // 只交一稿：被拒就停在被拒（不替模型降级、不重试），J1 如实红。
    if (!hasToolResult(body, 'sb-draft')) return { type: 'tool', id: 'sb-draft', name: 'draft_shots', args: { newPlan: true, shots: [...anchors, ...shots] } }
    return { type: 'text', text: '13 镜分镜已起草好，未生成。' }
  },
})
let failure
try {
  const numbers = await runStoryboardDraftJourney({ walk, brainLabel: () => 'Fixture 文本', mediaPosts: () => walk.fixture.images.length + walk.fixture.videos.length })
  expect(numbers, '量具：第一稿被收下、每镜首帧图与 first_frame 边落画布、方式不降级、锚在参考行里看得见、没有媒体创建请求').toMatchObject({
    firstDraftAccepted: true, turnSucceeded: true, keyframeLanded: true, modeNotDowngraded: true, anchorRefsVisible: true, mediaCreateRequests: 0,
  })
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure, { unscriptedFixture: true }) }
