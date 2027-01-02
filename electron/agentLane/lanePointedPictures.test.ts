// 「把 ① 换掉」真发出去的是什么：窗口按画布和时间轴写引用 → 主进程拼内容 → 真 pi → 本机假上游录下请求体。
// 只把「项目素材在哪个文件夹」换成临时文件夹；图是真图，裁图是真 ffmpeg。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import type { Model, Vendor } from '../catalog/types'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-pointed-request-'))
vi.mock('../assets/localAssetFile', async (importOriginal) => ({
  ...await importOriginal<typeof import('../assets/localAssetFile')>(),
  absolutePathFromLocalAssetUrl: (url: string) => {
    const file = path.join(dir, path.basename(url))
    return fs.existsSync(file) ? file : null
  },
}))

import { reply, startTextUpstream } from '../../tests/fixtures/textTasks/textUpstream'
import { pointedReferenceContext } from '../../src/workbench/ai/resident/pointedReferenceContext'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import type { TimelineState } from '../../src/workbench/timeline/timelineTypes'
import { nomiModelConfigFor } from '../ai/vendorModelConnection'
import { resolveFfmpegPath } from '../export/ffmpegRunner'
import { AGENT_CONTEXT_SNAPSHOT_VERSION } from '../shared/agentContextSnapshot'
import { laneInputMessage, titleOfMessage } from '../shared/agentLane/laneInputMessage'
import { regionPixels, type RegionRect } from '../shared/imageRegion'
import { encodeMention } from '../shared/storyboard/promptMentions'
import { thingUrl, type Thing } from '../shared/thingLink'
import { formatCreatorWordsForCompaction } from './laneContextBudget.mts'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { extendedLaneInputs } from '../../tests/setup/extendedLanePorts'
import { createDesktopLaneInput } from './laneDesktopInput'
import { createLaneExtendedDesktopPorts } from './laneExtendedDesktopPorts'
import { openLane } from './laneHost.mjs'
import { callModelOnce } from './laneModelCall.mjs'

const ffmpeg = resolveFfmpegPath()!
const run = (args: string[], input?: Uint8Array): Buffer =>
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 64 * 1024 * 1024, ...(input ? { input } : {}) })

const SIZE = { width: 640, height: 360 }
/** 每一版一个底色（蓝），每个像素的红绿就是它的位置：是哪一版的哪一块，一眼分得清。 */
const BLUE = { old: 30, now: 220, other: 120 } as const
const file = (name: string): string => `nomi-local://asset/p1/${name}.png`
const cup: RegionRect = { x: 0.5, y: 0.25, width: 0.2, height: 0.4 }
const sign: RegionRect = { x: 0.05, y: 0.6, width: 0.3, height: 0.25 }

