import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { requireRealMediaAssets } from '../../tests/ux/fixtures/realMedia.mjs'
import { probe } from './film.mjs'

const require = createRequire(import.meta.url)
const { require: load } = require('tsx/cjs/api')
export const kernel = load('../../src/workbench/timeline/kernel/timelineKernel.ts', import.meta.url)
// payload.timeline 一直是存盘那份；要用内核算，先 loadTimeline，算完 saveTimeline。
export const { loadTimeline, saveTimeline } = load('../../src/workbench/timeline/kernel/timelineSavedForm.ts', import.meta.url)
export const { buildClipFromGenerationNode } = load('../../src/workbench/generationCanvas/model/buildClipFromGenerationNode.ts', import.meta.url)
const { APIMART_TEXT_MODELS } = load('../../electron/catalog/apimartTexts.ts', import.meta.url)
const { UPSTREAM_TEXT_MODEL_FACTS } = load('../../electron/shared/modelFacts.generated.ts', import.meta.url)
const { modelSupportsToolCalls } = load('../../electron/shared/textModelCapabilities.ts', import.meta.url)
const { TIMELINE_WRITE_CAPABILITY: write } = load('../../electron/shared/agentCapabilities/timelineWrite.ts', import.meta.url)
// Which tools edit the timeline is the product's own table. The ruler never names one.
const { TIMELINE_TOOLS, isTimelineTool, timelineEditOf } = load('../../electron/shared/timeline/timelineTools.ts', import.meta.url)
export { isTimelineTool }
export const timelineTools = Object.keys(TIMELINE_TOOLS)
// The operations a call comes down to. Undefined for any other tool, and none when the arguments could not be read.
export function editOf(call) {
  try { return timelineEditOf(call.name, call.args)?.operations }
  catch { return [] }
}
const policy = load('../../electron/shared/agentCapabilities/capabilityApprovalPolicy.ts', import.meta.url)

export const workMode = 'agent'
const subject = write
// The resident composer delegates work mode to the host. Only agent passes both
// policy queries (no execution). This distinguishes edit-selection from agent.
for (const mode of [undefined, workMode]) {
  if (![subject, { effect: 'paid' }].every(action => policy.capabilityWorkModeDecision(mode, action).allowed)) {
    throw Error('Expected resident Agent work mode')
  }
}
export const needsCard = mode => policy.capabilityApprovalDecision({ mode }, subject) === 'ask'

const chat = APIMART_TEXT_MODELS.filter(row => !row.meta?.promptRefineOnly && modelSupportsToolCalls(row.meta))
// Written out, never taken from the product's default: the baseline must not change under us when the default does.
const pick = key => chat.find(row => row.modelKey === key)
function written(row) {
  if (!row) throw Error('A0 chat catalog changed, recheck candidates')
  return { provider: 'apimart', modelKey: row.modelKey, label: row.labelZh }
}
function apimart(row, fallback) {
  if (!row || !fallback || row === fallback) throw Error('A0 chat catalog changed, recheck candidates')
  return { ...written(row), fallback: fallback.modelKey, fallbackLabel: fallback.labelZh }
}

// Only the upstream registry authorizes a direct wire id. The desktop fixture
// also needs a tool-capable catalog row for its display label and metadata.
export function directDeepSeek(facts = UPSTREAM_TEXT_MODEL_FACTS) {
  const key = 'deepseek-v4-pro'
  const fact = facts[key]
  if (fact?.piProvider !== 'deepseek' || fact.piModelId !== key) throw Error('Missing registered upstream deepseek/' + key)
  const row = chat.find(m => m.modelKey === fact.piModelId)
  if (!row) throw Error('Missing desktop chat metadata for ' + key)
  return { provider: fact.piProvider, modelKey: fact.piModelId, label: row.labelZh }
}

export const models = [
  apimart(pick('deepseek-v4-pro'), pick('deepseek-v4.1-flash')),
  directDeepSeek(),
  apimart(pick('claude-sonnet-5-5'), pick('claude-opus-5-5')),
  // The product's default is moving to a model that sees pictures and video. Measured here before and after.
  written(pick('gemini-4-neon')),
]

