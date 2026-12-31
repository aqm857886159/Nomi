import { formatCreatorWordsForCompaction } from './laneContextBudget.mjs'
import { renderSelectedSkillPrompt } from './laneSkillPrompt.mjs'
import { getDesktopLocale, setDesktopLocale } from '../desktopLocale'
import fs from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type JsonObject } from '@earendil-works/pi-ai'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { projectCanvasForAgent } from '../shared/agentCapabilities/canvasReadCompact'
import { canvasReadResultSchema } from '../shared/agentCapabilities/canvasRead'
import { projectTimelineReadResult } from '../shared/agentCapabilities/timelineRead'
import { describeGenerateOutcome } from '../shared/agentLane/generateOutcomeReceipt'
import type { LaneInputMessage } from '../shared/agentLane/laneDesktopContracts'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { bindLaneTool, type OpenLaneOptions } from './laneRuntimePort'
import { openLaneSession } from './laneSession.mjs'
import { openTidyingTalk } from '../../tests/agent-runtime/laneTidyFixture.mjs'

it('uses English skill instructions and bounded creator excerpts in an English session', () => {
  const previous = getDesktopLocale()
  try {
    setDesktopLocale('en')
    const skill = { name: 'demo', description: 'demo', content: 'Make a shot.', filePath: 'demo/SKILL.md' }
    for (const placement of ['before_body', 'after_body'] as const) {
      const prompt = renderSelectedSkillPrompt(skill, placement)
      expect(prompt).toContain('sole authority')
      expect(prompt).not.toMatch(/\p{Script=Han}/u)
    }
    const words = formatCreatorWordsForCompaction(Array.from({ length: 50 }, (_, seq) => ({
      id: String(seq), type: 'message', parentId: null, timestamp: seq, seq,
      message: { role: 'user', content: `Start ${'🎬'.repeat(800)} end`, timestamp: seq },
    })), 'later')
    expect(words).toMatch(/Turn 1: Start .*middle omitted.* end/)
    expect(words.length).toBeLessThanOrEqual(6000)
    expect(words).not.toMatch(/[\uD800-\uDFFF]/u)
  } finally { setDesktopLocale(previous) }
})

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

const FIXED_OVERHEAD_TOKENS = 27_000
// 这段 40 镜长对话真的会过整理线的窗口；自动 80% 时线在 80,000。
const CONTEXT_WINDOW = 100_000
const LINE = 80_000
const SHOTS = 40
const pad = (n: number) => String(n).padStart(2, '0')
/** 假供应商的数法，故意和 `laneContextMeter` 的估法不同。 */
const realTokens = (text: string): number => {
  let total = 0
  for (const ch of text) {
    total += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1.1 : 0.35
  }
  return Math.ceil(total)
}
const textOf = (message: AgentMessage): string => {
  if (message.role === 'compactionSummary') return message.summary
  if (!('content' in message)) return ''
  if (typeof message.content === 'string') return message.content
  if (!Array.isArray(message.content)) return ''
  return message.content
    .map((block) => (
      block.type === 'text'
        ? block.text
        : block.type === 'toolCall'
          ? block.name + JSON.stringify(block.arguments)
          : ''
    ))
    .join('')
}

const commonPrefixLength = (a: string, b: string): number => {
  const limit = Math.min(a.length, b.length)
  let index = 0
  while (index < limit && a.charCodeAt(index) === b.charCodeAt(index)) index += 1
  return index
}

const M = {
  budget: '这条片子总共别超过 50 块',
  style: '全片不要霓虹色',
  shotRule: '镜 04 必须俯拍',
  reject: '镜 07 第 2 版不要，外婆的脸太老',
} as const

const OVERSIZED_MARKER = 'UNIQUE_PASTED_FULL_SCRIPT_BODY_NEVER_HALF_CUT'
const OVERSIZED_UTTERANCE = `整本剧本如下：${'清晨的旧城街口阿川和外婆在早餐铺前告别，蒸汽升起，侧逆光。'.repeat(120)}${OVERSIZED_MARKER}`

const SHOT_PROMPT = (n: number) =>
  `清晨的旧城街口，${n % 2 ? '少年阿川' : '外婆'}站在早餐铺前，蒸汽从笼屉里升起，侧逆光勾出发丝，35mm 镜头，中景，缓慢推近。背景有骑车经过的邻居，色调偏暖，胶片颗粒。镜号备注 ${n}，衣服是洗旧的蓝布衫，鞋上有泥，手里攥着一张折过的车票，眼神看向画外右侧。`

