// 画布规模基准（tests/perf/canvas-scale-bench.mjs）的「工作台」场景：卡顿场景表（tests/perf/scenarios/）里
// 不是「一个手势在 N 个节点上的帧间隔」的那几类——点一下到界面到位（response）、长文打字、时间轴、
// 以及「后台在忙时操作画布」。共用同一份夹具、同一个启动器、同一个帧探针（startWindow / stopWindow），
// 不另起 harness（P0：Playwright + CDP + PerformanceObserver，不自写剖析器）。
//
// 每个场景返回 { raw, responseMs?, ... }：raw 是帧探针在被测那一段的读数（帧间隔、长任务、DOM 变动），
// responseMs 是「操作 → 界面到位再过两帧」（见 responseTimer.mjs）。准备动作不进窗口。
//
// 需要后台负载的两条（生成中 / Agent 流式）由 launchExtras 在起 App 之前把本机假供应商装进隔离设置目录：
// 零花费、零外网（主进程网络闸 walkthrough-network-guard 只放行本机）。
// D2 付费卡的两条（卡上指向元素 ↔ 画布节点）用同一台本机假 Agent：起草器和走查是同一个（_spendCardWalk.createPresenter），
// 卡摆出来就一直开着——没人按「生成」，零花费。
import { buildVideoPresentationProbeScript, summarizeVideoProbeResult } from './previewCutOracle.mjs'
import { FIRST_FILM_SCENARIOS, firstFilm } from './firstFilm.mjs'
import { timelineTrimHistory } from './timelineTrimHistory.mjs'
import { seedLongTimeline, TIMELINE_LONG_SCENARIOS, timelineLong } from './timelineLong.mjs'
import { generationIdle, prepareGenerationIdle } from './generationIdleScenario.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { armResponse, takeResponse } from './responseTimer.mjs'
import { findCanvasBlankPoint, revealArrivals } from '../../ux/_canvasHit.mjs'
import { addCanvasNode, canvasAddBar, canvasFitViewButton, collapseAgentPanel, ensureAgentPanelOpen, openModelSettings, revealCanvasDock } from '../../ux/_shell.mjs'
import { uiText } from '../../ux/full-walk/invariants.mjs'

// 两档共用相同的按键序列和量具。正文长度按文本节点计，不计段落分隔符。
export const DOCUMENT_TYPING_SIZES = Object.freeze({
  'document-typing': { paragraphs: 400 },
  'document-100k-typing': { paragraphs: 2000, charsPerParagraph: 50 },
})

/** 本模块提供的场景名（canvas-scale-bench 的 --scenarios 可选值的一部分）。 */
export const WORKBENCH_SCENARIOS = Object.freeze([
  'select-composer',
  'select-shot-table',
  'shot-table-row-height',
  'create-node-burst',
  'import-drop-45',
  'switch-stages',
  'switch-canvas-list',
  'list-queue-settle',
  ...Object.keys(DOCUMENT_TYPING_SIZES),
  'creation-toolbar-resize',
  'text-node-typing',
  'text-node-typing-while-writing',
  'creation-ai-rewrite-result',
  'timeline-play',
  'preview-select-clip',
  'preview-play-switch-card',
  'preview-version-look',
  'timeline-scrub',
  'timeline-trim-history',
  ...TIMELINE_LONG_SCENARIOS,
  'pan-while-generating',
  'generation-idle',
  'pan-while-agent-streaming',
  'library-skill-open',
  'library-prompt-open',
  'library-prompt-scroll',
  'library-prompt-search',
  'pointer-hover-focus',
  'spend-card-node-edit-refresh',
  'spend-rows-expand-hover-40',
  'chat-send-visible-10',
  'chat-send-visible',
  'chat-send-visible-50-tools',
  'chat-send-visible-1000',
  'chat-scroll-500',
  'chat-scroll-500-cpu4x',
  'window-narrow-drag',
  'topbar-yield-resize',
  'onboarding-connect-open',
  ...FIRST_FILM_SCENARIOS,
])

const sleep = (page, ms) => page.waitForTimeout(ms)
const round = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null)
const quantile = (values, q) => {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b)
  if (!sorted.length) return null
  return round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))])
}
const GENERATING_NODES = 6
const TYPING_TEXT = 'the rain keeps falling on the night street'
// 画布文本节点打字：一张写了 60 段（约 3000 字）的文本节点，和规模夹具里的媒体节点同画布。
const TEXT_NODE_ID = 'perf-text-node'
const TEXT_NODE_PARAGRAPHS = 60
// 「模型同时在写」：每 20ms 来一批 4 个字（每秒 50 批），够写半分钟，打完字之前写不完。
const TEXT_NODE_WRITING = Object.freeze({ type: 'stream', text: '她把票翻到背面，上面多出一行没见过的字。\n\n'.repeat(280), chunkChars: 4, intervalMs: 20 })
// 写作区 AI 编辑场景：2000 段文稿，选中 180 段（约 8000 字）。
const REWRITE_DOCUMENT_PARAGRAPHS = 2000
const REWRITE_SELECTED_PARAGRAPHS = 180
const STREAM_TEXT = '镜头缓缓推进，雨夜的街道上霓虹倒映在积水里，主角撑伞穿过人群。'.repeat(40)
// D2 付费卡：最坏规模一张卡 12 个指向元素（组指向 5 个起折叠，展开后全露）。
const SPEND_CARD_SCENARIOS = new Set(['pointer-hover-focus', 'spend-card-node-edit-refresh', 'spend-rows-expand-hover-40'])
const SPEND_CARD_SHOTS = 12
// 付费确认拆开（设计卡 docs/plan/2026-11-15-spend-ask-split.md ★7）：宿主一次出价的上限 40 镜（generationPlanSchemas 的 .max(40)）。
const SPEND_ROWS_MAX_SHOTS = 40
const SPEND_CARD_CANDIDATE = 'doubao-seedance-2.0@apimart'
// Agent 对话（设计卡 docs/plan/2026-11-09-agent-conversation-stick-to-bottom.md ★7）：历史条数 = 起 App 前塞进项目的旧版对话条数
// （用户 / 回答交替；走旧版迁移那条真路径进当前对话，不另造会话格式）。mixed = 回答里混 Markdown 标题、列表、代码块。
const CHAT_SCENARIOS = Object.freeze({
  'chat-send-visible-10': { items: 10, mixed: false },
  'chat-send-visible': { items: 100, mixed: false },
  'chat-send-visible-50-tools': { turns: 50, withTools: true },
  'chat-send-visible-1000': { items: 1000, mixed: false },
  'chat-scroll-500': { items: 500, mixed: true },
  'chat-scroll-500-cpu4x': { items: 500, mixed: true, cpuThrottle: 4 },
})
const CHAT_PANEL = '[data-agent-resident="true"][data-agent-panel="true"][data-agent-surface="creation"]'
const CHAT_REPLY = '收到，下一镜从窗边的红色杯子推到人物的手。'
const CHAT_SCROLL_MS = 5000

// ——— 起 App 之前：夹具补料 / 假供应商 ————————————————————————————————————————

/**
 * 场景需要的额外启动条件。返回 { launch: launchNomiApp 的额外选项, close(): 收尾 }。
 * fixture 是 createCanvasPerformanceFixture 的返回；root 是本次（规模 × 场景）独占的临时目录。
 */
export async function prepareWorkbenchLaunch(scenario, { fixture, root, repoRoot }) {
  if (scenario === 'generation-idle') return prepareGenerationIdle({ fixture, root, repoRoot })
  if (DOCUMENT_TYPING_SIZES[scenario]) {
    const { paragraphs, charsPerParagraph } = DOCUMENT_TYPING_SIZES[scenario]
    seedLongDocument(fixture, paragraphs, charsPerParagraph)
    return { launch: {}, close: async () => {} }
  }
  if (TIMELINE_LONG_SCENARIOS.includes(scenario)) {
    seedLongTimeline(fixture)
    return { launch: {}, close: async () => {} }
  }
  if (scenario === 'text-node-typing') {
    seedTextNode(fixture)
    return { launch: {}, close: async () => {} }
  }
  if (scenario === 'text-node-typing-while-writing') {
    seedTextNode(fixture)
    const settingsDir = path.join(root, 'settings')
    fs.mkdirSync(settingsDir, { recursive: true })
    const guard = { mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')], env: { NOMI_TEST_NETWORK_GUARD: '1' } }
    return prepareAgentLaunch({ settingsDir, guard, repoRoot, label: 'perf text node', reply: TEXT_NODE_WRITING })
  }
  if (scenario === 'creation-ai-rewrite-result') {
    seedLongDocument(fixture, REWRITE_DOCUMENT_PARAGRAPHS)
    return { launch: {}, close: async () => {} }
  }
  if (scenario.startsWith('library-') || scenario === 'onboarding-connect-open') {
    // 技能库 / 提示词库（设计卡 docs/plan/2026-10-23-skill-prompt-library-layout.md ★7）与 T-5 连接 APIMart 大页：
    // 零外网（网络闸只放行本机，远端示例媒体照样「发出去」、被闸拦下，媒体请求数照数）；提示词场景把公开库撑到最坏规模（5 个来源 × 280 = 1400 条）。
    const settingsDir = path.join(root, 'settings')
    fs.mkdirSync(settingsDir, { recursive: true })
    const publicPrompts = scenario.startsWith('library-prompt') ? seedPublicPromptCache(settingsDir, repoRoot) : 0
    return {
      launch: { settingsDir, mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')], env: { NOMI_TEST_NETWORK_GUARD: '1' } },
      publicPrompts,
      close: async () => {},
    }
  }
  if (SPEND_CARD_SCENARIOS.has(scenario)) return prepareSpendCardLaunch({ root, repoRoot })
  if (scenario === 'pan-while-generating' || scenario === 'pan-while-agent-streaming') {
    const settingsDir = path.join(root, 'settings')
    fs.mkdirSync(settingsDir, { recursive: true })
    const guard = {
      mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')],
      env: { NOMI_TEST_NETWORK_GUARD: '1' },
    }
    if (scenario === 'pan-while-generating') {
      const { createProcessFixture } = await import('../../ux/process-feedback-real-fixture.mjs')
      const provider = await createProcessFixture(repoRoot, settingsDir)
      return { launch: { settingsDir, ...guard }, provider, close: () => provider.close() }
    }
    // 常驻应答：每一句都回一段慢慢吐的长正文。1240 字，一帧 12 字，平移那条 40ms 一帧，约 4 秒吐完。
    return prepareAgentLaunch({ settingsDir, guard, repoRoot, label: 'perf stream', reply: { type: 'stream', text: STREAM_TEXT, chunkChars: 12, intervalMs: 40 } })
  }
  if (CHAT_SCENARIOS[scenario]) {
    if (CHAT_SCENARIOS[scenario].withTools) await seedToolHeavyConversation(fixture, CHAT_SCENARIOS[scenario].turns)
    else seedLegacyConversation(fixture, CHAT_SCENARIOS[scenario])
    const settingsDir = path.join(root, 'settings')
    fs.mkdirSync(settingsDir, { recursive: true })
    const guard = { mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')], env: { NOMI_TEST_NETWORK_GUARD: '1' } }
    return prepareAgentLaunch({ settingsDir, guard, repoRoot, label: 'perf chat', reply: { type: 'text', text: CHAT_REPLY } })
  }
  return { launch: {}, close: async () => {} }
}

/** 本机假 Agent 模型 + 选好它：每一句都按 reply 回。零花费、零外网。 */
async function prepareAgentLaunch({ settingsDir, guard, repoRoot, label, reply }) {
  const { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL, FIXTURE_VENDOR } = await import('../../ux/agent-runtime-fixture.mjs')
  const provider = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir })
  provider.respond({ label, match: () => true, reply })
  return {
    launch: {
      settingsDir,
      ...guard,
      initialLocalStorage: { 'nomi.assistantModel': JSON.stringify({ vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_TEXT_MODEL }) },
    },
    provider,
    close: () => provider.close(),
  }
}

/**
 * 给夹具项目塞一段旧版本留下的长对话（`.nomi/agent-session.json`，旧版真格式，和旧版迁移走查同一种）：
 * 打开项目时产品自己的迁移把它导进当前对话。条目是用户 / 回答交替；mixed 时回答里轮换标题、列表、代码块。
 */
/**
 * 50 轮含工具入参与大段 JSON 工具结果的长对话：直接经 pi 自己的 SessionManager v3 写进 `.nomi/agent-sessions/--nomi-lane-main--/`，
 * 与生产落盘字节同构，不走旧版迁移，避免把冷迁移时间算进启动等待。
 */
async function seedToolHeavyConversation(fixture, turns) {
  const nomi = path.join(fixture.projectRoot, '.nomi')
  const sessionsRoot = path.join(nomi, 'agent-sessions')
  const laneDir = path.join(sessionsRoot, '--nomi-lane-main--')
  fs.rmSync(sessionsRoot, { recursive: true, force: true })
  fs.rmSync(path.join(nomi, 'agent-session.json'), { force: true })
  fs.rmSync(path.join(nomi, 'agent-workspace.json'), { force: true })
  fs.mkdirSync(laneDir, { recursive: true, mode: 0o700 })
  const { SessionManager } = await import('@earendil-works/pi-coding-agent')
  const manager = SessionManager.create('/nomi-lane/main', laneDir)
  const sessionFile = manager.getSessionFile()
  fs.writeFileSync(sessionFile, `${JSON.stringify(manager.getHeader())}\n`, { mode: 0o600 })
  manager.setSessionFile(sessionFile)
  const usage = { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, totalTokens: 150, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
  let ts = Date.now() - turns * 4000
  for (let turn = 1; turn <= turns; turn += 1) {
    const toolCallId = `perf-tool-${turn}`
    const bigResult = JSON.stringify({
      operation: 'look_at_canvas',
      turn,
      nodes: Array.from({ length: 18 }, (_, i) => ({
        id: `shot-${turn}-${i + 1}`,
        title: `第 ${turn} 场 镜 ${i + 1}`,
        kind: i % 2 === 0 ? 'image' : 'video',
        status: 'success',
        prompt: `雨夜旧街口霓虹倒映在积水里，人物缓步穿过人群，胶片颗粒质感（第 ${turn} 轮第 ${i + 1} 镜）。`,
      })),
    })
    manager.appendMessage({ role: 'user', content: `第 ${turn} 轮：检查当前画布分镜并补写第 ${turn} 镜提示词。`, timestamp: (ts += 1000) })
    manager.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: toolCallId, name: 'look_at_canvas', arguments: {} }], api: 'openai-completions', provider: 'fixture', model: 'fixture', stopReason: 'toolUse', usage, timestamp: (ts += 1000) })
    manager.appendMessage({ role: 'toolResult', toolCallId, toolName: 'look_at_canvas', content: [{ type: 'text', text: bigResult }], isError: false, timestamp: (ts += 1000) })
    manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: `第 ${turn} 镜已完成核对：画幅 16:9，运镜缓推。` }], api: 'openai-completions', provider: 'fixture', model: 'fixture', stopReason: 'stop', usage, timestamp: (ts += 1000) })
  }
  fs.chmodSync(sessionFile, 0o600)
}

