#!/usr/bin/env node
// 真模型数字 · 「挂分镜技能，真模型起草 13 镜（图片关键帧 + 视频）分镜，draft_shots 第一次就收吗」
//
//   pnpm build && NOMI_SPEND_OK=1 node tests/ux/agent-storyboard-draft-real.paid.mjs
//
// 先跑零花费演练 agent-storyboard-draft-real.rehearsal.walk.mjs（同一份步骤，夹具大脑），过了再跑这条。
// 只花对话模型的 token：图片 / 视频模型只是被授权「出现在模型清单里」，**从不点任何生成、不批任何付费卡**，
// 收尾核对网络闸账本里没有发往供应商的图片 / 视频创建请求。步骤与判分见 _agentStoryboardDraftSteps.mjs。
// 量：firstDraftAccepted / keyframeUnrecognized / breakerTripped / turnSucceeded（模型没做到是量到的数，不判红；
// 量具自己出错或真发出了媒体创建请求才判红）。结果 json 在 .tmp/…/storyboard-draft-real.json。
import { BRAIN, VIDEO } from './_agentVideoPaid.mjs'
import { openPaidWalk } from './_paidRun.mjs'
import { runStoryboardDraftJourney } from './_agentStoryboardDraftSteps.mjs'

const IMAGE = { vendorKey: 'apimart', modelKey: 'gpt-image-2' }
const paid = await openPaidWalk('agent-storyboard-draft-real.paid.mjs', 'agent-storyboard-draft-real', [BRAIN, IMAGE, VIDEO], {
  recordAllowedBodies: true,
})
let failure
try {
  const numbers = await runStoryboardDraftJourney({
    walk: paid.walk,
    brainLabel: () => paid.label(BRAIN.vendorKey, BRAIN.modelKey),
    mediaPosts: () => paid.readAllowedRequests().filter((row) => row.method === 'POST' && /images|videos|generations|tasks/.test(row.url ?? row.path ?? '')).length,
  })
  if (numbers.mediaCreateRequests > 0) throw new Error('只起草的走查不许发出任何图片 / 视频创建请求')
} catch (error) { failure = error; process.exitCode = 1 }
finally { await paid.finish(failure) }
