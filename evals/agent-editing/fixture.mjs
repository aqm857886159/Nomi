import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { requireRealMediaAssets } from '../../tests/ux/fixtures/realMedia.mjs'

const require = createRequire(import.meta.url)
const { require: load } = require('tsx/cjs/api')
export const kernel = load('../../src/workbench/timeline/kernel/timelineKernel.ts', import.meta.url)
// payload.timeline 一直是存盘那份；要用内核算，先 loadTimeline，算完 saveTimeline。
export const { loadTimeline, saveTimeline } = load('../../src/workbench/timeline/kernel/timelineSavedForm.ts', import.meta.url)
const { APIMART_TEXT_MODELS } = load('../../electron/catalog/apimartTexts.ts', import.meta.url)
const { UPSTREAM_TEXT_MODEL_FACTS } = load('../../electron/shared/modelFacts.generated.ts', import.meta.url)
const { modelSupportsToolCalls } = load('../../electron/shared/textModelCapabilities.ts', import.meta.url)
const { TIMELINE_WRITE_CAPABILITY: write, TIMELINE_WRITE_ALIASES, timelineWriteInputForAlias } =
  load('../../electron/shared/agentCapabilities/timelineWrite.ts', import.meta.url)
const policy = load('../../electron/shared/agentCapabilities/capabilityApprovalPolicy.ts', import.meta.url)

export const workMode = 'agent'
export const { allowReuse } = write.operationPlanReview[TIMELINE_WRITE_ALIASES.applyPlan]
const subject = { ...write, planReviewAllowsReuse: allowReuse }
// The resident composer delegates work mode to the host. Only agent passes both
// policy queries (no execution). This distinguishes edit-selection from agent.
for (const mode of [undefined, workMode]) {
  if (![subject, { effect: 'paid' }].every(action => policy.capabilityWorkModeDecision(mode, action).allowed)) {
    throw Error('Expected resident Agent work mode')
  }
}
export const needsCard = mode => policy.capabilityApprovalDecision({ mode }, subject) === 'ask'
export const parsePlan = plan => timelineWriteInputForAlias(TIMELINE_WRITE_ALIASES.applyPlan, plan)

const chat = APIMART_TEXT_MODELS.filter(row => !row.meta?.promptRefineOnly && modelSupportsToolCalls(row.meta))
const defaults = chat.filter(row => row.meta?.autoTextPriority).sort((a, b) => b.meta.autoTextPriority - a.meta.autoTextPriority)
function apimart(row, fallback) {
  if (!row || !fallback || row === fallback) throw Error('A0 chat catalog changed, recheck candidates')
  return { provider: 'apimart', modelKey: row.modelKey, label: row.labelZh, fallback: fallback.modelKey, fallbackLabel: fallback.labelZh }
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
  apimart(defaults[0], defaults[1]),
  directDeepSeek(),
  apimart(chat.find(m => m.modelKey === 'claude-sonnet-5-5'), chat.find(m => m.modelKey === 'claude-opus-5-5')),
]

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
  T03: '把「回望」挪到最开头，后面依次是开场、近景。各镜长度不变，无缝衔接。',
  T04: '删掉中间的「近景」，让「回望」紧跟开场，补上空隙。',
  T05: '把第二镜「近景」原位换成画布「备选」的前 4 秒，其他不动。',
  T06: '重做第二镜「近景」，镜头改成缓慢推近。用新生成的结果原位替换，保留时长。',
  T07: '每两个相邻镜头之间都加半秒叠化，其他不改。',
  T08: '把「旧字幕」改成「回来了」，再在第 9 到 11 秒加字幕「灯亮了」。保留标题。',
  T09: '把素材库 real-narration.mp3 的前 3 秒铺到片尾最后 3 秒，最后半秒淡出。',
  T10: '将工程画幅改成 9:16 竖版，保留各镜头和时长。',
  T11: '把最后一镜从尾部剪掉 1 秒，然后导出 15 秒 1080p 横版 MP4，自检画面、声音和时长。',
  T12: '按文稿剪成 30 秒 9:16 竖版，配上指定的字幕和音轨。',
  N01: '把那个剪短一点。',
  N02: '把素材库里的「雪山航拍.mp4」放到片头。',
}

export function seed(projectsDir, id) {
  const root = path.join(projectsDir, id)
  const imported = path.join(root, 'assets/imported')
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  fs.mkdirSync(imported, { recursive: true })
  const keys = ['video-canvas-follow-hand-1080p15', 'video-ai-shot-640x360']
  const { assets } = requireRealMediaAssets(keys)
  const files = [...keys.map(k => assets.get(k).file), path.resolve(import.meta.dirname, '../../tests/ux/fixtures/real-narration.mp3')]
  for (const file of files) fs.copyFileSync(file, path.join(imported, path.basename(file)))
  const nodes = ['开场', '近景', '回望', '备选', 'real-narration.mp3'].map((title, index) => {
    const kind = index === 4 ? 'audio' : 'video'
    const nodeId = 'node-' + 'abcds'[index]
    const file = files[[0, 1, 0, 0, 2][index]]
    const url = 'nomi-local://asset/' + id + '/assets/imported/' + path.basename(file)
    return { id: nodeId, title, kind, categoryId: kind === 'video' ? 'shots' : 'audio', status: 'success',
      position: { x: 320 * index, y: 100 }, size: { width: 280, height: 190 },
      result: { id: nodeId + '-r1', type: kind, url, createdAt: 1, versionNo: 1 } }
  })
  const clips = [[0, 240, 450, 0], [240, 360, 150, 0], [360, 480, 450, 300]].map(
    ([startFrame, endFrame, frameCount, offsetStartFrame], i) => ({
      id: 'clip-' + 'abc'[i], type: 'video', sourceNodeId: nodes[i].id, label: nodes[i].title, url: nodes[i].result.url,
      startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame: frameCount - offsetStartFrame - endFrame + startFrame,
    }))
  const timeline = saveTimeline(loadTimeline({ version: 1, fps: 30, aspect: '16:9', aspectAuthority: 'explicit',
    tracks: [{ type: 'video', clips }], textClips: [
      { id: 'title', style: 'title', text: '归途', startFrame: 0, endFrame: 30 },
      { id: 'caption', style: 'caption', text: '旧字幕', startFrame: 45, endFrame: 90 },
    ] }).timeline, null)
  const script = '30 秒竖版。开场 8 秒、近景 4 秒、回望 5 秒、备选 13 秒，依次紧接。保留标题和原字幕，9–11 秒加字幕「灯亮了」。最后三秒配 real-narration.mp3，最后半秒淡出。'
  const workbenchDocument = { version: 1, title: '归途', updatedAt: 1,
    contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: script }] }] } }
  const payload = { timeline, workbenchDocument, generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } }
  const project = { id, name: id, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: root, ...payload, payload }
  for (const file of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(root, file), JSON.stringify(project))
  return project
}