beforeAll(() => {
  for (const [name, blue] of Object.entries(BLUE)) {
    run(['-f', 'lavfi', '-i', `nullsrc=s=${SIZE.width}x${SIZE.height},format=gbrp,geq=r='255*X/W':g='255*Y/H':b=${blue}`, '-frames:v', '1', path.join(dir, `${name}.png`)])
  }
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const result = (id: string, name: string, versionNo: number) => ({ id, type: 'image' as const, url: file(name), createdAt: versionNo, versionNo })
const card = (id: string, title: string, shown: ReturnType<typeof result>, history = [shown]): GenerationCanvasNode =>
  ({ id, kind: 'image', title, position: { x: 0, y: 0 }, result: shown, history })
/** 镜 03 换过主图：圈的是第 1 版，卡上现在摆着第 2 版。 */
const NODES = [
  card('n3', '海报', result('v2', 'now', 2), [result('v1', 'old', 1), result('v2', 'now', 2)]),
  card('n5', '杯子', result('u1', 'other', 1)),
]
const TIMELINE: TimelineState = { version: 1, fps: 30, scale: 1, playheadFrame: 0, textClips: [], tracks: [{ id: 'main', type: 'visual', label: '', clips: [
  { id: 'c-5', type: 'image', sourceNodeId: 'n5', label: '杯子', startFrame: 360, endFrame: 462, frameCount: 102, offsetStartFrame: 0, offsetEndFrame: 0, url: file('other') },
] }] }

const tag = (thing: Thing, n: number): string => encodeMention(thingUrl({ thing, n }))
const area = (box: RegionRect, take = 'v1'): Thing => ({ kind: 'area', nodeId: 'n3', take, box })

/** 他说这句话的那一刻，窗口随它发出去的那条消息。 */
function say(text: string, nodes = NODES) {
  const contextSnapshot = { version: AGENT_CONTEXT_SNAPSHOT_VERSION, handles: pointedReferenceContext(text, { canvas: { nodes, edges: [], persistRevision: 7 }, designs: {}, timeline: TIMELINE, timelineRevision: () => 'r1' }) }
  return laneInputMessage(text, { approvalPolicy: { mode: 'request' }, contextSnapshot })
}

const model = (meta?: Record<string, unknown>): Model =>
  ({ vendorKey: 'my-relay', modelKey: 'my-gpt', labelZh: 'my-gpt', kind: 'text', enabled: true, createdAt: '', updatedAt: '', ...(meta ? { meta } : {}) })

type Part = { type: string; text?: string; image_url?: { url: string } }
/** 真发出去的那一条用户消息。 */
async function sent(message: ReturnType<typeof say>, target = model()): Promise<{ text: string; parts: Part[]; body: string }> {
  const server = await startTextUpstream('openai-compatible', () => reply.text('ok'))
  try {
    const vendor = { key: 'my-relay', name: 'my-relay', enabled: true, providerKind: 'openai-compatible', authType: 'bearer', baseUrlHint: server.baseURL, createdAt: '', updatedAt: '' } as Vendor
    const config = nomiModelConfigFor(vendor, target, 'sk-fixture')
    const input = createDesktopLaneInput({ projectId: 'p1', capture: () => message.details, activate: () => undefined, prepare: async (captured) => captured, model: () => ({ model: target, kind: config.kind }) })
    const content = await input.providerContent(message)
    await callModelOnce({ model: config, fetch: globalThis.fetch, content: content as never, signal: new AbortController().signal })
    const { messages } = server.requests[0]!.body as { messages: Array<{ role: string; content: string | Part[] }> }
    const said = messages.filter((entry) => entry.role === 'user').at(-1)!.content
    const parts = typeof said === 'string' ? [{ type: 'text', text: said }] : said
    return { parts, text: parts.flatMap((part) => part.text ?? []).join('\n'), body: JSON.stringify(server.requests[0]!.body) }
  } finally {
    await server.close()
  }
}

/** 「Picture ①:」后面紧跟着的那张图，拆成像素。 */
function pictureOf(parts: Part[], mark: string) {
  const at = parts.findIndex((part) => part.text === `Picture ${mark}:`)
  const url = parts[at + 1]?.image_url?.url
  if (at < 0 || !url) return null
  const ppm = run(['-i', 'pipe:0', '-f', 'image2pipe', '-c:v', 'ppm', '-'], Buffer.from(url.split(',')[1]!, 'base64'))
  const [, width, height] = /^P6\s(\d+)\s(\d+)\s255\s/.exec(ppm.subarray(0, 40).toString('latin1'))!
  return { width: Number(width), height: Number(height), rgb: ppm.subarray(ppm.length - Number(width) * Number(height) * 3) }
}
/** 和「那一版的那一块」逐个像素比，平均每个颜色差多少（0–255）。 */
function differs(picture: NonNullable<ReturnType<typeof pictureOf>>, blue: number, box: RegionRect): number {
  const at = regionPixels(box, SIZE)
  expect([picture.width, picture.height]).toEqual([at.width, at.height])
  let total = 0
  for (let y = 0; y < at.height; y += 1) for (let x = 0; x < at.width; x += 1) {
    const i = (y * at.width + x) * 3
    total += Math.abs(picture.rgb[i]! - 255 * (at.x + x) / SIZE.width) + Math.abs(picture.rgb[i + 1]! - 255 * (at.y + y) / SIZE.height) + Math.abs(picture.rgb[i + 2]! - blue)
  }
  return total / (at.width * at.height * 3)
}

describe('句子里的 ① 对着的，就是他圈的那块画面', () => {
  it('圈的是旧的那一版、主图已经换了：发出去的是他圈的那一版的那一块，不是新主图，也不是整张', async () => {
    const { text, parts, body } = await sent(say(`把 ${tag(area(cup), 1)} 换成易拉罐`))
    expect(text).toContain('把 ① 换成易拉罐')
    expect(text).toContain('① = only one area of card "海报" (nodeId n3), version 1 (not the one on the card now)')
    expect(differs(pictureOf(parts, '①')!, BLUE.old, cup)).toBeLessThan(2)
    expect(differs(pictureOf(parts, '①')!, BLUE.now, cup)).toBeGreaterThan(40)
    expect(parts.filter((part) => part.image_url)).toHaveLength(1)
    expect(body).not.toMatch(/nomi:|nomi-local/)
  })

  it('一句话里指了四样：号、说明、画面一一对上', async () => {
    const { text, parts } = await sent(say(`${tag(area(cup), 1)} 调亮，${tag(area(sign, 'v2'), 2)} 的字去掉，和 ${tag({ kind: 'clip', clipId: 'c-5' }, 3)} 对调，参考 ${tag({ kind: 'node', nodeId: 'n5' }, 4)}`))
    expect(text).toContain('① 调亮，② 的字去掉，和 ③ 对调，参考 ④')
    expect(text).toContain('③ = timeline clip "杯子" (clipId c-5), 12-15.4s on the timeline, made by card n5.')
    expect(text).toContain('④ = card "杯子" (nodeId n5), version 1.')
    expect(differs(pictureOf(parts, '①')!, BLUE.old, cup)).toBeLessThan(2)
    expect(differs(pictureOf(parts, '②')!, BLUE.now, sign)).toBeLessThan(2)
    const whole = { x: 0, y: 0, width: 1, height: 1 }
    expect(differs(pictureOf(parts, '③')!, BLUE.other, whole)).toBeLessThan(2)
    expect(differs(pictureOf(parts, '④')!, BLUE.other, whole)).toBeLessThan(2)
  })

  it('这个模型看不了图：一张都不发，写明没发、别猜', async () => {
    const { text, parts } = await sent(say(`${tag(area(cup), 1)} 调亮`), model({ supportsImageInput: false }))
    expect(parts.some((part) => part.image_url)).toBe(false)
    expect(text).toContain('You cannot see pictures')
  })

  it('图的文件没了：照实说没附上，不拿整张图顶替', async () => {
    const { text, parts } = await sent(say(`${tag(area(cup), 1)} 调亮`, [card('n3', '海报', result('v1', 'lost', 1))]))
    expect(parts.some((part) => part.image_url)).toBe(false)
    expect(text).toContain('Its picture could not be read')
  })

  it('发的时候就已经删了的，说它不在了', async () => {
    const { text, parts } = await sent(say(`${tag(area(cup), 1)} 调亮`, []))
    expect(parts.some((part) => part.image_url)).toBe(false)
    expect(text).toContain('① is no longer in this project.')
  })

  it('盘上那条引用写坏了：对话照样发得出去', async () => {
    const message = say(`${tag(area(cup), 1)} 调亮`)
    const handles = message.details.contextSnapshot!.handles.map((handle) => ({ ...handle, extensions: { name: 3 } }))
    const { text } = await sent({ ...message, details: { ...message.details, contextSnapshot: { version: AGENT_CONTEXT_SNAPSHOT_VERSION, handles } } })
    expect(text).toContain('① 调亮')
  })
})

describe('问价卡开着时圈一块说一句', () => {
  it('卡收回，那一块的画面和他的话照平常发出去、只出现一次；没生成、没扣费、没多跑一轮', async ({ onTestFinished }) => {
    const projectDir = makeTempDir('lane-circled-while-asked-')
    onTestFinished(() => cleanupTestTemp(projectDir))
    const http = await createHttpFixture([
      { type: 'tool', calls: [{ id: 'priced', name: 'generate', arguments: { operationId: 'op-1' } }] },
      { type: 'text', text: '好。' },
    ])
    onTestFinished(http.close)
    const withdrawPresentation = vi.fn(async () => undefined)
    const tryExecute = vi.fn(async () => ({ ok: true as const, result: { operationId: 'op-1', nextAction: 'await_user' } }))
    const ports = createLaneExtendedDesktopPorts({
      ...extendedLaneInputs({ projectId: 'p1', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1 }),
      generation: () => ({ tryExecute, withdrawPresentation, dispose: vi.fn(), readPresentationOutcome: async () => (
        { closedBy: 'user_wrote' as const, generating: [], failedBeforeSending: [], removed: [], takenByCanvas: [], undecided: [{ shotId: 's1', reason: 'user_wrote' as const }] }) }),
      spendCard: { whenCardCloses: () => ({ closed: new Promise<void>(() => {}), settled: Promise.resolve(), dispose: vi.fn() }) },
    })
    onTestFinished(() => ports.dispose())
    const target = model()
    let composer = say('生成。').details
    const lane = await openLane({
      projectDir, fetch: globalThis.fetch, systemPrompt: 'Use the tool.',
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      input: createDesktopLaneInput({ projectId: 'p1', capture: () => composer, activate: () => undefined, prepare: async (captured) => captured, model: () => ({ model: target, kind: 'openai-compatible' }) }),
      tools: ports.tools.filter((tool) => tool.name === 'generate'), toolLifecycle: ports.toolLifecycle,
      approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) },
    })
    onTestFinished(() => lane.close())
    const waiting = new Promise<void>((resolve) => { lane.subscribe((at) => { if (at.awaitingDecisionToolCallIds?.includes('priced')) resolve() }) })
    const turn = lane.execute({ kind: 'prompt', text: '生成。' })
    await waiting
    const words = `${tag(area(cup), 1)} 这块也调亮`
    composer = say(words).details
    await lane.execute({ kind: 'steer', text: words })
    await turn

    expect(http.requests).toHaveLength(2)
    const messages = http.requests[1]!.body.messages as { role: string; content: string | Part[] }[]
    expect(messages.at(-2)!.role).toBe('tool')
    expect(messages.at(-2)!.content).toContain('it is the next message')
    expect(messages.at(-2)!.content).toContain('Not generated and nothing spent for 1 shot')
    const said = messages.at(-1)!
    expect(said.role).toBe('user')
    expect(differs(pictureOf(said.content as Part[], '①')!, BLUE.old, cup)).toBeLessThan(2)
    expect(http.requests[1]!.raw.split('这块也调亮'), '他的话只出现一次').toHaveLength(2)
    expect(http.requests[1]!.raw).not.toMatch(/nomi:canvas/)
    expect(withdrawPresentation).toHaveBeenCalledExactlyOnceWith('op-1', 'user_wrote')
    expect(tryExecute, '只摆过那一次报价，没有点头').toHaveBeenCalledTimes(1)
  })
})

describe('那句话只剩字的地方', () => {
  const swap = (nodes = NODES) => say(`${tag({ kind: 'node', nodeId: 'n3' }, 1)} 和 ${tag({ kind: 'node', nodeId: 'n5' }, 2)} 对调`, nodes)
  const unnamed = NODES.map((node) => ({ ...node, title: '' }))

  it('对话的名字写东西的名字，没名字才留号', () => {
    expect(titleOfMessage(swap())).toBe('海报 和 杯子 对调')
    expect(titleOfMessage(swap(unnamed))).toBe('① 和 ② 对调')
  })

  it('整理旧对话时号和名字都留着，内部地址不进要点', () => {
    const words = (message: ReturnType<typeof swap>) => formatCreatorWordsForCompaction([{ type: 'message', id: 'said', parentId: null, seq: 1, timestamp: 1, message }], 'kept')
    expect(words(swap())).toContain('①「海报」 和 ②「杯子」 对调')
    expect(words(swap(unnamed))).toContain('① 和 ② 对调')
    expect(words(swap())).not.toContain('nomi:')
  })
})