function seedLegacyConversation(fixture, { items, mixed }) {
  const nomi = path.join(fixture.projectRoot, '.nomi')
  fs.rmSync(path.join(nomi, 'agent-sessions'), { recursive: true, force: true })
  fs.rmSync(path.join(nomi, 'agent-workspace.json'), { force: true })
  const answer = (index) => {
    const plain = `第 ${index} 镜：雨夜的街道上霓虹倒映在积水里，主角撑伞穿过人群，镜头从背后跟上。`
    if (!mixed) return plain
    if (index % 3 === 0) return `### 第 ${index} 镜\n\n- 景别：中景\n- 运镜：缓推\n- **情绪**：克制\n\n${plain}`
    if (index % 3 === 1) return `${plain}\n\n\`\`\`json\n{ "shot": ${index}, "lens": "35mm", "move": "dolly-in", "seconds": 4 }\n\`\`\``
    return `${plain}\n\n1. 先拍空镜\n2. 再拍人物入画\n3. 最后给手部特写`
  }
  const conversation = Array.from({ length: items }, (_, index) => index % 2 === 0
    ? { role: 'user', content: `第 ${index / 2 + 1} 个问题：下一镜怎么拍？` }
    : { role: 'assistant', content: answer((index + 1) / 2) })
  fs.writeFileSync(path.join(nomi, 'agent-session.json'), JSON.stringify({ sessions: { legacy: conversation } }))
}

/**
 * 付费卡那两条：卡要和用户手上的一样——镜头用内置目录里的真模型（Seedance 2.0 文生视频：比例 / 时长 / 清晰度都在节点上，
 * 卡上的摘要读得出来）；回环夹具那台图片模型只有像素尺寸（像素串不是比例，摘要里本来就没有它，改它摘要不变）。
 * 和走查同一套（createRuntimeWalk 的 apimart 档）：目录里装内置 apimart，钥匙按这次的 userData 加密，供应商地址经
 * NOMI_E2E_PRODUCTION_FIXTURE 那个只认本机的口子指到夹具，公网出口由网络闸改指本机。Agent 的文本大脑仍是回环夹具。
 * 卡上的「生成」没人按：零生成请求、零花费。
 */
async function prepareSpendCardLaunch({ root, repoRoot }) {
  const settingsDir = path.join(root, 'settings')
  const userDataDir = path.join(root, 'user-data')
  fs.mkdirSync(settingsDir, { recursive: true })
  const { createAgentRuntimeFixture, FIXTURE_APIMART_API_KEY, FIXTURE_TEXT_MODEL, FIXTURE_VENDOR } = await import('../../ux/agent-runtime-fixture.mjs')
  // 开发构建的 safeStorage 身份 = package.json 的 app 名 `nomi`（量具起的是开发 Electron）。
  const provider = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir, generationProvider: 'apimart', userDataDir, appName: 'nomi' })
  return {
    launch: {
      settingsDir,
      userDataDir,
      mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')],
      env: {
        NOMI_TEST_NETWORK_GUARD: '1',
        NOMI_TEST_NETWORK_REDIRECTS: JSON.stringify([{ from: 'https://api.apimart.ai', to: provider.baseURL }]),
        NOMI_E2E_PRODUCTION_FIXTURE: '1',
        NOMI_E2E_FIXTURE_BASE_URL: provider.baseURL,
        NOMI_E2E_FIXTURE_API_KEY: FIXTURE_APIMART_API_KEY,
      },
      initialLocalStorage: { 'nomi.assistantModel': JSON.stringify({ vendorKey: FIXTURE_VENDOR, modelKey: FIXTURE_TEXT_MODEL }) },
    },
    provider,
    close: () => provider.close(),
  }
}

/** 给打字和 AI 编辑场景设定当前文稿。 */
function seedLongDocument(fixture, paragraphCount, charsPerParagraph) {
  const manifest = path.join(fixture.projectRoot, '.nomi', 'project.json')
  const record = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  const paragraph = (index) => {
    const sentence = `第 ${index + 1} 段：夜里的街道，雨一直在下，霓虹灯在积水里碎成一片一片，她没有回头，伞沿压得很低。`
    const text = charsPerParagraph ? (sentence + '她继续向前走。').slice(0, charsPerParagraph) : sentence
    return { type: 'paragraph', content: [{ type: 'text', text }] }
  }
  const document = {
    id: 'perf-long-document', version: 1, title: 'Long document', updatedAt: Date.now(),
    contentJson: { type: 'doc', content: Array.from({ length: paragraphCount }, (_, index) => paragraph(index)) },
  }
  record.payload = { ...record.payload, workbenchDocuments: [document], activeDocumentId: document.id }
  fs.writeFileSync(manifest, JSON.stringify(record, null, 1))
}

/** 给夹具画布加一张长文本节点（约 3000 字），放在网格左侧：「画布文本节点里打字」量的就是它。 */
function seedTextNode(fixture) {
  const manifest = path.join(fixture.projectRoot, '.nomi', 'project.json')
  const record = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  const paragraph = (index) => ({ type: 'paragraph', content: [{ type: 'text', text: `第 ${index + 1} 行：雨夜站台，她回头看了一眼，列车进站的灯扫过积水。` }] })
  const canvas = record.payload.generationCanvas
  const node = {
    id: TEXT_NODE_ID, kind: 'text', categoryId: 'shots', title: 'Perf text', status: 'idle',
    position: { x: -460, y: 80 }, exactPosition: true, size: { width: 360, height: 480 },
    references: [], history: [], runs: [], meta: { userResized: true },
    contentJson: { type: 'doc', content: Array.from({ length: TEXT_NODE_PARAGRAPHS }, (_, index) => paragraph(index)) },
  }
  record.payload = { ...record.payload, generationCanvas: { ...canvas, nodes: [...(canvas.nodes ?? []).filter((candidate) => candidate.id !== TEXT_NODE_ID), node] } }
  fs.writeFileSync(manifest, JSON.stringify(record, null, 1))
}

const LIBRARY_PUBLIC_PER_SOURCE = 280

/**
 * 公开库撑到最坏规模：主进程在网络闸下返回「内置 + 地板」，地板优先读设置目录里的磁盘缓存（promptLibraryStore.ts）。
 * 拿打包快照（5 个来源 × 30 条）按来源循环复制到每源 280 条，写成那份缓存——数据形状与线上拉回来的一致。
 */
function seedPublicPromptCache(settingsDir, repoRoot) {
  const seed = JSON.parse(fs.readFileSync(path.join(repoRoot, 'electron', 'promptLibrary', 'promptLibrarySeed.json'), 'utf8'))
  const bySource = new Map()
  for (const prompt of seed) bySource.set(prompt.sourceId, [...(bySource.get(prompt.sourceId) ?? []), prompt])
  const prompts = []
  for (const [sourceId, rows] of bySource) {
    for (let index = 0; index < LIBRARY_PUBLIC_PER_SOURCE; index += 1) {
      const base = rows[index % rows.length]
      const lap = Math.floor(index / rows.length)
      prompts.push({ ...base, id: `${sourceId}-${index + 1}`, title: lap ? `${base.title} · ${lap + 1}` : base.title })
    }
  }
  fs.writeFileSync(path.join(settingsDir, 'prompt-library-cache.json'), JSON.stringify({ at: Date.now(), prompts }))
  return prompts.length
}

// ——— 场景 ——————————————————————————————————————————————————————————————

/**
 * @param {import('playwright').Page} page
 * @param {string} scenario
 * @param {{ app, fixture, runIndex: number, state: object, startWindow, stopWindow, stageBox, extras }} ctx
 *   state：同一个 App 实例里跨采样保留的东西（例如生成框的懒加载块是否已经拉过）。
 */
export async function runWorkbenchScenario(page, scenario, ctx) {
  if (scenario === 'select-composer') return selectComposer(page, ctx)
  if (scenario === 'select-shot-table') return selectShotTable(page, ctx)
  if (scenario === 'shot-table-row-height') return shotTableRowHeight(page, ctx)
  if (scenario === 'create-node-burst') return createNodeBurst(page, ctx)
  if (scenario === 'import-drop-45') return importDrop(page, ctx)
  if (scenario === 'switch-stages') return switchStages(page, ctx)
  if (scenario === 'switch-canvas-list') return switchCanvasList(page, ctx)
  if (scenario === 'list-queue-settle') return listQueueSettle(page, ctx)
  if (DOCUMENT_TYPING_SIZES[scenario]) return documentTyping(page, ctx, DOCUMENT_TYPING_SIZES[scenario])
  if (scenario === 'creation-toolbar-resize') return creationToolbarResize(page, ctx)
  if (scenario === 'text-node-typing') return textNodeTyping(page, ctx)
  if (scenario === 'text-node-typing-while-writing') return textNodeTyping(page, ctx, { whileWriting: true })
  if (scenario === 'creation-ai-rewrite-result') return creationAiRewriteResult(page, ctx)
  if (scenario === 'timeline-play') return timelinePlay(page, ctx)
  if (scenario === 'preview-select-clip') return previewSelectClip(page, ctx)
  if (scenario === 'preview-play-switch-card') return previewPlaySwitchCard(page, ctx)
  if (scenario === 'preview-version-look') return previewVersionLook(page, ctx)
  if (scenario === 'timeline-trim-history') {
    await ensurePreview(page, ctx)
    return timelineTrimHistory(page, ctx)
  }
  if (TIMELINE_LONG_SCENARIOS.includes(scenario)) {
    await ensurePreview(page, ctx)
    return timelineLong(page, scenario, ctx)
  }
  if (scenario === 'timeline-scrub') return timelineScrub(page, ctx)
  if (scenario === 'generation-idle') return generationIdle(page, ctx)
  if (scenario === 'pan-while-generating') return panWhileGenerating(page, ctx)
  if (scenario === 'pan-while-agent-streaming') return panWhileAgentStreaming(page, ctx)
  if (scenario === 'library-skill-open') return libraryOpen(page, ctx, 'skills')
  if (scenario === 'library-prompt-open') return libraryOpen(page, ctx, 'prompts')
  if (scenario === 'library-prompt-scroll') return libraryScroll(page, ctx)
  if (scenario === 'library-prompt-search') return librarySearch(page, ctx)
  if (scenario === 'pointer-hover-focus') return pointerHoverFocus(page, ctx)
  if (scenario === 'spend-card-node-edit-refresh') return spendCardNodeEditRefresh(page, ctx)
  if (scenario === 'spend-rows-expand-hover-40') return spendRowsExpandHover(page, ctx)
  if (scenario.startsWith('chat-send-visible')) return chatSendVisible(page, ctx)
  if (scenario.startsWith('chat-scroll-500')) return chatScroll(page, ctx, CHAT_SCENARIOS[scenario])
  if (scenario === 'window-narrow-drag') return windowNarrowDrag(page, ctx)
  if (scenario === 'topbar-yield-resize') return topbarYieldResize(page, ctx)
  if (scenario === 'onboarding-connect-open') return onboardingConnectOpen(page, ctx)
  if (FIRST_FILM_SCENARIOS.includes(scenario)) return firstFilm(page, scenario, ctx)
  throw new Error(`未知工作台场景 ${scenario}`)
}

async function clearSelection(page) {
  await page.keyboard.press('Escape')
  const blank = await findCanvasBlankPoint(page)
  if (blank) await page.mouse.click(blank.x, blank.y)
  await sleep(page, 300)
}

/** 视口里第 skip 张能点到卡身正中的卡（不同采样点不同的卡，避免「同一张卡第二次」的缓存）。 */
async function hittableNode(page, skip) {
  return page.evaluate((skipCount) => {
    const stage = document.querySelector('.generation-canvas-v2__stage')?.getBoundingClientRect()
    if (!stage) return null
    const margin = 80
    const candidates = []
    for (const node of document.querySelectorAll('article[data-node-id]')) {
      const rect = node.getBoundingClientRect()
      const x = Math.round(rect.left + rect.width / 2)
      const y = Math.round(rect.top + Math.min(rect.height / 2, 40))
      if (x < stage.left + margin || x > stage.right - margin || y < stage.top + margin || y > stage.bottom - 260) continue
      const hit = document.elementFromPoint(x, y)
      if (hit && node.contains(hit)) candidates.push({ id: node.getAttribute('data-node-id'), x, y })
    }
    return candidates.length ? { ...candidates[skipCount % candidates.length], candidates: candidates.length } : null
  }, skip)
}

/** ① 选中节点 → 生成框真内容可见。第一次选中（拉懒加载块 + 读默认模型偏好）单独记 coldResponseMs，不进主数。 */
async function selectComposer(page, ctx) {
  await clearSelection(page)
  if (!ctx.state.composerWarm) {
    const first = await hittableNode(page, 997)
    if (!first) return { skipped: '视口里没有能点到的卡' }
    await armResponse(page, { predicate: 'composerReady', arg: first.id, early: 'composerAny' })
    await page.mouse.click(first.x, first.y)
    const cold = await takeResponse(page)
    ctx.state.composerWarm = true
    ctx.state.coldResponseMs = cold.ms
    await clearSelection(page)
  }
  const target = await hittableNode(page, ctx.runIndex)
  if (!target) return { skipped: '视口里没有能点到的卡' }
  await armResponse(page, { predicate: 'composerReady', arg: target.id, early: 'composerAny' })
  await ctx.startWindow(page)
  await page.mouse.click(target.x, target.y)
  const response = await takeResponse(page)
  const raw = await ctx.stopWindow(page)
  await clearSelection(page)
  return {
    raw,
    responseMs: response.ms,
    firstFeedbackMs: response.earlyMs,
    // 这个 App 里第一次选中（拉懒加载块、读默认模型偏好）的数：每个样本都带上，便于和热的那几次对照。
    coldResponseMs: ctx.state.coldResponseMs ?? null,
    storeWrites: response.storeWrites,
    selected: 1,
    path: `click → composer（${target.candidates} 张可点）`,
  }
}

