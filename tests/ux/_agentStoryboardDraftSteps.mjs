// 「挂分镜技能，把约 13 镜的故事起草成带关键帧的图片 + 视频分镜」整条旅程的步骤本体，唯一一份。
// 真付费走查（agent-storyboard-draft-real.paid.mjs）与零花费演练（agent-storyboard-draft-real.rehearsal.walk.mjs）都只调它：
// 差别只在大脑（真付费是 App 里配好的真模型，演练是夹具里写好剧本的那个）。
//
// 为什么要它（2026-12-13 轨迹 a0065655）：分镜技能教 `storyboard.keyframe.modelKey` / 每镜 `modelId`，真模型面只收 `model`，
// 13 镜里 8 镜被拒、连错三次工具被收回。改完技能之后，只有真模型能证「它照新技能写，draft_shots 第一次就收」。
//
// 只起草、不生成：**从不点任何生成、不批任何付费卡**（花的只是对话模型的 token）；结尾核对供应商那边没收到媒体创建请求。
// 量四个数（读磁盘上的 lane 转录，不信面板文字）：
//   firstDraftAccepted    第一次 draft_shots 调用的结果不是错误（目标 true）
//   keyframeUnrecognized  任何一条工具结果里出现 unrecognized_keys / unknown_field 且路径落在 storyboard.keyframe（目标 0）
//   breakerTripped        连败熔断是否触发（目标 false）
//   turnSucceeded         回合落地、没有错误条、且最终有一次 draft_shots 被收下（目标 true）
// 再加三条「落到画布上」的判据（读画布状态与被收下那次的回执，不读面板文字；题面要求每镜都带关键帧，所以以画布上的视频节点为全集）：
//   keyframeLanded        每个视频镜都有一个首帧图（图片）节点，且有一条 first_frame 边连进它（目标 true）
//   modeNotDowngraded     被收下那稿的回执里，这些镜的方式都不是文生视频（目标 true）
//   anchorRefsVisible     J4a 看得见：被收下那稿里引用了锚的镜，视频节点的参考行（界面同一个投影函数 resolveReferenceSlots，
//                         不读面板文字）在生成前就列出这个锚；锚还没出图时那一格是「待出」（目标 true；没有任何镜引用锚时为 null，不判）
// J4b 用得上（出站请求里带锚的产物地址）要真执行，不在「只起草、不生成」这条旅程里：见 judgeAnchorOutbound 与
// agent-anchor-outbound.gauge.mjs（同一份判分、假供应商、不花钱）。判的是结果，用边还是 referenceBindings 不管。
// 没收下任何一稿 = 画布上没有视频节点 = 三条都判 false（不让「什么都没落」空过）。
import fs from 'node:fs'
import path from 'node:path'

