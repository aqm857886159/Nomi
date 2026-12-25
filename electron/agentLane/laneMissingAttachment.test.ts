// 附件的文件没了，这条对话还得能往下说。
//
// 走真门：真的项目目录（素材真落盘、真删、真放回）→ 真的素材索引 → `createDesktopLaneInput` → 真 lane 与 pi 会话
// → 真 HTTP 打到本机假上游，看请求体。项目由主人函数建在临时目录里。
//
// 分界是「这条消息被接收了没有」：
//   · 接收过的消息，每次请求都会重新投影——图没了就说没了，其余照发，对话不许停；
//   · 还没接收的这一条，图没了就在请求之前停下。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { buildWorld } from '../../tests/world'
import { createHttpFixture, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import { FIXTURE_DESCRIBE } from '../../tests/agent-runtime/laneFixture.mjs'
import { listProjectAssets } from '../assets/projectAssetStore'
import type { LaneComposerContext, LaneInputMessage } from '../shared/agentLane/laneDesktopContracts'
import { LANE_READ_TOOL_TIMEOUT_MS } from '../shared/agentLane/laneToolContract'
import { encodeMention } from '../shared/storyboard/promptMentions'
import { projectDirById } from '../projects/repository'
import { formatCreatorWordsForCompaction } from './laneContextBudget.mts'
import { createDesktopLaneInput } from './laneDesktopInput'
import { openLane } from './laneHost.mjs'
import type { LaneToolDescriptor } from './laneRuntimePort'
import { runLaneSingleShot } from './laneSingleShot.mjs'

const GONE = '已经不在项目里'
const UNREAD = '没读到'
/** 只有头几个字节是真的：够让素材索引按扩展名和文件头认出类型，也够让两张图的字节互不相同。 */
const PNG = (label: string) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from(label)])
const MEDIA = [
  { label: '图片', file: '海边小镇.png', bytes: PNG('sea') },
  { label: '视频', file: '开场.mp4', bytes: Buffer.from('0000001866747970697336f6d0000000069736f6d', 'hex') },
  { label: '音频', file: '旁白.mp3', bytes: Buffer.from('49443303000000000000', 'hex') },
  { label: 'PDF', file: '剧本.pdf', bytes: Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1') },
]

let projectId = ''
const assetsDir = () => path.join(projectDirById(projectId)!, 'assets')
const fileOf = (name: string) => path.join(assetsDir(), 'upload', name)
const put = (name: string, bytes: Uint8Array) => {
  fs.mkdirSync(path.dirname(fileOf(name)), { recursive: true })
  fs.writeFileSync(fileOf(name), bytes)
}
function assetOf(name: string): { claim: { assetId: string; version: 1 }; mention: string } {
  const item = listProjectAssets({ projectId, limit: 500 }).items.find((asset) => asset.name === name)
  if (!item) throw new Error(`夹具素材没落盘：${name}`)
  return { claim: { assetId: item.id, version: 1 }, mention: encodeMention(String(item.data.url)) }
}

const cleanups: Array<() => Promise<void> | void> = []
beforeEach(() => {
  const world = buildWorld({ builtinSeeds: false })
  const deactivate = world.activate()
  cleanups.push(world.cleanup, deactivate)
  projectId = (world.projects[0] as { id: string }).id
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const ask = (text: string, attachments: LaneComposerContext['attachments'] = [], extra: Partial<LaneComposerContext> = {}) => ({
  text, context: { approvalPolicy: { mode: 'request' as const }, ...(attachments?.length ? { attachments } : {}), ...extra } as LaneComposerContext,
})

/** 一条真对话。`say` 就是用户按发送：先摆好输入框，再发。 */
async function conversation(replies: FixtureReply[], tools: LaneToolDescriptor[] = []) {
  const http = await createHttpFixture(replies)
  cleanups.push(() => http.close())
  let composer = ask('').context
  const input = createDesktopLaneInput({ projectId, capture: () => composer, activate: () => undefined, prepare: async (context) => context,
    model: () => ({ kind: 'openai-compatible', model: { vendorKey: 'relay', modelKey: 'any', labelZh: 'any', kind: 'text', enabled: true, createdAt: '', updatedAt: '' } }) })
  const lane = await openLane({ projectDir: makeTempDir('nomi-gone-lane-'), fetch: globalThis.fetch, systemPrompt: 'You are Nomi.', tools, input,
    model: { kind: 'openai-compatible', providerId: 'relay', modelId: 'any', baseURL: http.baseURL, authType: 'api-key', apiKey: 'sk-fixture' } as never })
  cleanups.push(() => lane.close())
  return {
    lane, requests: http.requests,
    say: (message: ReturnType<typeof ask>, kind: 'prompt' | 'steer' | 'follow-up' = 'prompt') => {
      composer = message.context
      return lane.execute({ kind, text: message.text })
    },
  }
}
const ok = (text = '好的。'): FixtureReply => ({ type: 'text', text })
const wire = (request: { body: unknown }) => JSON.stringify(request.body)
/** 内部地址和内部标记一个字都不许出门。 */
const expectNoInternalAddress = (body: string) => {
  expect(body).not.toContain('nomi-local:')
  expect(body).not.toContain('@[asset:')
  expect(body).not.toContain(encodeURIComponent('nomi-local://'))
}

describe('发过之后文件才没的：对话照走', () => {
  // 文档在输入框里只能挂、不能 @，所以这一条没有 PDF。
  it.each(MEDIA.filter(({ label }) => label !== 'PDF'))('$label：@ 过它，文件没了，再发一句不带附件的', async ({ file, bytes }) => {
    put(file, bytes)
    const { claim, mention } = assetOf(file)
    const talk = await conversation([ok(), ok()])
    await talk.say(ask(`看看 ${mention} 适合放哪`, [claim]))
    fs.rmSync(fileOf(file))
    await talk.say(ask('那先不管它，写个开场'))

    expect(talk.requests).toHaveLength(2)
    const body = wire(talk.requests[1])
    expect(body).toContain('那先不管它，写个开场')
    expect(body).toContain(GONE)
    // 句子里那个 @ 变成能读的文件名，不是留个空、也不是内部地址。
    expect(body).toContain(`看看 「${file}」 适合放哪`)
    expect(body).not.toContain('不支持图片输入')
    expect(body).not.toContain('读取失败')
    expectNoInternalAddress(body)
  })

  it.each(MEDIA)('$label：只挂着、没 @ 的，同样照走', async ({ file, bytes }) => {
    put(file, bytes)
    const talk = await conversation([ok(), ok()])
    await talk.say(ask('参考这个', [assetOf(file).claim]))
    fs.rmSync(fileOf(file))
    await talk.say(ask('继续写第二场'))

    expect(talk.requests).toHaveLength(2)
    const body = wire(talk.requests[1])
    expect(body).toContain('继续写第二场')
    expect(body).toContain(GONE)
    expectNoInternalAddress(body)
  })

  it('两张没了一张：另一张照发', async () => {
    put('女主.png', PNG('heroine')); put('海边.png', PNG('sea'))
    const kept = assetOf('女主.png'); const lost = assetOf('海边.png')
    const talk = await conversation([ok(), ok()])
    await talk.say(ask(`让 ${kept.mention} 站在 ${lost.mention} 前面`, [kept.claim, lost.claim]))
    fs.rmSync(fileOf('海边.png'))
    await talk.say(ask('改成黄昏'))

    const body = wire(talk.requests[1])
    expect(body).toContain(PNG('heroine').toString('base64'))
    expect(body).not.toContain(PNG('sea').toString('base64'))
    expect(body).toContain('让 @image1 站在 「海边.png」 前面')
    expect(body).toContain(kept.claim.assetId)
    expect(body).toContain('1 个附件')
  })

  it('放回原处：下一句模型又看得到它，不再说没了', async () => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    const talk = await conversation([ok(), ok(), ok()])
    await talk.say(ask(`看看 ${mention}`, [claim]))
    fs.rmSync(fileOf('海边.png'))
    await talk.say(ask('先写别的'))
    expect(wire(talk.requests[1])).not.toContain(PNG('sea').toString('base64'))
    put('海边.png', PNG('sea'))
    await talk.say(ask('图放回来了'))

    const body = wire(talk.requests[2])
    expect(body).toContain(PNG('sea').toString('base64'))
    expect(body).toContain('看看 @image1')
    expect(body).not.toContain(GONE)
  })

  it('读索引出错：说没读到，不说没了，对话照走', async () => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    const talk = await conversation([ok(), ok()])
    await talk.say(ask(`看看 ${mention}`, [claim]))
    const readdir = fs.readdirSync; const blocked = assetsDir()
    vi.spyOn(fs, 'readdirSync').mockImplementation(((dir: fs.PathLike, ...rest: unknown[]) => {
      if (String(dir).startsWith(blocked)) throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
      return (readdir as (...args: unknown[]) => unknown)(dir, ...rest)
    }) as never)
    await talk.say(ask('先写别的'))

    const body = wire(talk.requests[1])
    expect(body).toContain(UNREAD)
    expect(body).not.toContain(GONE)
    expect(body).toContain('先写别的')
  })

  it('多步跑到一半图没了：下一步照跑，这一轮走完', async () => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    const loses: LaneToolDescriptor = { name: 'read_script', contractId: 'document.read', description: 'Reads the script.', promptSnippet: 'read the script.',
      nextAction: 'none', describe: FIXTURE_DESCRIBE, effect: 'read', execution: { timeoutMs: LANE_READ_TOOL_TIMEOUT_MS }, schema: z.object({}).strict(),
      examples: [{ when: 'Call it with no arguments:', arguments: {} }],
      execute: async () => { fs.rmSync(fileOf('海边.png')); return { ok: true, text: '第一场' } } }
    const talk = await conversation([{ type: 'tool', calls: [{ id: 'c1', name: 'read_script', arguments: {} }] }, ok('写完了')], [loses])
    await talk.say(ask(`按 ${mention} 写`, [claim]))

    expect(talk.requests).toHaveLength(2)
    expect(wire(talk.requests[1])).toContain(GONE)
    expect(talk.lane.projection().parts.at(-1)).toMatchObject({ kind: 'assistant-text', text: '写完了' })
  })

  it.each(['steer', 'follow-up'] as const)('排着队的那句（%s）：送出去之前图没了，照样送', async (kind) => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    let release!: () => void; let entered!: () => void
    const held = new Promise<void>((resolve) => { release = resolve }); const inside = new Promise<void>((resolve) => { entered = resolve })
    const talk = await conversation([{ type: 'deferred', beforeReply: async () => { entered(); await held; return ok('第一句答完') } }, ok('第二句答完')])
    const first = talk.say(ask('先写开场'))
    await inside
    await talk.say(ask(`再参考 ${mention}`, [claim]), kind)
    fs.rmSync(fileOf('海边.png'))
    release()
    await first

    expect(talk.requests).toHaveLength(2)
    const body = wire(talk.requests[1])
    expect(body).toContain('再参考 「海边.png」')
    expect(body).toContain(GONE)
  })

  it('重试那一句：图没了也重试得动', async () => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    const talk = await conversation([ok(), ok('重试好了')])
    await talk.say(ask(`看看 ${mention}`, [claim]))
    const sent = talk.lane.projection().parts.find((part) => part.kind === 'user')!
    fs.rmSync(fileOf('海边.png'))
    await talk.say(ask(`看看 ${mention}`, [], { retryFromEntryId: sent.entryId }))

    expect(talk.requests).toHaveLength(2)
    expect(wire(talk.requests[1])).toContain(GONE)
    expect(talk.lane.projection().parts.at(-1)).toMatchObject({ kind: 'assistant-text', text: '重试好了' })
  })

  it('接着写：停下来的那句带的图没了，照样接得上', async () => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    let stopped!: () => void
    const streaming = new Promise<void>((resolve) => { stopped = resolve })
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const talk = await conversation([{ type: 'text', text: '写到一半', beforeFinish: async () => { stopped(); await held } }, ok('接上了')])
    const first = talk.say(ask(`按 ${mention} 写`, [claim])).catch(() => undefined)
    await streaming
    await vi.waitFor(() => expect(talk.lane.projection().parts.some((part) => part.kind === 'assistant-text' && part.text === '写到一半')).toBe(true))
    await talk.lane.execute({ kind: 'abort' })
    release(); await first
    const partial = talk.lane.projection().parts.find((part) => part.kind === 'assistant-text')
    if (partial?.kind !== 'assistant-text' || !partial.continuationEntryId) throw new Error('没停出一条可以接着写的回复')
    fs.rmSync(fileOf('海边.png'))
    await talk.say(ask('继续', [], { continueFromEntryId: partial.continuationEntryId }))

    expect(talk.requests).toHaveLength(2)
    expect(wire(talk.requests[1])).toContain(GONE)
    expect(talk.lane.projection().parts.at(-1)).toMatchObject({ kind: 'assistant-text', text: '接上了' })
  })

  it('压缩旧对话：没了的那张写一句，压缩照做', async () => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    fs.rmSync(fileOf('海边.png'))
    const input = createDesktopLaneInput({ projectId, capture: () => ask('').context, activate: () => undefined, prepare: async (context) => context,
      model: () => ({ kind: 'openai-compatible', model: { vendorKey: 'relay', modelKey: 'any', labelZh: 'any', kind: 'text', enabled: true, createdAt: '', updatedAt: '' } }) })
    const old: LaneInputMessage = { role: 'nomi.input', timestamp: 1, content: `看看 ${mention}`, context: ask('', [claim]).context }
    const content = JSON.stringify(await input.providerContent(old, undefined, { mode: 'compaction' }))
    expect(content).toContain('看看 「海边.png」')
    expect(content).toContain(GONE)
    expectNoInternalAddress(content)
  })

  it('压缩时留下的创作者原话：@ 写成文件名，内部地址不进摘要', () => {
    put('海边.png', PNG('sea'))
    const { claim, mention } = assetOf('海边.png')
    const said: LaneInputMessage = { role: 'nomi.input', timestamp: 1, content: `照 ${mention} 的光线，别用霓虹色`, context: ask('', [claim]).context }
    const words = formatCreatorWordsForCompaction([{ type: 'message', id: 'said', parentId: null, timestamp: '', message: said }], 'kept')
    expect(words).toContain('照 「海边.png」 的光线，别用霓虹色')
    expectNoInternalAddress(words)
  })
})