/** 拆解表卡头的可点位置（卡头是拖拽把手，点它只选中节点、不勾任何镜头）。 */
async function shotTableHeaderPoint(page) {
  return page.evaluate(() => {
    const header = document.querySelector('article[data-kind="shot_table"] header')
    if (!header) return null
    const rect = header.getBoundingClientRect()
    const x = Math.round(rect.left + rect.width * 0.6)
    const y = Math.round(rect.top + rect.height / 2)
    const hit = document.elementFromPoint(x, y)
    return hit && header.contains(hit) ? { id: header.closest('article').getAttribute('data-node-id'), x, y } : null
  })
}

/** bench 每次采样前都「适应视图」：把鼠标停在拆解表卡头上滚轮放大到工作缩放（≥0.95），和「点卡出生成框」同一种缩放。 */
async function frameShotTable(page) {
  const header = await page.evaluate(() => {
    // 适应视图后的远景里卡走轻量档（没有卡头），所以先按整张卡的位置找，放大到工作缩放后卡头才挂出来。
    const rect = document.querySelector('article[data-kind="shot_table"]')?.getBoundingClientRect()
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height / 2, 40) } : null
  })
  if (!header) return { skipped: '画布上没有拆解表（夹具规模要用 T200）' }
  await page.mouse.move(header.x, header.y)
  for (let tick = 0; tick < 40; tick += 1) {
    const zoom = await page.evaluate(() => {
      const viewport = document.querySelector('.react-flow__viewport')
      return viewport ? new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a : null
    })
    if (zoom !== null && zoom >= 0.95) break
    await page.mouse.wheel(0, -120)
    await sleep(page, 60)
  }
  await sleep(page, 500)
  // 放大后卡头要真的挂出来，否则这次采样没有可点的东西：直接说清，不让它悄悄变成 no-data。
  const headerUp = await page.waitForSelector('article[data-kind="shot_table"] header', { timeout: 5000 }).then(() => true, () => false)
  return headerUp ? {} : { skipped: '放大到工作缩放后拆解表卡头仍没挂出来' }
}

/** ①b 选中拆解表 → 上方浮条 + 下方拆解栏可见（拆解前选模型，2026-10-18）。夹具 T200：一张 200 镜的表 + 100 张图片卡。 */
async function selectShotTable(page, ctx) {
  await clearSelection(page)
  const framed = await frameShotTable(page)
  if (framed.skipped) return framed
  const target = await shotTableHeaderPoint(page)
  if (!target) return { skipped: '拆解表卡头不在视口里 / 被盖住' }
  await armResponse(page, { predicate: 'shotTableEngaged', arg: target.id })
  await ctx.startWindow(page)
  await page.mouse.click(target.x, target.y)
  const response = await takeResponse(page)
  const raw = await ctx.stopWindow(page)
  await clearSelection(page)
  return { raw, responseMs: response.ms, storeWrites: response.storeWrites, selected: 1, path: 'click header → toolbar + deconstruct bar' }
}

/**
 * ①c 拆解表行高「标准 → 大」：点浮条上的「+」到 200 行都按新行高排好。准备（选中表）与复位（点「−」回标准）不进窗口。
 * 表身不做窗口化，行高一换 200 行全重渲——这正是要看的那一下。
 */
async function shotTableRowHeight(page, ctx) {
  await clearSelection(page)
  const framed = await frameShotTable(page)
  if (framed.skipped) return framed
  const target = await shotTableHeaderPoint(page)
  if (!target) return { skipped: '拆解表卡头不在视口里 / 被盖住' }
  await page.mouse.click(target.x, target.y)
  const host = page.locator(`.react-flow__node[data-id="${target.id}"]`)
  const control = host.locator('[data-shot-table-row-height]')
  await control.waitFor({ state: 'visible', timeout: 10_000 })
  if (await control.getAttribute('data-shot-table-row-height') !== 'standard') throw new Error('拆解表行高不是「标准」，上一次采样没复位')
  const taller = control.locator('button').last()
  await armResponse(page, { predicate: 'shotTableRowHeight', arg: { nodeId: target.id, step: 'large', px: 92 } })
  await ctx.startWindow(page)
  await taller.click()
  const response = await takeResponse(page)
  const raw = await ctx.stopWindow(page)
  await control.locator('button').first().click()
  await host.locator('[data-shot-table-row-height="standard"]').waitFor({ state: 'visible', timeout: 10_000 })
  await clearSelection(page)
  return { raw, responseMs: response.ms, storeWrites: response.storeWrites, path: 'toolbar + → 200 rows at large' }
}

/** ④ 连续新建 5 张图片卡：每一下「点加节点条 → 新卡出现」，主数取最慢那一下。 */
async function createNodeBurst(page, ctx) {
  await clearSelection(page)
  const button = canvasAddBar(page).locator('[data-add-intent="image"]').first()
  const times = []
  const before = await page.evaluate(() => (window.__nomiCanvasStore?.getState().nodes ?? []).map((node) => node.id))
  await ctx.startWindow(page)
  for (let index = 0; index < 5; index += 1) {
    // 新卡建出来是选中的，它的生成框会盖住加节点条——真人先点空白再点（revealCanvasDock 就是这么做的）。
    await revealCanvasDock(page, button, 'add image node')
    const count = await page.evaluate(() => document.querySelectorAll('.react-flow__node').length)
    await armResponse(page, { predicate: 'nodeCountAbove', arg: count })
    await button.click()
    times.push((await takeResponse(page)).ms)
  }
  const raw = await ctx.stopWindow(page)
  // 删掉这一轮建的卡（经 E2E 画布桥，和 canvas-follow-hand 同一个做法），下一次采样从同一张画布开始。
  const created = await page.evaluate((known) => {
    const store = window.__nomiCanvasStore
    if (!store) throw new Error('画布 store 桥没挂（localStorage __nomiE2E=1 才挂），删不掉这一轮新建的卡')
    const fresh = store.getState().nodes.map((node) => node.id).filter((id) => !known.includes(id))
    for (const id of fresh) store.getState().deleteNode(id)
    return fresh.length
  }, before)
  await clearSelection(page)
  return { raw, responseMs: Math.max(...times), createTimesMs: times, created, path: 'canvas add bar × 5' }
}

const IMPORT_DROP_FILES = 45

/** 一次拖进 45 张图：松手（drop）→ 第一张新卡出现再过两帧。窗口一直开到 45 张全部落完，长任务按整段数。 */
async function importDrop(page, ctx) {
  await clearSelection(page)
  const before = await page.evaluate(() => (window.__nomiCanvasStore?.getState().nodes ?? []).map((node) => node.id))
  const stage = await ctx.stageBox(page)
  const point = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 }
  // 现画 45 张互不相同的图（不带磁盘路径，走和拖入同一条读字节导入）。造文件在计时窗口之外。
  await page.evaluate(async (total) => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const paint = canvas.getContext('2d')
    const files = []
    for (let index = 0; index < total; index += 1) {
      paint.fillStyle = `hsl(${(index * 37) % 360} 45% 45%)`
      paint.fillRect(0, 0, 640, 360)
      paint.fillStyle = '#fff'
      paint.font = '96px sans-serif'
      paint.fillText(`${index + 1}`, 40, 130)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      files.push(new File([blob], `perf-drop-${Date.now()}-${index + 1}.png`, { type: 'image/png' }))
    }
    window.__nomiPerfDrop = files
  }, IMPORT_DROP_FILES)
  const count = await page.evaluate(() => document.querySelectorAll('.react-flow__node').length)
  await ctx.startWindow(page)
  await armResponse(page, { trigger: 'drop', predicate: 'nodeCountAbove', arg: count })
  await page.evaluate(({ x, y }) => {
    const data = new DataTransfer()
    for (const file of window.__nomiPerfDrop) data.items.add(file)
    const hit = document.elementFromPoint(x, y)
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: data }
    for (const type of ['dragenter', 'dragover', 'drop']) hit.dispatchEvent(new DragEvent(type, init))
  }, point)
  const response = await takeResponse(page)
  await page.waitForFunction((known) => {
    const fresh = window.__nomiCanvasStore.getState().nodes.filter((node) => !known.includes(node.id))
    return fresh.length >= 45 && fresh.every((node) => node.status === 'success')
  }, before, { timeout: 60_000 })
  const raw = await ctx.stopWindow(page)
  const created = await page.evaluate((known) => {
    const store = window.__nomiCanvasStore
    const fresh = store.getState().nodes.map((node) => node.id).filter((id) => !known.includes(id))
    for (const id of fresh) store.getState().deleteNode(id)
    delete window.__nomiPerfDrop
    return fresh.length
  }, before)
  await clearSelection(page)
  return { raw, responseMs: response.ms, created, path: 'OS file drop × 45' }
}

const STAGE_BUTTON = (mode) => `.nomi-stepper__step[data-mode="${mode}"]`

async function switchTo(page, mode) {
  await armResponse(page, { trigger: 'click', predicate: 'stageReady', arg: mode })
  await page.locator(STAGE_BUTTON(mode)).first().click()
  return (await takeResponse(page)).ms
}

/** ⑤ 生成 → 创作 → 预览 → 生成：每一步「点顶栏阶段 → 那一页到位」，主数取这一圈里最慢的一步。 */
async function switchStages(page, ctx) {
  await clearSelection(page)
  await ctx.startWindow(page)
  const toCreation = await switchTo(page, 'creation')
  await sleep(page, 400)
  const toPreview = await switchTo(page, 'preview')
  await sleep(page, 400)
  const toGeneration = await switchTo(page, 'generation')
  const raw = await ctx.stopWindow(page)
  await sleep(page, 400)
  return { raw, responseMs: Math.max(toCreation, toPreview, toGeneration), toCreation, toPreview, toGeneration, path: 'stepper' }
}

/** ⑤ 画布 ⇄ 列表：点顶栏视图切换钮，到位计时；主数取两向里慢的那一向。 */
async function switchCanvasList(page, ctx) {
  await clearSelection(page)
  const switcher = page.locator('[data-generation-view-switcher]').first()
  await ctx.startWindow(page)
  await armResponse(page, { trigger: 'click', predicate: 'stageReady', arg: 'list' })
  await switcher.click()
  const toList = (await takeResponse(page)).ms
  await sleep(page, 400)
  await armResponse(page, { trigger: 'click', predicate: 'stageReady', arg: 'generation' })
  await switcher.click()
  const toCanvas = (await takeResponse(page)).ms
  const raw = await ctx.stopWindow(page)
  await sleep(page, 400)
  return { raw, responseMs: Math.max(toList, toCanvas), toList, toCanvas, path: 'view switcher' }
}

export function assertDocumentTypingSize(expected, { paragraphs, chars }) {
  assert.equal(paragraphs, expected.paragraphs)
  if (expected.charsPerParagraph !== undefined) {
    assert.equal(chars, expected.paragraphs * expected.charsPerParagraph)
  }
}

/**
 * ⑦ 文稿长文打字：在文稿末尾连打 42 个字符（每 60ms 一个，像正常打字）。
 * 每一键：keydown 的时间戳 → 编辑器 DOM 改了之后再过两帧 = 这一键的「按到看见」。主数取 p95。
 */
async function documentTyping(page, ctx, size) {
  if (!ctx.state.onCreation) {
    await switchTo(page, 'creation')
    ctx.state.onCreation = true
  }
  const editor = page.locator('.workbench-creation .ProseMirror').first()
  // 前提要成立：编辑器里真是那份长文稿（不是空白新文稿），否则量的是另一件事。
  const { paragraphs, chars } = await editor.evaluate((root) => ({
    paragraphs: root.querySelectorAll(':scope > p').length,
    chars: root.textContent.length,
  }))
  assertDocumentTypingSize(size, { paragraphs, chars })
  const tail = editor.locator(':scope > p').last()
  await editor.evaluate((root) => {
    // 用 TipTap 挂在编辑器 DOM 上的实例，事务和选区都来自页面内同一份 ProseMirror。
    const view = root.editor.view
    view.focus()
    const { state } = view
    const TextSelection = state.selection.constructor
    view.dispatch(state.tr.setSelection(TextSelection.atEnd(state.doc)).scrollIntoView())
  })
  await tail.scrollIntoViewIfNeeded()
  const previousTail = await tail.textContent()
  await sleep(page, 300)
  await editor.evaluate((root) => {
    // 滚动、焦点事件落定后再核对。末段结束标记前一位必须同时是编辑器和浏览器的光标。
    const view = root.editor.view
    const { doc, selection } = view.state
    const end = doc.content.size - 1
    const dom = root.ownerDocument.getSelection()
    const domPos = dom?.isCollapsed && dom.rangeCount === 1 && root.contains(dom.anchorNode)
      ? view.posAtDOM(dom.anchorNode, dom.anchorOffset) : null
    const focused = view.hasFocus() && root.ownerDocument.activeElement === root
    if (!focused || selection.$cursor?.pos !== end || domPos !== end
      || !root.querySelector(':scope > p:last-child')?.contains(dom.anchorNode)) {
      throw new Error(`打字前光标不在末段末尾：预期 ${end}，ProseMirror ${selection.from}–${selection.to}，DOM ${domPos}，焦点 ${focused}`)
    }
    if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) throw new Error('无法采集打字期间的长任务')
    const rec = { keys: [], pending: null }
    let tailLength = root.lastElementChild.textContent.length
    rec.onKey = (event) => { if (event.key.length === 1) rec.pending = event.timeStamp }
    rec.mo = new MutationObserver(() => {
      if (rec.pending === null || root.lastElementChild.textContent.length !== tailLength + 1) return
      tailLength += 1
      const t0 = rec.pending
      rec.pending = null
      // 和 responseTimer 同一个口径：改完之后再过两帧（第二帧开始时，上一帧的样式 / 布局 / 绘制已经做完）。
      requestAnimationFrame(() => requestAnimationFrame((ts) => rec.keys.push(ts - t0)))
    })
    rec.mo.observe(root, { childList: true, subtree: true, characterData: true })
    document.addEventListener('keydown', rec.onKey, true)
    window.__nomiTypingProbe = rec
  })
  await ctx.startWindow(page)
  await page.keyboard.type(TYPING_TEXT, { delay: 60 })
  await sleep(page, 200)
  const raw = await ctx.stopWindow(page)
  const keys = await page.evaluate(() => {
    const rec = window.__nomiTypingProbe
    rec.mo.disconnect()
    document.removeEventListener('keydown', rec.onKey, true)
    return rec.keys
  })
  const typedTail = await tail.textContent()
  if (keys.length !== TYPING_TEXT.length || typedTail !== previousTail + TYPING_TEXT) {
    // 把「键到了没有」带进报错：文字进了编辑器 = 采样口径问题；文字没进 = 焦点 / 输入问题。
    const landed = typedTail.length - previousTail.length
    const focused = await page.evaluate(() => document.activeElement?.closest?.('.ProseMirror') ? 'editor' : (document.activeElement?.tagName ?? 'none'))
    throw new Error(`文末输入未完整采样：量到 ${keys.length} / ${TYPING_TEXT.length} 键；文末多了 ${landed} 个字符；焦点在 ${focused}`)
  }
  // 计时窗外撤销本轮输入，让预热和每个计数样本都从同一份文稿开始。
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction((text) => document.querySelector('.workbench-creation .ProseMirror > p:last-child')?.textContent === text, previousTail)
  return {
    raw, responseMs: quantile(keys, 0.95), keyP50Ms: quantile(keys, 0.5), keyMaxMs: round(Math.max(...keys)),
    keys: keys.length, paragraphs, path: `creation document（${paragraphs} 段 / ${chars} 字）`,
  }
}