import { require as tsxRequire } from 'tsx/cjs/api'
import { expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import {
  CANVAS_PANEL, COMPOSER_PERMISSION, COMPOSER_SKILL, ERROR_BAR, SKILL_POPOVER,
  chooseAssistantModel, openCanvas, permissionTier, sendCanvas, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'

export const SKILL_COMMAND = 'skill:workbench-storyboard-planner'
/** 13 镜、带关键帧；明说只起草不生成。每轮逐字相同。 */
export const STORYBOARD_ASK = [
  '把下面这个故事起草成 13 镜的分镜：每一镜都要有关键帧（先出首帧图片，再用它生成这一镜的视频），',
  '关键帧用图片模型、每镜视频用视频模型，模型都从模型清单里选。只起草，不要生成，不要点任何生成。',
  '故事：清晨的渔港，老渔夫独自解缆出海。云层压低，海面起雾，他在雾里撒网、收网，网里只有一只旧铁盒。',
  '他打开铁盒，里面是一张泛黄的合影。天色渐暗，他把照片压在胸口，驶回港口，灯塔亮起，女儿在岸边等他。',
].join('')
/** 熔断的固定句（electron/agentLane/laneToolInputBoundary.mts TURN_OVER_REASON 的开头）。 */
const BREAKER_MARK = /retries are used up|stop after failing repeatedly/i
/** 真拒收正文长这样：`shots.5.storyboard.keyframe.modelKey: no such field here; did you mean "model"?`（toolInputIssues.ts）。 */
const KEYFRAME_ISSUE = /storyboard\.keyframe\.\w+: no such field|(unrecognized_keys|unknown_field|Unrecognized key)[\s\S]{0,200}storyboard\.keyframe|storyboard\.keyframe[\s\S]{0,200}(unrecognized_keys|unknown_field|Unrecognized key)/i

const textOf = (message) => (Array.isArray(message.content) ? message.content : []).filter((part) => part?.type === 'text').map((part) => part.text).join('\n')

/** 从 lane 转录读 draft_shots 的调用与结果，按出现顺序。 */
export function readDraftTrace(projectRoot) {
  const calls = []
  const results = new Map()
  for (const session of readLaneTranscripts(projectRoot)) {
    for (const message of laneMessages(session)) {
      if (message.role === 'assistant' && Array.isArray(message.content)) {
        for (const part of message.content) if (part?.type === 'toolCall' && part.name === 'draft_shots') calls.push({ id: part.id, args: part.arguments })
      } else if (message.role === 'toolResult') {
        results.set(message.toolCallId, { isError: Boolean(message.isError), text: textOf(message), tool: message.toolName })
      }
    }
  }
  const allResults = [...results.values()]
  return { calls, results, allResults }
}

/** 纯判分：调用、结果 → 四个数。单独导出，演练与单测同一份。 */
export function scoreDraftTrace({ calls, results, allResults }, { turnLanded, errorBarShown }) {
  const draftResults = calls.map((call) => ({ call, result: results.get(call.id) })).filter((row) => row.result)
  const first = draftResults[0]
  const accepted = draftResults.filter((row) => !row.result.isError)
  const shotsInAccepted = accepted.length ? (accepted[0].call.args?.shots ?? []).length : 0
  return {
    draftCalls: calls.length,
    rejectedCalls: draftResults.length - accepted.length,
    firstDraftAccepted: Boolean(first && !first.result.isError),
    keyframeUnrecognized: draftResults.filter((row) => KEYFRAME_ISSUE.test(row.result.text)).length,
    breakerTripped: allResults.some((result) => BREAKER_MARK.test(result.text)),
    turnSucceeded: Boolean(turnLanded && !errorBarShown && accepted.length > 0),
    shotsInAcceptedDraft: shotsInAccepted,
  }
}

const { resolveReferenceSlots } = tsxRequire('../../src/workbench/generationCanvas/runner/referenceSlots.ts', import.meta.url)
const DOWNGRADED = /effectiveMode=t2v|文生视频/
const isAnchorRow = (shot) => shot?.role === 'anchor'

/**
 * 纯判分（落画布三条）：被收下那稿的调用参数 + 回执正文 + 画布快照 {nodes, edges}。单独导出，演练与单测同一份。
 * 画布读法与 storyboardPlan.ts 落点同口径：first_frame 边的 source 是图片节点、target 是视频节点。
 */
export function scoreCanvasLanding({ acceptedArgs, receiptText, canvas, resolveSlots = resolveReferenceSlots }) {
  const nodes = canvas?.nodes ?? []
  const edges = canvas?.edges ?? []
  const videos = nodes.filter((node) => node.kind === 'video')
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const shots = acceptedArgs?.shots ?? []
  const keyframeLanded = videos.length > 0 && videos.every((video) => edges.some((edge) => edge.mode === 'first_frame'
    && edge.target === video.id && byId.get(edge.source)?.kind === 'image'))
  const receiptLines = String(receiptText ?? '').split('\n').filter((line) => /^- Shot \d+ /.test(line))
  const modeNotDowngraded = videos.length > 0 && receiptLines.length > 0 && !receiptLines.some((line) => DOWNGRADED.test(line))
  // J4a：镜头写 anchorIds（宿主发号 anchor-N = 被收下那稿里第 N 个锚）；锚、视频节点都按标题对到画布。
  // 判的是目的（参考行里列出了这个锚），不是形状：参考行由 resolveReferenceSlots 现算，锚出图前是 pending-generation。
  const anchorRows = shots.filter(isAnchorRow)
  const anchoredShots = shots.filter((shot) => !isAnchorRow(shot) && (shot.storyboard?.anchorIds ?? []).length > 0)
  let anchorRefsVisible = null
  if (anchoredShots.length > 0) {
    anchorRefsVisible = videos.length > 0 && anchoredShots.every((shot) => {
      const video = videos.find((node) => node.title === shot.title)
      if (!video) return false
      const listed = new Set(resolveSlots(video, nodes, edges).flatMap((slot) => slot.fills)
        .filter((fill) => fill.origin?.type === 'edge' && (fill.status === 'resolved' || fill.status === 'pending-generation')).map((fill) => fill.origin.sourceNodeId))
      return shot.storyboard.anchorIds.every((anchorId) => {
        const anchorRow = anchorRows[Number(String(anchorId).replace(/^anchor-/, '')) - 1]
        const anchor = nodes.find((node) => node.title === anchorRow?.title && node.kind !== 'video')
        return Boolean(anchor && listed.has(anchor.id))
      })
    })
  }
  return { keyframeLanded, modeNotDowngraded, anchorRefsVisible,
    canvasVideoNodes: videos.length, canvasKeyframeImageNodes: nodes.filter((node) => node.kind === 'image' && node.meta?.storyboardKeyframe === true).length,
    canvasFirstFrameEdges: edges.filter((edge) => edge.mode === 'first_frame').length, canvasEdges: edges.length }
}

/**
 * J4b 用得上（纯判分）：假供应商执行之后，视频创建请求里带着锚的产物地址。
 * body = 夹具收到的视频创建请求体；producedUrls = 锚产物在出站时可能的地址（夹具上传回的地址、夹具图片地址）。
 * 判结果不判形状：请求体里任一图片参考键（image_urls / image_with_roles / 其余 *image*）里出现产物地址即可；
 * 没有任何参考、或带的地址不是锚的产物，都红。
 */
export function judgeAnchorOutbound({ body, producedUrls }) {
  if (!body) return { anchorProductSent: false, referenceUrls: [], problem: '没读到视频创建请求的请求体' }
  const urls = []
  const walkValue = (value) => {
    if (typeof value === 'string') { if (/^(https?:|data:|nomi-local:)/i.test(value)) urls.push(value) }
    else if (Array.isArray(value)) value.forEach(walkValue)
    else if (value && typeof value === 'object') Object.values(value).forEach(walkValue)
  }
  for (const [key, value] of Object.entries(body)) if (/image|reference|frame/i.test(key)) walkValue(value)
  const anchorProductSent = urls.some((url) => producedUrls.includes(url))
  return { anchorProductSent, referenceUrls: urls, problem: anchorProductSent ? null : (urls.length ? '请求带了参考但不是锚的产物地址' : '视频请求没有带任何参考图') }
}

export async function runStoryboardDraftJourney({ walk, brainLabel, mediaPosts }) {
  const { win } = await walk.start({ first: true })
  // 画布读数桥只在 localStorage 打标后暴露（生产永不暴露），打标后重载一次。
  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  const { projectRoot } = await walk.newProject()
  await openCanvas(win)
  await chooseAssistantModel(win, brainLabel(), CANVAS_PANEL)
  const panel = win.locator(CANVAS_PANEL)
  // 权限档选「请求批准」：就算模型越界调 generate，也只会摆付费卡、不会自己花钱；这条走查永远不点那张卡。
  await panel.locator(COMPOSER_PERMISSION).click()
  await panel.locator(permissionTier('request')).click()
  await panel.locator(COMPOSER_SKILL).click()
  const menu = panel.locator(SKILL_POPOVER)
  await menu.locator('[data-v4-control="skill-search"]').fill('workbench-storyboard')
  await menu.locator(`[data-v4-command="${SKILL_COMMAND}"]`).click()
  await expect(panel.locator('[data-v4-chip="skill"]'), '分镜技能挂上了').toBeVisible()
  await sendCanvas(win, STORYBOARD_ASK)
  let turnLanded = true
  try { await waitForV4TurnIdle(win, { panel: CANVAS_PANEL, doneTimeout: stationTimeout({ turns: 4 }) }) } catch { turnLanded = false }
  const errorBarShown = (await win.locator(`${CANVAS_PANEL} ${ERROR_BAR}`).count()) > 0
  await walk.snap('storyboard-draft-after-turn')
  const trace = readDraftTrace(projectRoot)
  const numbers = scoreDraftTrace(trace, { turnLanded, errorBarShown })
  const acceptedCall = trace.calls.find((call) => trace.results.get(call.id) && !trace.results.get(call.id).isError)
  const canvas = await win.evaluate(() => {
    const state = window.__nomiCanvasStore?.getState()
    return state ? { nodes: JSON.parse(JSON.stringify((state.nodes ?? []).map((node) => ({ id: node.id, kind: node.kind, title: node.title, meta: node.meta, result: node.result })))),
      edges: (state.edges ?? []).map((edge) => ({ id: edge.id, source: edge.source, target: edge.target, mode: edge.mode, order: edge.order })) } : null
  })
  Object.assign(numbers, scoreCanvasLanding({ acceptedArgs: acceptedCall?.args, receiptText: acceptedCall ? trace.results.get(acceptedCall.id).text : '', canvas }))
  if (!canvas) numbers.canvasReadFailed = true
  numbers.mediaCreateRequests = mediaPosts()
  walk.report.numbers = numbers
  walk.report.draftTrace = trace.calls.map((call) => ({ id: call.id, shots: (call.args?.shots ?? []).length,
    result: (trace.results.get(call.id)?.isError ? 'rejected' : 'accepted'), head: (trace.results.get(call.id)?.text ?? '').slice(0, 300) }))
  const out = path.join(walk.report.outputDir, 'storyboard-draft-real.json')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, `${JSON.stringify({ ask: STORYBOARD_ASK, numbers, draftTrace: walk.report.draftTrace }, null, 2)}\n`)
  console.log(`[storyboard-draft] ${JSON.stringify(numbers)}`)
  console.log(`[storyboard-draft] 结果：${out}`)
  return numbers
}