describe('这次要发的图没了：请求之前就停下', () => {
  it.each([true, false])('@ 着它：%s —— 0 次请求，说得出是哪个，对话里不留这一句', async (mentioned) => {
    put('女主.png', PNG('heroine')); put('海边.png', PNG('sea'))
    const kept = assetOf('女主.png'); const lost = assetOf('海边.png')
    const talk = await conversation([ok()])
    fs.rmSync(fileOf('海边.png'))
    await expect(talk.say(ask(mentioned ? `看看 ${kept.mention} ${lost.mention}` : '看看这两张', [kept.claim, lost.claim])))
      .rejects.toMatchObject({ code: 'agent_lane_attachment_gone', assetIds: [lost.claim.assetId] })
    expect(talk.requests).toHaveLength(0)
    expect(talk.lane.projection().parts).toHaveLength(0)

    // 移掉它再发：同一条对话照样能用。
    await talk.say(ask('只看这一张', [kept.claim]))
    expect(talk.requests).toHaveLength(1)
    expect(wire(talk.requests[0])).toContain(PNG('heroine').toString('base64'))
    expect(wire(talk.requests[0])).not.toContain(GONE)
  })

  it('读索引出错：停下，但不说成没了', async () => {
    put('海边.png', PNG('sea'))
    const { claim } = assetOf('海边.png')
    const talk = await conversation([ok()])
    vi.spyOn(fs, 'readdirSync').mockImplementation(() => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) })
    const refused = talk.say(ask('看看', [claim]))
    await expect(refused).rejects.toMatchObject({ code: 'agent_lane_attachment_unread', assetIds: [claim.assetId] })
    expect(talk.requests).toHaveLength(0)
  })

  it('一次性提问那扇门同样先停', async () => {
    put('海边.png', PNG('sea'))
    const { claim } = assetOf('海边.png')
    fs.rmSync(fileOf('海边.png'))
    const http = await createHttpFixture([ok()])
    cleanups.push(() => http.close())
    const context = ask('', [claim]).context
    const input = createDesktopLaneInput({ projectId, capture: () => context, activate: () => undefined, prepare: async (captured) => captured,
      model: () => ({ kind: 'openai-compatible', model: { vendorKey: 'relay', modelKey: 'any', labelZh: 'any', kind: 'text', enabled: true, createdAt: '', updatedAt: '' } }) })
    await expect(runLaneSingleShot({ fetch: globalThis.fetch, prompt: '看看', input,
      model: { kind: 'openai-compatible', providerId: 'relay', modelId: 'any', baseURL: http.baseURL, authType: 'api-key', apiKey: 'sk-fixture' } as never }))
      .rejects.toMatchObject({ code: 'agent_lane_attachment_gone', assetIds: [claim.assetId] })
    expect(http.requests).toHaveLength(0)
  })
})