/**
 * 窄窗：拖 Nomi 栏的边，创作页主区在约 680–870 之间来回变宽变窄，编辑工具条跟着反复收起 / 展开
 * （2026-11-07 窄窗拍板 creation.toolbar-overflow，设计卡 ★7）。真鼠标拖 `[data-assistant-resize]`，余弦来回两趟、约 2 秒。
 * 量拖动期间的帧间隔与长任务。前提：拖动中工具条真的收起又展开过（收起项数变了至少 4 次），否则不作数。
 * 窗口：量具默认 1600 宽时 Nomi 栏最宽 600，主区 ≥ 924，工具条（约 780）永远放得下、量不到收起；
 * 所以这一项改按 1280 宽量（栏 300–520，主区约 684–904，跨过「放不下」那条线），量完还原，不影响后面的场景。
 */
async function creationToolbarResize(page, ctx) {
  if (!ctx.state.onCreation) {
    await switchTo(page, 'creation')
    ctx.state.onCreation = true
  }
  await sleep(page, 400)
  if (!(await page.locator('.workbench-editor-toolbar [data-nomi-overflow-row]').count())) return { skipped: '工具条不是可收起的那一排（构建里没有 NomiOverflowRow）' }
  const original = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await page.setViewportSize({ width: 1280, height: original.height })
  await page.waitForFunction(() => innerWidth === 1280)
  try {
    return await dragDockEdgeAcrossToolbarFit(page, ctx)
  } finally {
    await page.setViewportSize(original)
    await page.waitForFunction((width) => innerWidth === width, original.width)
  }
}

async function dragDockEdgeAcrossToolbarFit(page, ctx) {
  const handle = await page.evaluate(() => {
    const rect = document.querySelector('[data-assistant-resize]')?.getBoundingClientRect()
    return rect && rect.height > 0 ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
  })
  if (!handle) return { skipped: '创作页没有可拖的 Nomi 栏边（Nomi 没停靠）' }
  await page.evaluate(() => {
    const toolbar = document.querySelector('.workbench-editor-toolbar')
    const count = () => toolbar.querySelectorAll('[data-overflow-item][data-overflowing]').length
    const rec = { changes: 0, last: count(), min: count(), max: count() }
    rec.mo = new MutationObserver(() => {
      const next = count()
      if (next === rec.last) return
      rec.changes += 1
      rec.last = next
      rec.min = Math.min(rec.min, next)
      rec.max = Math.max(rec.max, next)
    })
    rec.mo.observe(toolbar, { attributes: true, attributeFilter: ['data-overflowing'], subtree: true, childList: true })
    window.__nomiToolbarProbe = rec
  })
  await page.mouse.move(handle.x, handle.y)
  await page.mouse.down()
  await ctx.startWindow(page)
  const steps = 120
  const span = 320
  for (let index = 1; index <= steps; index += 1) {
    const ratio = (1 - Math.cos((index / steps) * Math.PI * 4)) / 2
    await page.mouse.move(handle.x - span * ratio, handle.y, { steps: 1 })
    await sleep(page, 14)
  }
  const raw = await ctx.stopWindow(page)
  await page.mouse.up()
  await sleep(page, 300)
  const probe = await page.evaluate(() => {
    const rec = window.__nomiToolbarProbe
    rec.mo.disconnect()
    return { changes: rec.changes, min: rec.min, max: rec.max }
  })
  if (probe.changes < 4 || probe.max === probe.min) return { skipped: `拖动中工具条收起项数只变了 ${probe.changes} 次（${probe.min}–${probe.max}），没有真的来回收起 / 展开` }
  return { raw, toolbarChanges: probe.changes, hiddenRange: `${probe.min}–${probe.max}`, path: 'drag agent dock edge (creation)' }
}

/**
 * 画布文本节点里打字（2026-10-23 用户「文本节点感觉有点卡」）：同一个口径——每一键「keydown → 节点正文改完后再过两帧」，
 * 连打 40 个字符（每 60ms 一个），主数取 p95。光标放进正文用编辑器自己的 focus 命令（适应视图下节点很小，点不准），
 * 之后全是真键盘。
 * whileWriting：先点「扩写」，新的字一批批长在正文下面，这时候打字。打完点停止：正文只多出打的那几个字，每次采样都一样。
 */
async function textNodeTyping(page, ctx, { whileWriting = false } = {}) {
  const selector = `[data-node-id="${TEXT_NODE_ID}"] .ProseMirror`
  const editor = page.locator(selector).first()
  // 适应视图下没选中的卡走轻量渲染（canvasNodeLevelOfDetail：缩放 <0.40，与节点数无关），没有编辑器。
  // 像人一样：指着这张文本节点滚轮放大到 ~1 倍，再写字。
  const zoomOf = () => page.evaluate(() => {
    const viewport = document.querySelector('.react-flow__viewport')
    return viewport ? new DOMMatrixReadOnly(getComputedStyle(viewport).transform).a : null
  })
  for (let tick = 0; tick < 40; tick += 1) {
    const zoom = await zoomOf()
    if (zoom !== null && zoom >= 0.95) break
    const box = await page.locator(`.react-flow__node[data-id="${TEXT_NODE_ID}"]`).first().boundingBox()
    if (!box) return { skipped: '画布上找不到长文本节点' }
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 120))
    await page.mouse.wheel(0, -120)
    await sleep(page, 60)
  }
  await editor.waitFor({ state: 'attached' })
  const paragraphs = await editor.evaluate((element) => element.querySelectorAll(':scope > p').length)
  if (paragraphs < TEXT_NODE_PARAGRAPHS) return { skipped: `文本节点正文只有 ${paragraphs} 段，夹具里的长文本节点没有载入（要 ${TEXT_NODE_PARAGRAPHS} 段）` }
  const writing = page.locator(`[data-node-id="${TEXT_NODE_ID}"] [data-text-writing]`)
  const writtenChars = () => writing.evaluate((element) => element.textContent.length)
  if (whileWriting) {
    await editor.locator('p:visible').first().click()
    await page.locator('[data-text-process-box] [data-preset="expand"]').click()
    await page.waitForFunction((id) => (document.querySelector(`[data-node-id="${id}"] [data-text-writing]`)?.textContent.length ?? 0) > 20, TEXT_NODE_ID)
  }
  await page.evaluate((query) => document.querySelector(query).editor.commands.focus('end'), selector)
  await sleep(page, 300)
  await page.evaluate((query) => {
    const root = document.querySelector(query)
    const rec = { keys: [], pending: null }
    rec.onKey = (event) => { if (event.key.length === 1) rec.pending = event.timeStamp }
    rec.mo = new MutationObserver(() => {
      if (rec.pending === null) return
      const t0 = rec.pending
      rec.pending = null
      requestAnimationFrame(() => requestAnimationFrame((ts) => rec.keys.push(ts - t0)))
    })
    rec.mo.observe(root, { childList: true, subtree: true, characterData: true })
    document.addEventListener('keydown', rec.onKey, true)
    window.__nomiTypingProbe = rec
  }, selector)
  const writtenBefore = whileWriting ? await writtenChars() : 0
  await ctx.startWindow(page)
  await page.keyboard.type('the rain keeps falling on the night street', { delay: 60 })
  await sleep(page, 200)
  const raw = await ctx.stopWindow(page)
  if (whileWriting) {
    // 量的那一段里模型得一直在写：还没写完，而且真的又长出来不少。
    const grew = (await writing.count()) ? (await writtenChars()) - writtenBefore : 0
    if (grew < 100) return { skipped: `打字的时候模型只写了 ${grew} 个字，没有同时在写` }
    await page.locator('[data-text-node-footer="running"] button').first().click()
    await writing.waitFor({ state: 'detached' })
  }
  const keys = await page.evaluate(() => {
    const rec = window.__nomiTypingProbe
    rec.mo.disconnect()
    document.removeEventListener('keydown', rec.onKey, true)
    return rec.keys
  })
  // 打完把光标挪出正文（失焦落盘），下一次采样从同样的「未编辑」状态开始。
  await clearSelection(page)
  if (keys.length < 30) return { skipped: `40 个字符只量到 ${keys.length} 次正文改动，键没打进文本节点` }
  return { raw, responseMs: quantile(keys, 0.95), keyMaxMs: round(Math.max(...keys)), keys: keys.length, paragraphs, path: `canvas text node（${paragraphs} 段）` }
}

/**
 * 写作区「选中 8000 字 → AI 编辑」：两个用户可感的时刻，主数取最慢的那个（预算同为 100ms）——
 *   ① 点浮条上的「AI 编辑」→ 输入条出现；
 *   ② 结果回来 → 就地画出新旧对比（划线 / 标出来 / 段尾 ✓ ✕）。
 * 模型那一头不走（零花费）：结果由页内按编辑器自己的插件通道写入（和 controller 收到模型回包后做的是同一笔 patch 事务），
 * 所以 ② 量的是真实的「比较 + 生成装饰 + 浏览器上屏」，不含网络。选区是真的、点击是真鼠标。
 */
async function creationAiRewriteResult(page, ctx) {
  if (!ctx.state.onCreation) {
    await switchTo(page, 'creation')
    ctx.state.onCreation = true
  }
  const editor = page.locator('.workbench-creation .ProseMirror').first()
  const paragraphs = await editor.evaluate((element) => element.querySelectorAll(':scope > p').length)
  if (paragraphs < REWRITE_DOCUMENT_PARAGRAPHS) return { skipped: `创作页编辑器里只有 ${paragraphs} 段，长文稿没有载入（要 ${REWRITE_DOCUMENT_PARAGRAPHS} 段）` }
  await editor.click()
  // 上一个采样留下的选区先收起来：同一段再选一次，浮条才会重新出现。
  await page.evaluate(() => document.querySelector('.workbench-creation .ProseMirror').editor.commands.setTextSelection(1))
  await sleep(page, 300)
  const selectedChars = await page.evaluate((count) => {
    const tiptap = document.querySelector('.workbench-creation .ProseMirror').editor
    const doc = tiptap.state.doc
    let from = 0
    let to = 0
    let seen = 0
    doc.forEach((node, offset) => {
      seen += 1
      if (seen === 900) from = offset + 1
      if (seen === 900 + count - 1) to = offset + node.nodeSize - 1
    })
    tiptap.commands.setTextSelection({ from, to })
    // 选区起点要在视口中间：浮条贴在选区上方，起点在屏外浮条就在屏外，真人点不到。
    document.querySelector('.workbench-creation .ProseMirror').children[899].scrollIntoView({ block: 'center' })
    return doc.textBetween(from, to, ' ').length
  }, REWRITE_SELECTED_PARAGRAPHS)
  if (selectedChars < 6000) return { skipped: `选区只有 ${selectedChars} 字，没选中预期的段落` }
  await sleep(page, 400)
  // ① 点「AI 编辑」。
  await armResponse(page, { trigger: 'pointerdown', predicate: 'rewriteBarReady' })
  await ctx.startWindow(page)
  await page.locator('.workbench-selection-popover__tool--ai').first().click()
  const opened = await takeResponse(page)
  await sleep(page, 300)
  // ② 结果回来：同一笔 patch 事务（插件通道），起表用页内自定义事件。
  await armResponse(page, { trigger: 'nomi-perf-trigger', predicate: 'rewriteResultReady' })
  const dispatched = await page.evaluate((runIndex) => {
    const tiptap = document.querySelector('.workbench-creation .ProseMirror').editor
    const plugin = tiptap.state.plugins.find((candidate) => String(candidate.key).startsWith('nomiAiRewrite'))
    const session = plugin?.getState(tiptap.state)?.session
    if (!session) return false
    const result = session.original.replace(/霓虹灯/g, '灯火' + runIndex).replace(/碎成一片一片/g, '碎了').replace(/伞沿压得很低/g, '伞压得低')
    const tr = tiptap.state.tr.setMeta(plugin.spec.key, { type: 'patch', id: session.id, patch: { status: 'result', result } })
    document.dispatchEvent(new Event('nomi-perf-trigger'))
    tiptap.view.dispatch(tr)
    return true
  }, ctx.runIndex)
  if (!dispatched) return { skipped: '点了「AI 编辑」但没有会话（条没开起来）' }
  const drawn = await takeResponse(page)
  const raw = await ctx.stopWindow(page)
  // 收尾：Esc 放弃（会话关掉），下一个采样从干净状态开始。
  await page.keyboard.press('Escape')
  await sleep(page, 300)
  return {
    raw,
    responseMs: Math.max(opened.ms, drawn.ms),
    openMs: opened.ms,
    drawMs: drawn.ms,
    selectedChars,
    paragraphs,
    path: `creation document（${paragraphs} 段，选 ${selectedChars} 字）→ 点 AI 编辑 / 结果上屏`,
  }
}