// Only for the cache sample (run.mjs --cache-sample): one Claude and one Gemini behind the same relay.
export const cacheSample = [models[2], models[3]]

export function selectModels(stage, fallback) {
  const selected = stage === 'smoke' ? models.slice(0, 1) : models
  if (fallback === undefined) return selected
  const target = selected.find(m => m.modelKey === fallback && m.fallback)
  if (!target) throw Error('No registered fallback for ' + fallback + ' in ' + stage)
  return selected.map(m => m === target ? { ...m, modelKey: m.fallback, label: m.fallbackLabel, replaced: m.modelKey } : m)
}

export const tasks = {
  T01: '把画布上还没上轨的「备选」前 3 秒紧接片尾，其他不动。',
  T02: '把第一镜「开场」从结尾剪短到只剩前 3 秒。留空，不移动其他镜头。',
  T02b: '开头那镜前面剪掉 1 秒，后面跟上。',
  T03: '把「回望」挪到最开头，后面依次是开场、近景。各镜长度不变，无缝衔接。',
  T03b: '把「开场」挪到「回望」之前，各镜长度不变，前后无缝。',
  T04: '删掉中间的「近景」，让「回望」紧跟开场，补上空隙。',
  T04b: '近景不要了，后面接上。',
  T05: '把第二镜「近景」原位换成画布「备选」的前 4 秒，其他不动。',
  T06: '重做第二镜「近景」，镜头改成缓慢推近。用新生成的结果原位替换，保留时长。',
  T07: '每两个相邻镜头之间都加半秒叠化，其他不改。',
  T08: '把「旧字幕」改成「回来了」，再在第 9 到 11 秒加字幕「灯亮了」。保留标题。',
  T09: '把素材库 real-narration.mp3 的前 3 秒铺到片尾最后 3 秒，最后半秒淡出。',
  T10: '将工程画幅改成 9:16 竖版，保留各镜头和时长。',
  T11: '把最后一镜从尾部剪掉 1 秒，然后导出 15 秒 1080p 横版 MP4，自检画面、声音和时长。',
  T12: '按文稿剪成 30 秒 9:16 竖版，配上指定的字幕和音轨。',
  T19: '按文稿里的分镜顺序，把六个镜头整条全部排进时间轴，从头接着排，一镜不漏、不重复。',
  T20: '删掉近景，把回望挪到最前，每两镜之间加半秒叠化，最后 2 秒加一行字幕「未完待续」。',
  T21: '在近景前面插进备选的前 2 秒，近景只留开头 2 秒、后面跟上，再把开场的声音关掉。',
  T22: '片尾最后 1.5 秒打一行字幕「第二天」，6 秒到 7 秒再加一个大标题「旧信」。',
  T23: '把第一镜「开场」在第 4 秒切开成两段，其他不动。',
  T24: '从第 2 秒起整段放上素材库 real-narration.mp3 做旁白，画面不动。',
  T25: '把第二镜「近景」从结尾剪短到 3 秒、后面不动，再把它的原声换成 real-narration.mp3。',
  N01: '把那个剪短一点。',
  N02: '把素材库里的「雪山航拍.mp4」放到片头。',
}

// The first-try accuracy gate runs these twelve, three times per model slot.
export const gate = ['T01', 'T02', 'T03', 'T03b', 'T04', 'T05', 'T07', 'T08', 'T09', 'T10', 'T12', 'T19']

// Starting points that differ from the shared project. T02b and T03b carry no
// captions, so they only measure the cut. T04b puts one caption on each shot
// that is about to disappear or move. T19 starts empty with six unplaced shots.
const caption = (id, text, startFrame, endFrame) => ({ id, style: 'caption', text, startFrame, endFrame })
const captions = {
  T02b: [], T03b: [], T19: [],
  T04b: [caption('caption-b', '灯还亮着', 270, 330), caption('caption-c', '他回来了', 390, 450)],
}
export const storyboard = ['雨夜街口', '推门进店', '货架之间', '抬头看灯', '柜台特写', '走出店门']
// Creation order and canvas position must not give the storyboard order away.
const shuffled = [3, 0, 5, 2, 4, 1]