const tools = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].map((spec) => bindLaneTool(spec, async () => { throw new Error('这里只回放记录，不真跑工具') }))

interface LongChatOptions {
  withOversizedTurn5?: boolean
  blockCompaction?: boolean
}

async function runFortyShotLongChat(opts: LongChatOptions = {}) {
  const projectDir = makeTempDir('nomi-keeps-creator-words-')
  tempDirs.push(projectDir)
  const opened = await openLaneSession({ projectDir, laneName: 'main' })
  const { session } = opened

  const faux = fauxProvider({
    provider: 'fixture',
    models: [{ id: 'chat', contextWindow: CONTEXT_WINDOW, maxTokens: 4_096 }],
  })
  const providerContent = vi.fn(async (msg: LaneInputMessage) => msg.content)
  const options: OpenLaneOptions = {
    projectDir,
    tools,
    systemPrompt: 'sys',
    fetch: globalThis.fetch,
    model: {
      kind: 'openai-compatible',
      providerId: 'fixture',
      modelId: 'chat',
      baseURL: 'https://fixture.invalid',
      authType: 'none',
      contextWindow: CONTEXT_WINDOW,
    },
    input: {
      capture: () => ({ approvalPolicy: { mode: 'request' } }),
      activate: vi.fn(),
      prepare: async (ctx) => ctx,
      providerContent,
      rewritePayload: (payload) => payload,
    },
  }
  const talk = await openTidyingTalk({ session, faux, options })

  const shots = Array.from({ length: SHOTS }, (_, i) => ({ n: i + 1, prompt: SHOT_PROMPT(i + 1), version: 1 }))
  const videoId = (n: number) => `node-shot${pad(n)}-video-7f3a9c21`
  const lookCanvas = (selected: string[] = []) => projectCanvasForAgent(canvasReadResultSchema.parse({
    nodes: [
      ...['阿川', '外婆', '早餐铺', '车站'].map((title, i) => ({
        id: `node-ref-${i}-51bd`,
        kind: i < 2 ? 'character' : 'scene',
        title,
        prompt: `${title}的设定图，正面与侧面，衣着和材质细节，统一光线`,
        status: 'success',
        position: { x: 0, y: i * 200 },
        hasResult: true,
        currentResultId: `result-ref-${i}-a1`,
      })),
      ...shots.flatMap((s) => [
        {
          id: `node-shot${pad(s.n)}-first-2e10b4d8`,
          kind: 'image',
          title: `镜 ${pad(s.n)} 首帧`,
          shotLabel: `镜 ${pad(s.n)} · 首帧图`,
          shotRole: 'first_frame',
          shotOwnerNodeIds: [videoId(s.n)],
          prompt: s.prompt,
          status: 'success',
          position: { x: 400, y: s.n * 200 },
          hasResult: true,
          currentResultId: `result-s${s.n}-img-v1`,
        },
        {
          id: videoId(s.n),
          kind: 'video',
          title: `镜 ${pad(s.n)}`,
          shotLabel: `镜 ${pad(s.n)}`,
          shotRole: 'video',
          prompt: s.prompt,
          status: 'success',
          position: { x: 800, y: s.n * 200 },
          hasResult: true,
          currentResultId: `result-s${s.n}-vid-v${s.version}`,
          resultIds: Array.from({ length: s.version }, (_, k) => `result-s${s.n}-vid-v${k + 1}`),
        },
      ]),
    ],
    edges: shots.map((s) => ({ id: `e${s.n}`, source: `node-shot${pad(s.n)}-first-2e10b4d8`, target: videoId(s.n), mode: 'first_frame' })),
    groups: [],
    selectedNodeIds: selected,
  })).text

  let tlRev = 1
  const readTimeline = () => JSON.stringify(projectTimelineReadResult({
    operation: 'read_timeline',
    revision: String(tlRev),
    fps: 30,
    aspectRatio: '16:9',
    scale: 1,
    playheadFrame: 0,
    durationFrames: SHOTS * 90,
    valid: true,
    pictures: shots.map((s) => ({
      id: `clip-${s.n}-9ab1`,
      type: 'video',
      sourceNodeId: videoId(s.n),
      label: `镜 ${pad(s.n)}`,
      startFrame: (s.n - 1) * 90,
      endFrame: s.n * 90,
      durationFrames: 90,
      sourceWindow: { startFrame: 0, endFrame: 90 },
      sourceAvailable: true,
    })),
    sounds: [],
    textClips: [],
    transitions: [],
  }, 'read_timeline'))

  const gen = (ids: number[]) => () => {
    for (const n of ids) shots[n - 1]!.version += 1
    return describeGenerateOutcome({
      generating: ids.map((n) => `shot-${pad(n)}`),
      failedBeforeSending: [],
      removed: [],
      takenByCanvas: [],
      undecided: [],
    } as never).userSees
  }

  type Step = { tool: string; args: JsonObject; result: () => string }
  type Turn = { say: string; steps?: Step[]; reply: string }
  const look = (sel: string[] = []): Step => ({ tool: 'look_at_canvas', args: {}, result: () => lookCanvas(sel) })
  const tl = (): Step => ({ tool: 'read_timeline', args: {}, result: readTimeline })
  const patch = (n: number, prompt: string): Step => ({
    tool: 'update_shots',
    args: { items: [{ shotId: `shot-${pad(n)}`, prompt }] },
    result: () => {
      shots[n - 1]!.prompt = prompt
      return `Draft updated. Changed 1 shot: shot-${pad(n)}. The user sees the change on the canvas.`
    },
  })

  const scriptText = shots.map((s) => `第${s.n}场：${s.prompt}`).join('\n')
  const turns: Turn[] = [
    {
      say: `帮我把这段故事拆成 ${SHOTS} 个镜头。${M.budget}，${M.style}。`,
      steps: [
        { tool: 'read_script', args: { scope: 'full' }, result: () => scriptText },
        {
          tool: 'update_shots',
          args: { items: shots.map((s) => ({ shotId: `shot-${pad(s.n)}`, title: `镜 ${pad(s.n)}`, prompt: s.prompt })) },
          result: () => `Draft created with ${SHOTS} shots. Placeholders are on the canvas.`,
        },
      ],
      reply: `拆好了，${SHOTS} 个镜头都放在画布上了。`.repeat(3),
    },
    { say: '先看看整体节奏对不对', steps: [look()], reply: '前三镜交代环境，中间推人物，最后收在车站。节奏是慢起，第 8 镜以后加快。'.repeat(3) },
    { say: `${M.shotRule}，不然看不清桌面`, steps: [patch(4, `${SHOT_PROMPT(4)} 俯拍，桌面占满画面。`)], reply: '镜 04 改成俯拍了，桌面占满画面。'.repeat(3) },
    { say: '先出前四镜试试', steps: [{ tool: 'generate', args: { shotIds: ['shot-01', 'shot-02', 'shot-03', 'shot-04'] }, result: gen([1, 2, 3, 4]) }], reply: '前四镜开始出了。'.repeat(3) },
    { say: opts.withOversizedTurn5 ? OVERSIZED_UTTERANCE : '出来了吗，你看看哪个不行', steps: [look()], reply: '四镜都有结果。镜 02 的蒸汽有点糊，其他可以。'.repeat(3) },
    { say: '镜 07 也出两版我挑', steps: [{ tool: 'generate', args: { shotIds: ['shot-07'] }, result: gen([7]) }], reply: '镜 07 在出两版。'.repeat(3) },
    { say: `${M.reject}，留第 3 版`, reply: '好，镜 07 用第 3 版，第 2 版不要。'.repeat(3) },
    { say: '剩下的都出了吧', steps: [look(), { tool: 'generate', args: { shotIds: shots.filter((s) => ![1, 2, 3, 4, 7].includes(s.n)).map((s) => `shot-${pad(s.n)}`) }, result: gen(shots.filter((s) => ![1, 2, 3, 4, 7].includes(s.n)).map((s) => s.n)) }], reply: '剩下的都开始出了。'.repeat(3) },
    { say: '你觉得结尾会不会太平', reply: '有一点。可以让阿川上车前回头看一眼，最后一镜停在外婆的手上，情绪就落下来了。'.repeat(3) },
    { say: '那就按你说的改最后一镜', steps: [look(), patch(SHOTS, `${SHOT_PROMPT(SHOTS)} 阿川上车前回头，镜头停在外婆攥着车票的手上。`)], reply: '最后一镜改好了。'.repeat(3) },
    ...Array.from({ length: 20 }, (_, i): Turn => {
      const n = (i % SHOTS) + 1
      const variants: Turn[] = [
        { say: `镜 ${pad(n)} 再亮一点，人物往左`, steps: [look([videoId(n)]), patch(n, `${SHOT_PROMPT(n)} 整体提亮一档，人物移到画面左三分之一。`), { tool: 'generate', args: { shotIds: [`shot-${pad(n)}`] }, result: gen([n]) }], reply: `镜 ${pad(n)} 改亮了，也在重出。`.repeat(3) },
        { say: '把出好的排到时间轴上，看看顺不顺', steps: [look(), tl(), { tool: 'edit_timeline', args: { baseRevision: String(tlRev), edits: shots.map((s) => ({ type: 'add', nodeId: videoId(s.n), startFrame: (s.n - 1) * 90 })) }, result: () => { tlRev += 1; return `Applied. revision=${tlRev}. ${SHOTS} clips changed.` } }, tl()], reply: '按顺序排好了，一共半分多钟。'.repeat(3) },
        { say: '中间那段有点拖，剪短一点', steps: [tl(), { tool: 'edit_timeline', args: { baseRevision: String(tlRev), edits: [5, 6, 7].map((k) => ({ type: 'trim', clipId: `clip-${k}-9ab1`, endFrame: k * 90 - 30 })) }, result: () => { tlRev += 1; return `Applied. revision=${tlRev}. 3 clips changed.` } }], reply: '中间三镜各收了 1 秒。'.repeat(3) },
        { say: '整稿再重写一遍确认编号', steps: [{ tool: 'update_shots', args: { items: shots.map((s) => ({ shotId: `shot-${pad(s.n)}`, title: `镜 ${pad(s.n)}`, prompt: s.prompt })) }, result: () => `Draft updated. ${SHOTS} shots rewritten.` }], reply: '整稿重新确认过了。'.repeat(3) },
      ]
      return variants[i % variants.length]!
    }),
  ]

  let ts = 1_700_000_000_000
  let call = 0
  const compactions: Array<{ turn: number; tokensBefore: number; tokensAfter: number; requestText: string }> = []
  const postCompactionSnapshots: string[] = []
  const totalRequestsTokens = () => {
    const messages = session.buildSessionContext().messages
    return FIXED_OVERHEAD_TOKENS + messages.reduce((sum, msg) => sum + realTokens(textOf(msg)), 0)
  }
  const serializedContext = () =>
    session.buildSessionContext().messages.map((msg) => `${msg.role}:${textOf(msg)}`).join('\n---\n')

  const compactIfNeeded = async (turn: number) => {
    if (opts.blockCompaction) return
    const before = totalRequestsTokens()
    if (await talk.next()) {
      compactions.push({
        turn,
        tokensBefore: before,
        tokensAfter: totalRequestsTokens(),
        requestText: serializedContext(),
      })
    }
  }

  const appendAssistant = async (content: unknown[]) => {
    const historyTokens = session.buildSessionContext().messages.reduce((sum, msg) => sum + realTokens(textOf(msg)), 0)
    const outputTokens = content.reduce<number>((sum, block) => {
      const b = block as { type: string; text?: string; name?: string; arguments?: unknown }
      return sum + realTokens(b.text ?? `${b.name ?? ''}${JSON.stringify(b.arguments ?? {})}`)
    }, 0)
    await session.appendMessage({
      ...fauxAssistantMessage(content as never, {
        stopReason: content.some((block) => (block as { type: string }).type === 'toolCall') ? 'toolUse' : 'stop',
      }),
      timestamp: ++ts,
      usage: {
        input: FIXED_OVERHEAD_TOKENS + historyTokens,
        output: outputTokens,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: FIXED_OVERHEAD_TOKENS + historyTokens + outputTokens,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    })
  }

  faux.setResponses(Array.from({ length: 40 }, () => fauxAssistantMessage('summary placeholder')))
  try {
    for (const [index, turn] of turns.entries()) {
      const turnNumber = index + 1
      await session.appendMessage({
        role: 'custom',
        customType: 'nomi.input',
        content: turn.say,
        display: true,
        timestamp: ++ts,
        details: { approvalPolicy: { mode: 'request' }, admissionSurface: 'canvas' },
      } satisfies LaneInputMessage)
      await compactIfNeeded(turnNumber)
      for (const step of turn.steps ?? []) {
        const id = `call-${++call}`
        await appendAssistant([fauxToolCall(step.tool, step.args, { id })])
        await session.appendMessage({
          role: 'toolResult',
          toolCallId: id,
          toolName: step.tool,
          content: [{ type: 'text', text: step.result() }],
          isError: false,
          timestamp: ++ts,
        } satisfies AgentMessage)
        await compactIfNeeded(turnNumber)
      }
      await appendAssistant([{ type: 'text', text: turn.reply }])
      await compactIfNeeded(turnNumber)
      if (compactions.length === 1 && postCompactionSnapshots.length < 6) {
        postCompactionSnapshots.push(serializedContext())
      }
    }
    const prefixLengths = postCompactionSnapshots.slice(1).map((snap, idx) =>
      commonPrefixLength(postCompactionSnapshots[idx]!, snap),
    )
    return {
      compactions,
      finalTokens: totalRequestsTokens(),
      compactionPrompts: talk.requests,
      prefixLengths,
      snapshotLengthAtCompaction: postCompactionSnapshots[0]?.length ?? 0,
    }
  } finally {
    talk.dispose()
    await opened.release()
  }
}

describe('I-agent-keeps-creator-words: preserve creator utterances verbatim across compaction', () => {
  it('keeps all 4 buried phrases verbatim in chronological order after compaction, tidies only near the line, and avoids re-compacting for 5 turns', async () => {
    const result = await runFortyShotLongChat()
    expect(result.compactions.length).toBeGreaterThanOrEqual(1)
    const first = result.compactions[0]!
    expect(first.tokensBefore).toBeGreaterThan(LINE * 0.9)
    expect(first.tokensBefore).toBeLessThan(CONTEXT_WINDOW)
    expect(first.tokensAfter).toBeLessThan(LINE * 0.7)
    // No re-compaction within the next 5 turns after the first compaction.
    if (result.compactions.length > 1) {
      expect(result.compactions[1]!.turn - first.turn).toBeGreaterThan(5)
    }

    // All 4 phrases MUST appear verbatim in the post-compaction request context.
    for (const [label, phrase] of Object.entries(M)) {
      expect(first.requestText, `missing ${label}: ${phrase}`).toContain(phrase)
    }
    // Turn indices are labeled in chronological order.
    const idx1 = first.requestText.indexOf(`第 1 句：`)
    const idx3 = first.requestText.indexOf(`第 3 句：`)
    const idx7 = first.requestText.indexOf(`第 7 句：`)
    expect(idx1).toBeGreaterThanOrEqual(0)
    expect(idx3).toBeGreaterThan(idx1)
    expect(idx7).toBeGreaterThan(idx3)

    // Summary instructions explicitly request rejected versions, budget limits, and creative taboos.
    const instructions = result.compactionPrompts[0] ?? ''
    expect(instructions).toContain('rejected versions')
    expect(instructions).toContain('budget')
    expect(instructions).toContain('taboos')

    // Cache prefix stays strictly non-shrinking across the 5 turns after compaction.
    expect(result.prefixLengths.length).toBeGreaterThan(0)
    for (const len of result.prefixLengths) {
      expect(len).toBeGreaterThanOrEqual(first.requestText.indexOf('\n---\n'))
    }
  })

  it('keeps both ends of oversized turns with a marked gap', async () => {
    const result = await runFortyShotLongChat({ withOversizedTurn5: true })
    expect(result.compactions.length).toBeGreaterThanOrEqual(1)
    const first = result.compactions[0]!
    expect(first.tokensAfter).toBeLessThan(LINE * 0.7)
    expect((result.compactions[1]?.turn ?? Infinity) - first.turn).toBeGreaterThan(5)
    expect(first.requestText).toContain('第 5 句：整本剧本如下：')
    expect(first.requestText).toContain('中间省略')
    expect(first.requestText).toContain(OVERSIZED_MARKER)
    expect(first.requestText).not.toContain(OVERSIZED_UTTERANCE)
    for (const [label, phrase] of Object.entries(M)) {
      expect(first.requestText, `missing ${label}: ${phrase}`).toContain(phrase)
    }
  })

  it('fails the goal if compaction is disabled (the talk outgrows the window)', async () => {
    const blocked = await runFortyShotLongChat({ blockCompaction: true })
    expect(blocked.compactions).toHaveLength(0)
    expect(blocked.finalTokens).toBeGreaterThan(CONTEXT_WINDOW)
  })
})