async function ensureGenerationMiniPreviewExpanded(page, ctx) {
  if (ctx.state.miniPreviewExpanded) return
  if (ctx.state.onPreview) {
    await switchTo(page, 'generation')
    ctx.state.onPreview = false
    await sleep(page, 400)
  }
  const strip = page.locator('[data-timeline-strip]').first()
  if (await strip.isVisible().catch(() => false)) {
    await strip.click()
  }
  const miniPill = page.locator('.workbench-timeline-minipreview__pill').first()
  const miniBox = page.locator('.workbench-timeline-minipreview').first()
  await miniPill.or(miniBox).first().waitFor({ state: 'visible', timeout: 15_000 })
  if (await miniPill.isVisible().catch(() => false)) {
    const capsule = page.locator('[data-shell-agent-collapsed-capsule]').first()
    const capsuleInWay = await capsule.isVisible().catch(() => false)
    if (capsuleInWay) await ensureAgentPanelOpen(page, '避开右下角收起胶囊以展开画面小窗', { form: 'dock' })
    await miniPill.click()
    if (capsuleInWay) await collapseAgentPanel(page, '恢复生成页 Agent 收起态')
  }
  await miniBox.waitFor({ state: 'visible', timeout: 15_000 })
  await page.locator('.workbench-timeline-minipreview video').first().waitFor({ state: 'attached', timeout: 15_000 }).catch(() => {})
  await sleep(page, 400)
  ctx.state.miniPreviewExpanded = true
}

async function ensurePreview(page, ctx, { expandMiniPreview = false } = {}) {
  if (expandMiniPreview) await ensureGenerationMiniPreviewExpanded(page, ctx)
  if (ctx.state.onPreview) return
  await switchTo(page, 'preview')
  ctx.state.onPreview = true
  await page.locator('.workbench-preview-player__video').first().waitFor({ state: 'attached', timeout: 15_000 }).catch(() => {})
  await sleep(page, 800)
}

async function resetPreviewPlayheadToStart(page) {
  const point = await page.evaluate(() => {
    const tracks = document.querySelector('.workbench-preview .workbench-timeline__tracks')
    if (tracks) tracks.scrollLeft = 0
    const content = document.querySelector('.workbench-preview .workbench-timeline__ruler-content')?.getBoundingClientRect()
    if (!content) return null
    return { x: content.left + 2, y: content.top + content.height / 2 }
  })
  if (point) {
    await page.mouse.click(point.x, point.y)
    await sleep(page, 250)
  }
}

/**
 * ① isMainPreviewVideo 只让可见舞台的 rVFC 进入跨元素呈现序列。
 * ② STANDBY_HIDE_MECHANISMS 允许活动舞台用 data-preview-stage-role="standby"、inert、
 *    透明度为零（含父层）、visibility:hidden、display:none 或零尺寸预热，预寻道不算隐藏页写入。
 * ③ isHiddenVideo 专守 #1992：播放器外、[hidden] 工作区、迷你预览均须零 currentTime 写入、零 seeking。
 * 页面 rAF 预算单独计为 33ms。视频切点和 ±500ms 窗口同用刷新拍计时。
 * 24fps@60Hz 正常最大帧间隔 50.0ms，切点 p95 ≤ +1 拍 = 66.7ms、max ≤ +2 拍 = 83.3ms。
 * 30fps@60Hz 对应的正常最大帧间隔、p95 和 max 上限为 33.3ms / 50.0ms / 66.7ms。
 */
async function startVideoPresentationProbe(page, { mode, timeline }) {
  const clip = timeline?.tracks?.flatMap((track) => track.clips ?? [])
    .find((clip) => clip?.id && Number.isFinite(clip.startFrame) && clip.startFrame > 0)
  await page.evaluate(buildVideoPresentationProbeScript({
    mode, fps: timeline?.fps, scale: timeline?.scale,
    refClip: clip ? { id: clip.id, startFrame: clip.startFrame } : null,
  }))
}

async function stopVideoPresentationProbe(page, options) {
  const raw = await page.evaluate(() => window.__nomiVideoOracleProbe?.stop())
  return summarizeVideoProbeResult(raw, options)
}

/**
 * ⑪ 拖窗口边过窄窗档（WindowNarrow 板，计划 A4g）：创作页停靠着 Nomi，像人拖窗口边那样 1100 ↔ 700 来回三次
 * （一帧 25px），量拖动期间的帧间隔和长任务；同时数跨阈值的过渡播了几次——应正好 = 跨的次数（6），多了就是拖动途中连播。
 */
async function windowNarrowDrag(page, ctx) {
  if (!ctx.state.onCreation) {
    await switchTo(page, 'creation')
    ctx.state.onCreation = true
    ctx.state.onPreview = false
    await sleep(page, 800)
  }
  const browserWindow = await ctx.app.browserWindow(page)
  const original = await browserWindow.evaluate((windowRef) => windowRef.getContentSize())
  const height = original[1]
  const setWidth = async (width) => {
    await browserWindow.evaluate((windowRef, size) => windowRef.setContentSize(size.width, size.height), { width, height })
    await page.setViewportSize({ width, height })
  }
  const wide = 1100
  const narrow = 700
  const step = 25
  await setWidth(wide)
  await sleep(page, 600)
  const docked = await page.evaluate(() => Boolean(document.querySelector('[data-shell-agent-layer][data-agent-form="dock"]')))
  if (!docked) {
    await setWidth(original[0])
    return { skipped: '创作页 1100 宽时 Nomi 不是停靠，过不了窄窗档' }
  }
  await page.evaluate(() => {
    window.__perfNarrowMotions = 0
    if (window.__perfNarrowMotionArmed) return
    window.__perfNarrowMotionArmed = true
    document.addEventListener('animationstart', (event) => {
      if (/nomi-agent-dock-in/.test(event.animationName)) window.__perfNarrowMotions += 1
    }, true)
  })
  await ctx.startWindow(page)
  for (let trip = 0; trip < 3; trip += 1) {
    for (let width = wide - step; width >= narrow; width -= step) {
      await setWidth(width)
      await sleep(page, 16)
    }
    for (let width = narrow + step; width <= wide; width += step) {
      await setWidth(width)
      await sleep(page, 16)
    }
  }
  const raw = await ctx.stopWindow(page)
  await sleep(page, 400)
  const motions = await page.evaluate(() => window.__perfNarrowMotions)
  // 预算的第二半：跨阈值 6 次，停回的滑入只该播 3 次（收起那一下没有动画：面板收进顶栏入口），拖动途中不连播。
  console.log(`    · 跨阈值停回滑入 ${motions} 次（跨了 6 次，变宽 3 次）`)
  await setWidth(original[0])
  await sleep(page, 400)
  return { raw, crossings: 6, narrowMotions: motions, path: 'window edge drag 1100 ↔ 700 ×3' }
}

/**
 * ⑪ 顶栏让位（NomiEntryTopbar 板 topbar.yield-order，设计卡 ★7）：预览页（导出 MP4 + 布局 + 进度数字都在，最挤的一页），
 * 像人拖窗口边那样 1440 ↔ 700 来回两次（一帧 20px），量拖动期间的帧间隔和长任务；同时数让位步数翻了几次——
 * 同一个宽度两个方向结果一样（回差），所以每趟单程翻的次数相同，来回不在阈值处抖。
 */
async function topbarYieldResize(page, ctx) {
  await ensurePreview(page, ctx)
  const browserWindow = await ctx.app.browserWindow(page)
  const original = await browserWindow.evaluate((windowRef) => windowRef.getContentSize())
  const height = original[1]
  const setWidth = async (width) => {
    await browserWindow.evaluate((windowRef, size) => windowRef.setContentSize(size.width, size.height), { width, height })
    await page.setViewportSize({ width, height })
  }
  const readStep = () => page.evaluate(() => document.querySelector('[data-shell-topbar]')?.getAttribute('data-shell-yield-step') ?? null)
  const wide = 1440
  const narrow = 700
  const step = 20
  await setWidth(wide)
  await sleep(page, 600)
  if ((await readStep()) === null) {
    await setWidth(original[0])
    return { skipped: '预览页顶栏没有 data-shell-yield-step：分段没渲染，量不到让位' }
  }
  const seen = new Set()
  let flips = 0
  let last = await readStep()
  await ctx.startWindow(page)
  for (let trip = 0; trip < 2; trip += 1) {
    for (let width = wide - step; width >= narrow; width -= step) {
      await setWidth(width)
      await sleep(page, 16)
      const now = await readStep()
      seen.add(now)
      if (now !== last) flips += 1
      last = now
    }
    for (let width = narrow + step; width <= wide; width += step) {
      await setWidth(width)
      await sleep(page, 16)
      const now = await readStep()
      seen.add(now)
      if (now !== last) flips += 1
      last = now
    }
  }
  const raw = await ctx.stopWindow(page)
  console.log(`    · 让位步数翻了 ${flips} 次（见过的步数 ${[...seen].sort().join(' / ')}；两趟来回，每个阈值每单程只翻一次 = ${(seen.size - 1) * 4}）`)
  await setWidth(original[0])
  await sleep(page, 400)
  return { raw, yieldFlips: flips, path: 'window edge drag 1440 ↔ 700 ×2 on preview' }
}

/** ⑩ 预览播放 4 秒的帧间隔 + rVFC 真视频呈现 + 隐藏迷你预览寻道检测。 */
async function timelinePlay(page, ctx) {
  await ensurePreview(page, ctx, { expandMiniPreview: true })
  await resetPreviewPlayheadToStart(page)
  const play = page.locator('[data-preview-play]').first()
  const pauseLabel = uiText('zh-CN', 'timelinePreview.pause')
  const probe = { mode: 'play', timeline: ctx.fixture.record.payload.timeline, durationMs: 4000 }
  await startVideoPresentationProbe(page, probe)
  await ctx.startWindow(page)
  await play.click()
  await sleep(page, probe.durationMs)
  // 前提：真的在播（按钮变成「暂停」）。没播起来的 4 秒只是一段静止画面的帧间隔，不作数。
  const playing = (await play.getAttribute('aria-label')) === pauseLabel
  const videoOracle = await stopVideoPresentationProbe(page, probe)
  const raw = await ctx.stopWindow(page)
  if (playing) await play.click()
  await sleep(page, 400)
  if (!playing) return { skipped: '点了播放，4 秒后按钮仍不是「暂停」：没播起来', ...videoOracle }
  return { raw, ...videoOracle, path: 'preview play (with generation mini-preview expanded first)' }
}

const previewObjectName = (page) => page.evaluate(() => document.querySelector('[data-testid="preview-inspector-object"]')?.textContent ?? '')
/** 前两段画面。选中就把那一段滚进来；按住 Command / Ctrl 再点一次就是不选它。 */
const previewClips = (page) => {
  const clips = page.locator('.workbench-preview [data-clip-id]')
  return [clips.nth(0), clips.nth(1)]
}
const togglePreviewClip = (clip) => clip.click({ modifiers: ['ControlOrMeta'], position: { x: 12, y: 24 } })

/** 剪辑页：什么都没选时点一镜、再点另一镜，到右边画出它的属性；主数取慢的那一下。 */
async function previewSelectClip(page, ctx) {
  await ensurePreview(page, ctx)
  const [first, second] = previewClips(page)
  await ctx.startWindow(page)
  const click = async (clip) => {
    await armResponse(page, { predicate: 'previewClipProps', arg: await previewObjectName(page) })
    await clip.click({ position: { x: 12, y: 24 } })
    const { ms } = await takeResponse(page)
    await sleep(page, 300)
    return ms
  }
  const fromNothing = await click(first)
  const fromClip = await click(second)
  const raw = await ctx.stopWindow(page)
  await togglePreviewClip(second)
  await sleep(page, 300)
  return { raw, responseMs: Math.max(fromNothing, fromClip), fromNothing, fromClip, path: 'click a clip on the preview timeline' }
}

/** 剪辑页一边放片子，一边每半秒选一镜 / 不选，右边在属性和对话之间来回换：量帧间隔和长任务。 */
async function previewPlaySwitchCard(page, ctx) {
  await ensurePreview(page, ctx)
  await resetPreviewPlayheadToStart(page)
  const play = page.locator('[data-preview-play]').first()
  const [first] = previewClips(page)
  await play.click()
  await sleep(page, 400)
  await ctx.startWindow(page)
  for (let round = 0; round < 4; round += 1) {
    await first.click({ position: { x: 12, y: 24 } })
    await sleep(page, 500)
    await togglePreviewClip(first)
    await sleep(page, 500)
  }
  const raw = await ctx.stopWindow(page)
  const playing = (await play.getAttribute('aria-label')) === uiText('zh-CN', 'timelinePreview.pause')
  if (playing) await play.click()
  await sleep(page, 300)
  if (!playing) return { skipped: '来回换的时候片子停了：量到的不是播放' }
  return { raw, path: 'preview play while the right card switches 8 times' }
}

/** 剪辑页：删一镜，留下改之前和改之后两版；点开「历史版本」，再点改之前那一版先看。主数取慢的那一下。 */
async function previewVersionLook(page, ctx) {
  await ensurePreview(page, ctx)
  if (!ctx.state.versionsKept) {
    const [first] = previewClips(page)
    await first.click({ position: { x: 12, y: 24 } })
    await page.keyboard.press('Backspace')
    await sleep(page, 1500)
    ctx.state.versionsKept = true
  }
  const toggle = page.locator('[data-toolbar-item="versions"]').first()
  await ctx.startWindow(page)
  await armResponse(page, { predicate: 'versionListReady', arg: 2 })
  await toggle.click()
  const { ms: openMs } = await takeResponse(page)
  await sleep(page, 300)
  await armResponse(page, { predicate: 'versionShown' })
  await page.locator('[data-version-row] button').last().click()
  const { ms: lookMs } = await takeResponse(page)
  await sleep(page, 300)
  const raw = await ctx.stopWindow(page)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await sleep(page, 300)
  return { raw, responseMs: Math.max(openMs, lookMs), openMs, lookMs, path: 'open version history and look at an older cut' }
}