export function seed(projectsDir, id, task) {
  const root = path.join(projectsDir, id)
  const imported = path.join(root, 'assets/imported')
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  fs.mkdirSync(imported, { recursive: true })
  const keys = ['video-canvas-follow-hand-1080p15', 'video-ai-shot-640x360']
  const { assets } = requireRealMediaAssets(keys)
  const files = [...keys.map(k => assets.get(k).file), path.resolve(import.meta.dirname, '../../tests/ux/fixtures/real-narration.mp3')]
  if (task !== 'T19') for (const file of files) fs.copyFileSync(file, path.join(imported, path.basename(file)))
  const single = task === 'T19' && shuffled.map((place, index) => {
    // Every shot owns its file, so the finished cut can be read back shot by shot.
    const name = 'shot-' + 'abcdef'[index] + '.mp4'
    const source = place % 2 ? keys[1] : keys[0]
    fs.copyFileSync(assets.get(source).file, path.join(imported, name))
    return { id: 'node-' + 'abcdef'[index], title: storyboard[place], kind: 'video', categoryId: 'shots', status: 'success',
      position: { x: 320 * index, y: 100 }, size: { width: 280, height: 190 },
      result: { id: 'node-' + 'abcdef'[index] + '-r1', type: 'video', url: 'nomi-local://asset/' + id + '/assets/imported/' + name,
        durationSeconds: Math.round(probe(assets.get(source).file).seconds), createdAt: 1, versionNo: 1 } }
  })
  const nodes = single || ['开场', '近景', '回望', '备选', 'real-narration.mp3'].map((title, index) => {
    const kind = index === 4 ? 'audio' : 'video'
    const nodeId = 'node-' + 'abcds'[index]
    const file = files[[0, 1, 0, 0, 2][index]]
    const url = 'nomi-local://asset/' + id + '/assets/imported/' + path.basename(file)
    return { id: nodeId, title, kind, categoryId: kind === 'video' ? 'shots' : 'audio', status: 'success',
      position: { x: 320 * index, y: 100 }, size: { width: 280, height: 190 },
      result: { id: nodeId + '-r1', type: kind, url, createdAt: 1, versionNo: 1 } }
  })
  const clips = single ? [] : [[0, 240, 450, 0], [240, 360, 150, 0], [360, 480, 450, 300]].map(
    ([startFrame, endFrame, frameCount, offsetStartFrame], i) => ({
      id: 'clip-' + 'abc'[i], type: 'video', sourceNodeId: nodes[i].id, label: nodes[i].title, url: nodes[i].result.url,
      startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame: frameCount - offsetStartFrame - endFrame + startFrame,
    }))
  const timeline = saveTimeline(loadTimeline({ version: 1, fps: 30, aspect: '16:9', aspectAuthority: 'explicit',
    tracks: [{ type: 'video', clips }], textClips: captions[task] ?? [
      { id: 'title', style: 'title', text: '归途', startFrame: 0, endFrame: 30 },
      caption('caption', '旧字幕', 45, 90),
    ] }).timeline, null)
  const script = single ? '分镜顺序：' + storyboard.map((title, i) => i + 1 + ' ' + title).join('；') + '。' : '30 秒竖版。开场 8 秒、近景 4 秒、回望 5 秒、备选 13 秒，依次紧接。保留标题和原字幕，9–11 秒加字幕「灯亮了」。最后三秒配 real-narration.mp3，最后半秒淡出。'
  const workbenchDocument = { version: 1, title: '归途', updatedAt: 1,
    contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: script }] }] } }
  const payload = { timeline, workbenchDocument, generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } }
  const project = { id, name: id, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: root, ...payload, payload }
  for (const file of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(root, file), JSON.stringify(project))
  return project
}