/** ⑩ 在时间轴标尺上来回拖播放头 2 秒（真鼠标），量帧间隔 + rVFC 呈现 + 隐藏迷你预览寻道。 */
async function timelineScrub(page, ctx) {
  await ensurePreview(page, ctx, { expandMiniPreview: true })
  // 标尺这一行的左边一格是轨道名的占位（sticky），按下去不 scrub；能 scrub 的是 ruler-content 在滚动口里露出来的那一段。
  const box = await page.evaluate(() => {
    const content = document.querySelector('.workbench-preview .workbench-timeline__ruler-content')?.getBoundingClientRect()
    const port = document.querySelector('.workbench-preview .workbench-timeline__tracks')?.getBoundingClientRect()
    const spacer = document.querySelector('.workbench-preview .workbench-timeline__ruler-spacer')?.getBoundingClientRect()
    if (!content || !port) return null
    const x = Math.max(content.left, port.left, spacer ? spacer.right : -Infinity)
    const right = Math.min(content.right, port.right)
    return right - x > 120 ? { x, y: content.top, width: right - x, height: content.height } : null
  })
  if (!box) return { skipped: '预览页没有露出来的时间轴标尺' }
  const y = box.y + box.height / 2
  const left = box.x + 24
  const span = Math.max(80, Math.min(box.width - 48, 900))
  const playheadX = () => page.evaluate(() => document.querySelector('.workbench-preview .workbench-timeline__playhead')?.getBoundingClientRect().left ?? null)
  await page.mouse.move(left, y)
  await page.mouse.down()
  await sleep(page, 150)
  const probe = { mode: 'scrub', timeline: ctx.fixture.record.payload.timeline }
  await startVideoPresentationProbe(page, probe)
  await ctx.startWindow(page)
  const steps = 120
  let travel = 0
  const start = await playheadX()
  for (let index = 1; index <= steps; index += 1) {
    const ratio = (1 - Math.cos((index / steps) * Math.PI * 2)) / 2
    await page.mouse.move(left + span * ratio, y, { steps: 1 })
    if (index === steps / 2) travel = Math.abs(((await playheadX()) ?? 0) - (start ?? 0))
    await sleep(page, 14)
  }
  const videoOracle = await stopVideoPresentationProbe(page, probe)
  const raw = await ctx.stopWindow(page)
  await page.mouse.up()
  await sleep(page, 300)
  // 前提：播放头真的跟着手走了（拖到一半时离起点至少 100px）；拖的不是标尺就不作数。
  if (start === null || travel < 100) return { skipped: `拖标尺时播放头只走了 ${Math.round(travel)}px，拖的不是时间轴标尺`, ...videoOracle }
  return { raw, ...videoOracle, playheadTravelPx: Math.round(travel), path: 'timeline ruler scrub (with generation mini-preview expanded first)' }
}

/**
 * 主进程往返采样：手势进行的同时每 100ms 往主进程发一次空调用，记往返时间。
 * 渲染线程的帧间隔说「画面卡没卡」，这个数说「主进程（生成队列、轮询、落盘都在这里）有没有被占住」。
 */
function startMainSampler(app) {
  const samples = []
  let running = true
  const loop = (async () => {
    while (running) {
      const started = Date.now()
      await app.evaluate(() => 1).catch(() => undefined)
      samples.push(Date.now() - started)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  })()
  return async () => {
    running = false
    await loop
    return { mainRoundTripMaxMs: samples.length ? Math.max(...samples) : null, mainRoundTripP95Ms: quantile(samples, 0.95), mainSamples: samples.length }
  }
}

/** 在画布空白处平移一圈（空格 + 拖，和 canvas-scale-bench 的 pan 同一个手势），同时采主进程往返。 */
async function panCircle(page, ctx) {
  const stage = await ctx.stageBox(page)
  // 偏左：生成页的 Agent 面板展开时在右边。空格平移在节点上方也成立（React Flow 的 panActivationKeyCode）。
  const origin = { x: stage.x + stage.width * 0.35, y: stage.y + stage.height * 0.42 }
  // 焦点留在输入框里时按空格是在打字，不是平移：先把焦点放掉。
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  await page.mouse.move(origin.x, origin.y)
  await page.keyboard.down('Space')
  await page.mouse.down()
  const stopMain = startMainSampler(ctx.app)
  const viewportOffset = () => page.evaluate(() => {
    const viewport = document.querySelector('.react-flow__viewport')
    const matrix = viewport ? new DOMMatrixReadOnly(getComputedStyle(viewport).transform) : null
    return matrix ? { x: matrix.m41, y: matrix.m42 } : null
  })
  const before = await viewportOffset()
  let moved = 0
  await ctx.startWindow(page)
  const steps = 120
  for (let index = 1; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2
    await page.mouse.move(origin.x + Math.sin(angle) * 80, origin.y + (1 - Math.cos(angle)) * 40, { steps: 1 })
    if (index === steps / 2) {
      const half = await viewportOffset()
      moved = before && half ? Math.hypot(half.x - before.x, half.y - before.y) : 0
    }
    await sleep(page, 14)
  }
  const raw = await ctx.stopWindow(page)
  const main = await stopMain()
  await page.mouse.up()
  await page.keyboard.up('Space')
  await sleep(page, 250)
  // 前提：画布真的跟着手平移了（走到半圈时视口至少挪了 40px）；没平移就是在量一张静止的画布。
  if (moved < 40) return { skipped: `平移手势走到半圈视口只挪了 ${Math.round(moved)}px，画布没跟着平移` }
  return { raw, panMovedPx: Math.round(moved), ...main }
}

/**
 * ⑧ 多个节点同时在生成时平移画布。准备（不计时，每个 App 一次）：用加节点条建 6 张视频卡，各写一句提示词点「生成」，
 * 本机假供应商受理后一直回「生成中」（不放行），于是整段采样里 6 个任务都在主进程的队列 / 轮询里。
 * 用视频不用图片：快道（云端生图）的轮询硬上限是 2 分钟，到点按设计落「可找回」（catalogTaskActions 的 resolvePollBudget），
 * 一组采样还没量完图片卡就已经不在生成中了；慢道（视频）是 20 分钟，也正是用户「好几条视频同时在跑」的那个现场。
 */
async function panWhileGenerating(page, ctx) {
  const provider = ctx.extras.provider
  if (!ctx.state.generating) {
    const generate = uiText('zh-CN', 'generationCommon.composer.generateAsset')
    for (let index = 0; index < GENERATING_NODES; index += 1) {
      const before = provider.jobs.length
      await addCanvasNode(page, 'video')
      await revealArrivals(page)
      const editor = page.locator('[data-composer-host="canvas"] .ProseMirror[contenteditable="true"]:visible').first()
      await editor.waitFor({ timeout: 20_000 })
      await editor.fill(`perf generating ${index + 1}: a girl looking at the bridge by the river at dusk`)
      await page.locator('[data-composer-host="canvas"]').getByRole('button', { name: generate, exact: true }).first().click()
      const deadline = Date.now() + 30_000
      while (Date.now() < deadline && provider.jobs.length <= before) await sleep(page, 200)
      if (provider.jobs.length <= before) throw new Error(`第 ${index + 1} 张卡点「生成」后假供应商没收到任务`)
    }
    await clearSelection(page)
    ctx.state.generating = true
  }
  // 前提：6 张卡此刻都还在「生成中」——按画布数据的状态数（等待面只挂在视口里的卡上，数 DOM 会漏）。
  const statuses = await page.evaluate(() => {
    const counts = {}
    for (const node of window.__nomiCanvasStore?.getState().nodes ?? []) {
      if (!node.status || node.status === 'success' || node.status === 'idle') continue
      counts[node.status] = (counts[node.status] || 0) + 1
    }
    return counts
  })
  const running = (statuses.running || 0) + (statuses.queued || 0)
  if (running < GENERATING_NODES) return { skipped: `只有 ${running} 张卡在生成中（要 ${GENERATING_NODES} 张）；画布上各状态：${JSON.stringify(statuses)}` }
  const result = await panCircle(page, ctx)
  return { ...result, generating: running, jobs: provider.jobs.length, path: `pan while ${running} generating` }
}

/**
 * ⑨ Agent 流式输出时平移画布。每次采样：在生成页的 Agent 面板发一句话，本机假模型约 4 秒慢慢吐一段长正文；
 * 第一段字出现在面板里之后开始平移。
 */
async function panWhileAgentStreaming(page, ctx) {
  const panel = '[data-agent-resident="true"][data-agent-panel="true"][data-agent-surface="generation"]'
  await clearSelection(page)
  await ensureAgentPanelOpen(page)
  const input = page.locator(`${panel} [data-v4-control="input"]`).first()
  const assistantSelector = `${panel} [data-v4-block="assistant"]`
  // 上一轮的回答块还在面板里：要盯的是这一轮新长出来的那一块，不是 .last() 碰巧指到的旧块。
  const before = await page.locator(assistantSelector).count()
  await input.click()
  await input.fill(`perf stream ${ctx.runIndex}: describe the next shot`)
  await page.locator(`${panel} [data-v4-control="send"]`).first().click()
  await page.waitForFunction(({ selector, count }) => document.querySelectorAll(selector).length > count && (document.querySelectorAll(selector)[count].textContent?.length ?? 0) > 0, { selector: assistantSelector, count: before }, { timeout: 30_000 })
  const assistant = page.locator(assistantSelector).nth(before)
  const charsBefore = await assistant.evaluate((element) => element.textContent?.length ?? 0)
  const result = await panCircle(page, ctx)
  const charsAfter = await assistant.evaluate((element) => element.textContent?.length ?? 0)
  // 等这一轮吐完再进下一次采样：下一次要从「没有在流式」的同一起点开始。
  await page.locator(`${panel} [data-v4-block="composer"][data-mode="running"]`).first().waitFor({ state: 'hidden', timeout: 60_000 })
  // 前提：平移的那 2 秒里正文确实在往外吐（字数在涨）；吐完了才平移就不是这个场景。
  if (charsAfter - charsBefore < 100) return { skipped: `平移期间 Agent 正文只多了 ${charsAfter - charsBefore} 个字，不是在流式输出时操作` }
  return { ...result, streamedCharsDuringPan: charsAfter - charsBefore, path: 'pan while agent streaming' }
}

// ——— Agent 对话：发送到看见、长对话滚动（设计卡 docs/plan/2026-11-09-agent-conversation-stick-to-bottom.md ★7）————————

const CHAT_FLOW = `${CHAT_PANEL} [data-v4-flow="true"]`

/** 每个 App 一次：到创作页、展开面板、等旧版对话迁进来（流里有用户气泡）。 */
async function ensureChat(page, ctx) {
  if (ctx.state.chatReady) return
  await switchTo(page, 'creation')
  await ensureAgentPanelOpen(page)
  await page.locator(`${CHAT_FLOW} [data-v4-block="user"]`).first().waitFor({ state: 'attached', timeout: 60_000 })
  await sleep(page, 800)
  ctx.state.chatReady = true
}

/**
 * 发送到看见：输入框里写好一句，按回车（keydown 起表）→ 自己那句气泡出现在对话流的可见区里，再过两帧停表。
 * 每次采样等这一轮回答落地再进下一次，起点一样（停在底部、没有在跑的回合）。
 */
async function chatSendVisible(page, ctx) {
  await ensureChat(page, ctx)
  const marker = `perf-send-${ctx.runIndex}`
  const input = page.locator(`${CHAT_PANEL} [data-v4-control="input"]`).first()
  await input.click()
  await input.fill(`${marker} 下一镜怎么拍`)
  await sleep(page, 200)
  await ctx.startWindow(page)
  await armResponse(page, { trigger: 'keydown', predicate: 'chatBubbleVisible', arg: { flow: CHAT_FLOW, marker } })
  await input.press('Enter')
  const response = await takeResponse(page)
  const raw = await ctx.stopWindow(page)
  await page.locator(`${CHAT_PANEL} [data-v4-block="composer"][data-mode="running"]`).first().waitFor({ state: 'hidden', timeout: 60_000 })
  await sleep(page, 400)
  const mountedCards = await page.locator(`${CHAT_FLOW} [data-v4-block]`).count()
  return { raw, responseMs: response.ms, mountedCards, path: 'composer Enter → own bubble visible' }
}

/**
 * 长对话滚动：先把旧消息一页页全加载出来（翻到顶 = 「加载更早」），再在 5 秒里从顶匀速滚到底（每帧写一次滚动位置），量帧间隔和长任务。
 * cpuThrottle 时被测窗口里 CPU 降速（CDP Emulation.setCPUThrottlingRate），模拟弱机器。
 */
async function chatScroll(page, ctx, { cpuThrottle } = {}) {
  await ensureChat(page, ctx)
  const flow = page.locator(CHAT_FLOW).first()
  if (!ctx.state.chatAllLoaded) {
    let previous = -1
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const count = await page.locator(`${CHAT_FLOW} [data-v4-block]`).count()
      if (count === previous) break
      previous = count
      await flow.evaluate((node) => { node.scrollTop = 0; node.dispatchEvent(new Event('scroll')) })
      await sleep(page, 700)
    }
    ctx.state.chatAllLoaded = true
  }
  const mountedCards = await page.locator(`${CHAT_FLOW} [data-v4-block]`).count()
  await flow.evaluate((node) => { node.scrollTop = 0 })
  await sleep(page, 500)
  const session = cpuThrottle ? await ctx.app.context().newCDPSession(page) : null
  if (session) await session.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle })
  await ctx.startWindow(page)
  const scrolledPx = await flow.evaluate((node, durationMs) => new Promise((resolve) => {
    const from = node.scrollTop
    const to = node.scrollHeight - node.clientHeight
    const started = performance.now()
    const step = () => {
      const progress = Math.min(1, (performance.now() - started) / durationMs)
      node.scrollTop = from + (to - from) * progress
      if (progress < 1) requestAnimationFrame(step)
      else resolve(Math.round(node.scrollTop - from))
    }
    requestAnimationFrame(step)
  }), CHAT_SCROLL_MS)
  const raw = await ctx.stopWindow(page)
  if (session) {
    await session.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await session.detach()
  }
  // 前提：真的滚过了好几屏（对话没迁进来、只加载了一页，量的就不是长对话）。
  if (mountedCards < 200) return { skipped: `对话流里只有 ${mountedCards} 块，旧消息没全加载出来` }
  return { raw, scrolledPx, mountedCards, path: `scroll ${mountedCards} blocks top → bottom in ${CHAT_SCROLL_MS}ms` }
}

// ——— 技能库 / 提示词库（左栏抽屉；设计卡 ★7）——————————————————————————————————————

const LIBRARY_RAIL = (item) => `[data-shell-rail-item="${item}"]`
const LIBRARY_DRAWER = (item) => `[data-shell-drawer="${item}"]`
const LIBRARY_QUERY = 'cinematic'
// 滚动量的最坏情况：一个几乎人人都中的字母，所有组全部摊开（约 1400 张卡、两列 700 行），不是只露一行的首页。
const LIBRARY_SCROLL_QUERY = 'e'

/** 数这一段里浏览器发出的媒体请求（Playwright request 事件里 image / media 类型；被网络闸拦下的远端也算发出去了）。 */
function countMediaRequests(page) {
  const urls = []
  const listener = (request) => {
    const type = request.resourceType()
    if (type === 'image' || type === 'media') urls.push(request.url())
  }
  page.on('request', listener)
  return () => {
    page.off('request', listener)
    const remote = urls.filter((url) => /^https?:/i.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/i.test(url))
    return { total: urls.length, remote: remote.length }
  }
}

async function closeLibraryDrawer(page, item) {
  if (await page.locator(LIBRARY_DRAWER(item)).count()) {
    await page.locator(LIBRARY_RAIL(item)).first().click()
    await page.locator(LIBRARY_DRAWER(item)).waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
  }
  await sleep(page, 300)
}

async function ensureLibraryDrawer(page, item, card) {
  if (!(await page.locator(LIBRARY_DRAWER(item)).count())) await page.locator(LIBRARY_RAIL(item)).first().click()
  await page.locator(`${LIBRARY_DRAWER(item)} ${card}`).first().waitFor({ timeout: 30_000 })
}

/** 抽屉里此刻挂着几张卡、几张在视口里、挂着几个媒体元素（虚拟列表只挂视口附近的；收起的组、屏外的卡不挂）。 */
async function libraryMounted(page, item) {
  return page.evaluate((selector) => {
    const drawer = document.querySelector(selector)
    const scroll = drawer?.querySelector('[data-library-scroll]')
    const box = scroll?.getBoundingClientRect()
    const cards = [...(drawer?.querySelectorAll('[data-skill-card], [data-prompt-card]') ?? [])]
    const visibleCards = box ? cards.filter((card) => {
      const rect = card.getBoundingClientRect()
      return rect.bottom > box.top && rect.top < box.bottom
    }).length : 0
    return { cards: cards.length, visibleCards, media: drawer ? drawer.querySelectorAll('img[src], video[src]').length : 0 }
  }, LIBRARY_DRAWER(item))
}

/**
 * 点左栏「Skill」/「提示词」→ 抽屉里第一张卡可见再过两帧（responseTimer 的 libraryDrawerReady）。
 * 这个 App 里第一次打开（拉懒加载块、读库）单独记 coldResponseMs；媒体请求数从点下去数到首屏画完后 600ms。
 */
async function libraryOpen(page, ctx, item) {
  await closeLibraryDrawer(page, item)
  const stopCounting = countMediaRequests(page)
  await armResponse(page, { predicate: 'libraryDrawerReady', arg: item })
  await ctx.startWindow(page)
  await page.locator(LIBRARY_RAIL(item)).first().click()
  const response = await takeResponse(page)
  await sleep(page, 600)
  const raw = await ctx.stopWindow(page)
  const requests = stopCounting()
  const mounted = await libraryMounted(page, item)
  if (ctx.state.coldResponseMs === undefined) ctx.state.coldResponseMs = response.ms
  await closeLibraryDrawer(page, item)
  return {
    raw,
    responseMs: response.ms,
    coldResponseMs: ctx.state.coldResponseMs,
    mediaRequests: requests.total,
    remoteMediaRequests: requests.remote,
    mountedMedia: mounted.media,
    mountedCards: mounted.cards,
    visibleCards: mounted.visibleCards,
    path: `rail → ${item} drawer${ctx.extras?.publicPrompts ? `（公开库 ${ctx.extras.publicPrompts} 条）` : ''}`,
  }
}

/** 提示词抽屉搜索：逐键打「cinematic」，每一键「keydown → 输入框和列表都换成这一键的结果再过两帧」，主数取 p95。 */
async function librarySearch(page, ctx) {
  await ensureLibraryDrawer(page, 'prompts', '[data-prompt-card]')
  const input = page.locator(`${LIBRARY_DRAWER('prompts')} input[type="search"]`).first()
  await input.fill('')
  await sleep(page, 400)
  await input.click()
  const times = []
  let typed = ''
  await ctx.startWindow(page)
  for (const char of LIBRARY_QUERY) {
    typed += char
    await armResponse(page, { trigger: 'keydown', predicate: 'libraryQueryShown', arg: { item: 'prompts', query: typed } })
    await page.keyboard.type(char)
    times.push((await takeResponse(page)).ms)
  }
  const raw = await ctx.stopWindow(page)
  const matchedCards = await page.locator(`${LIBRARY_DRAWER('prompts')} [data-prompt-card]`).count()
  await input.fill('')
  await sleep(page, 300)
  return {
    raw,
    responseMs: quantile(times, 0.95),
    keyMaxMs: round(Math.max(...times)),
    keys: times.length,
    matchedCards,
    path: `prompts drawer search「${LIBRARY_QUERY}」（公开库 ${ctx.extras?.publicPrompts ?? 0} 条）`,
  }
}

/** 提示词抽屉滚动：搜一个几乎全中的字母（所有组摊开、约 1400 张卡），在列表上滚轮往下 40 格，量帧间隔与长任务。 */
async function libraryScroll(page, ctx) {
  await ensureLibraryDrawer(page, 'prompts', '[data-prompt-card]')
  const input = page.locator(`${LIBRARY_DRAWER('prompts')} input[type="search"]`).first()
  if ((await input.inputValue()) !== LIBRARY_SCROLL_QUERY) {
    await input.fill(LIBRARY_SCROLL_QUERY)
    await sleep(page, 600)
  }
  const scroll = page.locator(`${LIBRARY_DRAWER('prompts')} [data-library-scroll]`).first()
  await scroll.evaluate((element) => { element.scrollTop = 0 })
  await sleep(page, 500)
  const box = await scroll.boundingBox()
  if (!box) return { skipped: '提示词抽屉的列表没有挂上' }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await ctx.startWindow(page)
  for (let step = 0; step < 40; step += 1) {
    await page.mouse.wheel(0, 240)
    await sleep(page, 16)
  }
  await sleep(page, 300)
  const raw = await ctx.stopWindow(page)
  const scrolledPx = await scroll.evaluate((element) => Math.round(element.scrollTop))
  const mounted = await libraryMounted(page, 'prompts')
  if (scrolledPx < 2000) return { skipped: `列表只滚了 ${scrolledPx}px，不是在长列表上滚` }
  return { raw, scrolledPx, mountedCards: mounted.cards, mountedMedia: mounted.media, path: `prompts drawer scroll（搜「${LIBRARY_SCROLL_QUERY}」全部摊开，公开库 ${ctx.extras?.publicPrompts ?? 0} 条）` }
}

// ——— D2 付费卡：卡上的指向元素 ↔ 画布节点 ——————————————————————————————————————

/**
 * 卡（每个 App 一次，不计时；落在预热那一次采样里）：本机假 Agent 起草 12 镜文生视频、`generate` 把它们摆上卡
 * （和走查同一个起草器），组指向先展开（5 个起折叠，最后一格盖「还有 N 个」，点它是展开不是定位）。
 * 起草多出 12 个节点：重新「适应视图」。200 + 12 个节点在最小缩放（0.2）下装不满视口（适应视图只挂得上约 170 个），
 * 卡上那几镜的节点不一定都挂着——要节点在画布上看得见的那一步（悬停亮）只在挂着的那几镜里轮换。
 */
async function ensureSpendCard(page, ctx) {
  if (ctx.state.spendCard) return ctx.state.spendCard
  const kit = await import('../../ux/_spendCardWalk.mjs')
  await clearSelection(page)
  await ensureAgentPanelOpen(page)
  const present = kit.createPresenter('PERF_SPEND_CARD')
  const { card } = await present({ fixture: ctx.extras.provider, report: {} }, page, {
    kind: 'video', model: SPEND_CARD_CANDIDATE,
    shots: (tag) => Array.from({ length: SPEND_CARD_SHOTS }, (_, index) => ({
      title: `${tag} 镜 ${index + 1}`, prompt: `${tag} 第 ${index + 1} 镜：雨夜的站台，列车进站的灯扫过积水`,
    })),
  })
  await kit.unfoldPointers(card, '性能场景')
  const ids = await kit.offerRows(card).locator(kit.POINTER).evaluateAll((elements) => elements.map((element) => element.getAttribute('data-node-pointer-id')))
  await canvasFitViewButton(page).click()
  await sleep(page, 1200)
  ctx.state.spendCard = { card, ids, kit }
  return ctx.state.spendCard
}

/** 卡上这一镜缩略图的正中（像人那样指着画面点；先滚进视野）。那一点上真是这个指向元素才算，被别的东西压着就返回 null。 */
async function pointerPoint(page, spend, nodeId) {
  const face = spend.kit.pointerFace(spend.card, nodeId)
  await face.scrollIntoViewIfNeeded()
  const box = await face.boundingBox()
  if (!box) return null
  const point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-node-pointer-id]')?.getAttribute('data-node-pointer-id') ?? null, point)
  return hit === nodeId ? point : null
}

/** 视口此刻的变换（React Flow 写在 .react-flow__viewport 的内联样式上）。 */
function viewportTransform(page) {
  return page.evaluate(() => document.querySelector('.react-flow__viewport')?.style.transform ?? null)
}

/**
 * 等对焦滑完：视口连续三帧读到同一个变换、目标节点整个落在舞台里。返回那一刻的页内时间戳（5 秒内没停下 = null）。
 * 「连续三帧」会多算至多两帧——这个数只看，不进预算。
 */
function focusSettledAt(page, nodeId) {
  return page.evaluate((id) => new Promise((resolve) => {
    const deadline = performance.now() + 5000
    let previous = null
    let still = 0
    const tick = () => {
      const transform = document.querySelector('.react-flow__viewport')?.style.transform ?? null
      const stage = document.querySelector('.generation-canvas-v2__stage')?.getBoundingClientRect()
      const rect = document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect()
      const inside = Boolean(stage && rect) && rect.left >= stage.left && rect.right <= stage.right && rect.top >= stage.top && rect.bottom <= stage.bottom
      still = transform !== null && transform === previous ? still + 1 : 0
      previous = transform
      if (still >= 2 && inside) { resolve(performance.now()); return }
      if (performance.now() > deadline) { resolve(null); return }
      requestAnimationFrame(tick)
    }
    tick()
  }), nodeId)
}

/** 上一次 arm 的结果；判据超时就收掉帧窗口、交回原因（这一次采样不作数，不拖垮整组）。 */
async function takeOrSkip(page, ctx, label) {
  try {
    return { response: await takeResponse(page) }
  } catch (error) {
    await ctx.stopWindow(page).catch(() => undefined)
    return { skipped: `${label}：${error?.message || error}` }
  }
}

/** 卡上那几镜里，此刻节点挂在画布上的（按卡上顺序）。 */
function mountedShotIds(page, ids) {
  return page.evaluate((list) => list.filter((id) => Boolean(document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"] .generation-canvas-react-flow__node-shell`))), ids)
}

/**
 * 聊天里的指向元素（D2，NodePointer 板 A3 / A4）：最坏规模 200 个有图节点 + 一张 12 镜的卡（展开后全露）。
 * 每次采样在「适应视图之后节点挂在画布上的那几镜」里换一镜（没挂的节点悬停了也亮不给人看）：
 *   ① 悬停卡上这一镜的缩略图 → 画布上那个节点外壳亮（hoverResponseMs）；
 *   ② 点它 → 那个节点闪、画布开始对焦（clickResponseMs）。对焦滑完（220ms 的滑动是设计，不是延迟）另记 focusSettledMs，只看。
 * 主数取 ①② 里慢的那一下；长任务按整个窗口（悬停 → 点 → 滑完）数。
 */
async function pointerHoverFocus(page, ctx) {
  const spend = await ensureSpendCard(page, ctx)
  if (spend.ids.length < SPEND_CARD_SHOTS) return { skipped: `卡上只有 ${spend.ids.length} 个指向元素（要 ${SPEND_CARD_SHOTS} 个）` }
  // 鼠标先挪开（停在窗口左上角），上一次的悬停 / 闪都退掉。
  await page.mouse.move(2, 2)
  await sleep(page, 300)
  const mounted = await mountedShotIds(page, spend.ids)
  if (!mounted.length) return { skipped: `适应视图之后卡上 ${spend.ids.length} 镜的节点一个都没挂在画布上` }
  const nodeId = mounted[ctx.runIndex % mounted.length]
  const index = spend.ids.indexOf(nodeId)
  const point = await pointerPoint(page, spend, nodeId)
  if (!point) return { skipped: `卡上第 ${index + 1} 镜的缩略图正中点不到（被别的东西压着，或不在视野里）` }
  await page.mouse.move(2, 2)
  await ctx.startWindow(page)
  await armResponse(page, { trigger: 'pointerover', predicate: 'pointerNodeLit', arg: nodeId, timeoutMs: 5000 })
  await page.mouse.move(point.x, point.y)
  const hover = await takeOrSkip(page, ctx, '悬停之后画布节点没亮')
  if (hover.skipped) return hover
  await page.mouse.move(2, 2)
  await sleep(page, 300)
  await armResponse(page, { predicate: 'pointerFocusStarted', arg: { nodeId, before: await viewportTransform(page) }, timeoutMs: 5000 })
  await page.mouse.click(point.x, point.y)
  const click = await takeOrSkip(page, ctx, '点了之后节点没闪 / 画布没动')
  if (click.skipped) return click
  const settledAt = await focusSettledAt(page, nodeId)
  const raw = await ctx.stopWindow(page)
  // 收尾：闪退掉、生成框收起，下一次采样（换一镜）从「无选中 + 适应视图」开始。
  await sleep(page, 400)
  await page.keyboard.press('Escape')
  await sleep(page, 300)
  return {
    raw,
    responseMs: Math.max(hover.response.ms, click.response.ms),
    hoverResponseMs: hover.response.ms,
    clickResponseMs: click.response.ms,
    focusSettledMs: settledAt === null ? null : round(settledAt - click.response.t0),
    storeWrites: click.response.storeWrites,
    selected: 1,
    path: `卡上第 ${index + 1}/${spend.ids.length} 镜（画布上挂着 ${mounted.length} 镜）：悬停 → 节点亮；点 → 闪 + 对焦`,
  }
}

/** 比例住在哪个键上随模型而变（同 _spendCardWalk.aspectOf 的找法）。逐镜不同时，卡上摘要那一行列的就是它。 */
const ASPECT_PARAMETER_KEYS = ['aspect_ratio', 'size', 'ratio', 'image_size']

/**
 * 节点上改参数 → 卡上这一镜自己那一行跟着变（D2：卡从节点现算，不留第二份）。最坏规模同上（200 个节点 + 12 镜的卡），
 * 每次采样固定在卡上第一镜：点它（画布对焦、生成框为它打开）→ 点生成框的参数摘要开面板（这几步不计时）→ 点比例那一样里
 * 当前没选中的第一个选项（每次采样都把它换到另一个值，所以一定有变化），到对话里那一组中这一镜那一行的第二行换了字再过两帧（responseMs）。
 * 不再等确认条上的共同参数那一行：改过一次之后比例不再是共同项，换别的镜它就不会变（2026-11-15 付费确认拆开之后第 1 到 5 次全部超时）。
 */
async function spendCardNodeEditRefresh(page, ctx) {
  const spend = await ensureSpendCard(page, ctx)
  const { kit } = spend
  const index = 0
  const nodeId = spend.ids[index]
  const point = await pointerPoint(page, spend, nodeId)
  if (!point) return { skipped: `卡上第 ${index + 1} 镜的缩略图正中点不到（被别的东西压着，或不在视野里）` }
  await page.mouse.click(point.x, point.y)
  const composer = page.locator(`${kit.canvasNode(nodeId)} ${kit.NODE_COMPOSER}`).first()
  await composer.waitFor({ state: 'visible', timeout: 20_000 })
  await focusSettledAt(page, nodeId)
  await sleep(page, 400)
  await composer.locator('[data-parameter-summary]').first().click()
  const panel = page.locator('[data-agent-parameter-panel="true"]').first()
  await panel.waitFor({ state: 'visible', timeout: 10_000 })
  let option = null
  let key = null
  for (const candidate of ASPECT_PARAMETER_KEYS) {
    const found = panel.locator(`[data-agent-parameter-control="${candidate}"] [role="radio"][aria-checked="false"]:not([disabled])`).first()
    if (await found.count()) { option = found; key = candidate; break }
  }
  if (!option) {
    const controls = await panel.locator('[data-agent-parameter-control]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-agent-parameter-control')))
    await page.keyboard.press('Escape')
    return { skipped: `参数面板里没有可换的比例选项（面板里的控件：${controls.join('、') || '无'}）` }
  }
  // 这一镜那一行的第二行从节点现算：改了它的比例，那一行就换字（改回去时第二行消失，也是换字）。
  const rows = kit.OFFER_ROWS
  const rowDetail = () => page.evaluate(({ rowsSelector, id }) => {
    const row = document.querySelector(`${rowsSelector} [data-node-pointer-id="${CSS.escape(id)}"]`)
    return row?.querySelector('[data-node-pointer-detail]')?.textContent?.trim() ?? null
  }, { rowsSelector: rows, id: nodeId })
  const before = await rowDetail()
  await option.scrollIntoViewIfNeeded()
  await armResponse(page, { predicate: 'spendShotRowChanged', arg: { rows, nodeId, before: before ?? '' }, timeoutMs: 5000 })
  await ctx.startWindow(page)
  await option.click()
  const changed = await takeOrSkip(page, ctx, `改了节点上的「${key}」，卡上这一镜那一行没变`)
  if (changed.skipped) return changed
  const raw = await ctx.stopWindow(page)
  const after = await rowDetail()
  // 收尾：面板收起、生成框收起，下一次采样从「无选中 + 适应视图」开始。
  await page.keyboard.press('Escape')
  await sleep(page, 200)
  await page.keyboard.press('Escape')
  await sleep(page, 300)
  return {
    raw,
    responseMs: changed.response.ms,
    storeWrites: changed.response.storeWrites,
    selected: 1,
    path: `卡上第 ${index + 1}/${spend.ids.length} 镜的节点改「${key}」→ 那一镜这一行「${before ?? ''}」→「${after ?? ''}」`,
  }
}

/**
 * 付费确认拆开（设计卡 docs/plan/2026-11-15-spend-ask-split.md ★7）：最坏规模 200 个有图节点 + 一次出价 40 镜。
 * 每次采样都是一份新出价（不计时）：上一份还开着就按「取消」收掉，再让 Agent 起草 40 镜、摆上确认条——对话里新那一组是折起的
 *   （露 4 行 +「还有 36 个镜头」）。面板收成小球时仍挂在 DOM 里，收起再打开不会让那一组回到折起，所以只能每次出新的。
 *   「取消」不删节点（09-21 Q3），所以收掉之后把上一份那 40 个节点从画布 store 删掉，每次采样的画布都是 200 + 40 个节点
 *   （不删的话节点越积越多，适应视图缩到远景，节点外壳不挂，悬停量不到）。
 *   ① 点「还有 36 个镜头」→ 40 行全画出来（expandResponseMs）；
 *   ② 鼠标停到最后一行 → 画布上那个节点外壳亮（hoverResponseMs；节点没挂在画布上就换一行往前找挂着的）。
 * 主数取 ①② 里慢的那一下；长任务按整个窗口数。
 */
async function freshSpendRows(page, ctx) {
  const kit = await import('../../ux/_spendCardWalk.mjs')
  const prior = ctx.state.spendRows
  if (prior) {
    // 工具回执可能先到。等本轮答复上屏、输入框退出运行态，再清理上一批并发下一轮。
    await prior.card.locator(kit.CARD_CANCEL).click()
    await Promise.all([prior.turnDone.received, prior.waitForTurnEnd()])
    await page.locator(kit.SPEND_CARD).waitFor({ state: 'detached', timeout: 15000 })
    await page.evaluate((ids) => {
      const store = window.__nomiCanvasStore
      for (const id of ids) store.getState().deleteNode(id)
    }, prior.ids ?? [])
  }
  await clearSelection(page)
  await ensureAgentPanelOpen(page)
  const present = ctx.state.spendRowsPresent ??= kit.createPresenter('PERF_SPEND_ROWS')
  const { card, turnDone, waitForTurnEnd } = await present({ fixture: ctx.extras.provider, report: {} }, page, {
    kind: 'video', model: SPEND_CARD_CANDIDATE,
    shots: (tag) => Array.from({ length: SPEND_ROWS_MAX_SHOTS }, (_, index) => ({
      title: `${tag} 镜 ${index + 1}`, prompt: `${tag} 第 ${index + 1} 镜：雨夜的站台，列车进站的灯扫过积水`,
    })),
  })
  await canvasFitViewButton(page).click()
  await sleep(page, 1200)
  ctx.state.spendRows = { card, turnDone, waitForTurnEnd, kit, ids: [] }
  return ctx.state.spendRows
}

async function spendRowsExpandHover(page, ctx) {
  const { kit } = await freshSpendRows(page, ctx)
  const rows = kit.offerRows(page)
  const more = rows.locator('[data-node-pointer-more]').first()
  if (!(await more.count())) return { skipped: '新出的 40 镜那一组没有折起（没有「还有 N 个镜头」可点）' }
  const hidden = Number(await more.getAttribute('data-node-pointer-more'))
  const total = (await rows.locator(kit.POINTER).count()) + hidden
  if (total < SPEND_ROWS_MAX_SHOTS) return { skipped: `那一组只有 ${total} 镜（要 ${SPEND_ROWS_MAX_SHOTS} 镜）` }
  await page.mouse.move(2, 2)
  await sleep(page, 300)
  await more.scrollIntoViewIfNeeded()
  await ctx.startWindow(page)
  await armResponse(page, { predicate: 'offerRowsShown', arg: total, timeoutMs: 5000 })
  await more.click()
  const expand = await takeOrSkip(page, ctx, `点「还有 ${hidden} 个镜头」之后 ${total} 行没全画出来`)
  if (expand.skipped) return expand
  const ids = await rows.locator(kit.POINTER).evaluateAll((elements) => elements.map((element) => element.getAttribute('data-node-pointer-id')))
  ctx.state.spendRows.ids = ids
  const mounted = await mountedShotIds(page, ids)
  const nodeId = mounted.at(-1)
  if (!nodeId) { await ctx.stopWindow(page); return { skipped: '40 镜的节点一个都没挂在画布上' } }
  const row = rows.locator(kit.pointerOf(nodeId)).first()
  await row.scrollIntoViewIfNeeded()
  const box = await row.boundingBox()
  if (!box) { await ctx.stopWindow(page); return { skipped: `第 ${nodeId} 那一行量不到位置` } }
  await armResponse(page, { trigger: 'pointerover', predicate: 'pointerNodeLit', arg: nodeId, timeoutMs: 5000 })
  await page.mouse.move(Math.round(box.x + box.width / 3), Math.round(box.y + box.height / 2))
  const hover = await takeOrSkip(page, ctx, '悬停那一行之后画布节点没亮')
  if (hover.skipped) return hover
  const raw = await ctx.stopWindow(page)
  await page.mouse.move(2, 2)
  await sleep(page, 300)
  const order = ids.indexOf(nodeId) + 1
  return {
    raw,
    responseMs: Math.max(expand.response.ms, hover.response.ms),
    expandResponseMs: expand.response.ms,
    hoverResponseMs: hover.response.ms,
    storeWrites: hover.response.storeWrites,
    selected: 0,
    path: `对话里那一组 ${total} 镜：点「还有 ${hidden} 个镜头」→ 全露；停在第 ${order} 行 → 节点亮（画布上挂着 ${mounted.length} 镜）`,
  }
}

/** Preparation seeds only the real queue; each measured settlement uses its existing action. */
async function listQueueSettle(page, ctx) {
  await clearSelection(page)
  await page.locator('[data-generation-view-switcher]').first().click()
  await page.locator('[data-list-card]').first().waitFor()
  const count = await page.evaluate(() => window.__nomiCanvasStore.getState().nodes.filter(node => node.kind === 'image' || node.kind === 'video').length)
  if (count < 180) throw new Error(`Expected roughly 190 list cards, received ${count}`)
  await page.waitForFunction(() => document.querySelectorAll('[data-list-card]').length >= 20)
  const ids = await page.locator('[data-list-card]').evaluateAll(cards => cards.slice(0, 20).map(card => card.dataset.listCard))
  const batchId = await page.evaluate(ids => {
    const queue = window.__nomiQueueStore
    queue.setState({ entries: [], batches: {} })
    const projectId = new URLSearchParams(location.hash.split('?')[1] ?? '').get('projectId')
    if (!projectId) throw new Error('The benchmark project is not open')
    return queue.getState().enqueueBatch([ids], projectId)
  }, ids)
  await page.locator(`[data-list-card="${ids[19]}"] [data-list-status="queued"]`).waitFor()
  const times = []
  await ctx.startWindow(page)
  for (const id of ids) {
    await armResponse(page, { trigger: 'nomi-perf-queue-settle', predicate: 'listQueueSettled', arg: id })
    await page.evaluate(({ id, batchId }) => {
      document.dispatchEvent(new Event('nomi-perf-queue-settle'))
      window.__nomiQueueStore.getState().markSettled(batchId, id, 'success')
    }, { id, batchId })
    times.push((await takeResponse(page)).ms)
  }
  const raw = await ctx.stopWindow(page)
  await page.locator('[data-generation-view-switcher]').first().click()
  return { raw, responseMs: Math.max(...times), queueSettled: ids.length, listCards: count, path: '20 real queue settlements → visible list labels + two frames' }
}

/**
 * T-5 连接 APIMart 整窗平级页打开（设计卡 docs/plan/2026-11-24-t5-onboarding-s7b.md ★7）：
 * 从项目画布触发统一入口 `nomi-open-apimart-connect`（与生成框「连接模型」/ 设置 › 模型 › APIMart / 项目库主卡同源）→
 * 整窗大页主按钮与 Key 输入框可见再过两帧（`apimartConnectReady`），并校验零公网媒体请求；采样完按 Esc 返回原工作区以便重复 5 轮。
 */
async function onboardingConnectOpen(page, ctx) {
  if (await page.locator('[data-apimart-connect-page]').count()) {
    await page.keyboard.press('Escape')
    await page.locator('[data-apimart-connect-page]').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
    await sleep(page, 200)
  }
  await openModelSettings(page, { label: '准备测量连接 APIMart 整窗页打开响应' })
  const apimartRowBtn = page.locator('[data-model-home-available="apimart"]').first()
  await apimartRowBtn.waitFor({ state: 'visible', timeout: 15_000 })
  await sleep(page, 150)

  const stopCounting = countMediaRequests(page)
  await armResponse(page, { trigger: 'click', predicate: 'apimartConnectReady' })
  await ctx.startWindow(page)
  await apimartRowBtn.click()
  const response = await takeResponse(page)
  await sleep(page, 250)
  const raw = await ctx.stopWindow(page)
  const requests = stopCounting()
  if (ctx.state.coldResponseMs === undefined) ctx.state.coldResponseMs = response.ms
  await page.keyboard.press('Escape')
  await page.locator('[data-apimart-connect-page]').waitFor({ state: 'detached', timeout: 10_000 })
  await sleep(page, 200)
  return {
    raw,
    responseMs: response.ms,
    coldResponseMs: ctx.state.coldResponseMs,
    mediaRequests: requests.total,
    remoteMediaRequests: requests.remote,
    path: 'Settings › Models › APIMart click → full-window ApimartConnectPage ready + 2 frames',
  }
}
