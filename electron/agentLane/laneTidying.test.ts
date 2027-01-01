// 目标：聊多久都能接着聊。平时发过的内容一个字不改；快装满时在后台先把要点写好，到点直接换上；
// 他说过的话、改过的要点一句不丢；片子现状整理完还是最新的；窗口再小也不会一次发出装不下的请求。
//
// 真的：开对话、pi 的一轮和整理、我们的量法和整理、对话文件、HTTP。假的只有远端那个模型：
// 它按自己的数法报用量（和我们的估法不同），装不下就照真供应商那样回错。
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import type { LaneTidyAt } from '../shared/agentLane/laneContracts'
import { NOTHING_PAUSED } from '../shared/contracts/pausedFeatures'
import { adoptPausedList } from '../update/pausedFeatures'
import { unchangedRead } from './laneContextBudget.mts'
import { openLane } from './laneHost.mts'
import { bindLaneTool, type OpenLaneOptions } from './laneRuntimePort'
import { openLaneSession } from './laneSession.mjs'
import { loadPrepareCompaction } from './laneTidying.mts'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'

const isSummary = (raw: string) => raw.includes('context summarization assistant')

const PICTURE = /data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g
/** 假供应商的数法：中文一字 1.1、其余三个字母一个、一张图 1,500。 */
function countTokens(raw: string): number {
  const { messages, tools } = JSON.parse(raw) as { messages: unknown; tools?: unknown }
  const sent = JSON.stringify([messages, tools ?? []])
  const text = sent.replace(PICTURE, '')
  const wide = text.match(/[\u3000-\u9fff\uff00-\uffef]/g)?.length ?? 0
  return Math.round(wide * 1.1 + (text.length - wide) / 3 + (sent.match(PICTURE)?.length ?? 0) * 1_500)
}

const WORDS = '清晨的旧城街口，少年阿川站在早餐铺前，蒸汽从笼屉里升起，侧逆光勾出发丝，背景有骑车经过的邻居，色调偏暖。'
/** 一张 20 万字节的图。 */
const PICTURE_DATA = `/9j/${'A'.repeat(200_000)}`
/** 大约这么多 token 的中文。`name` 让每一份都不一样。 */
const long = (tokens: number, name: string) => `${name}：${WORDS.repeat(Math.ceil(tokens / (WORDS.length * 1.1)))}`

interface Talk {
  window?: number
  tidyAt?: LaneTidyAt
  /** 画布、剧本此刻读出来是什么。 */
  canvas?: () => string
  script?: () => string
  /** 写要点的那次请求怎么回。 */
  summary?: (raw: string) => FixtureReply
  reportsUsage?: boolean
  rules?: string
}

async function talk({ window = 96_000, canvas = () => '画布', script = () => '剧本', summary = () => ({ type: 'text', text: '要点正文' }), reportsUsage = true, rules = 'You are Nomi.', ...input }: Talk = {}) {
  const projectDir = makeTempDir('nomi-tidying-')
  const requests: string[] = []
  const answers: FixtureReply[] = []
  const refused: number[] = []
  const http = await createHttpFixture(({ raw }) => {
    requests.push(raw)
    const input = countTokens(raw)
    if (input > window) {
      refused.push(input)
      return { type: 'error', status: 400, message: `This model's maximum context length is ${window} tokens. However, your messages resulted in ${input} tokens.` }
    }
    const reply = isSummary(raw) ? summary(raw) : answers.shift() ?? { type: 'text', text: '好的' }
    return 'type' in reply && (reply.type === 'text' || reply.type === 'tool')
      ? { ...reply, usage: reportsUsage ? { input, output: 50 } : { input: 0, output: 0 } } : reply
  })
  let tidyAt = input.tidyAt ?? 80
  const spec = (name: string) => [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].find((tool) => tool.name === name)!
  const options: OpenLaneOptions = {
    projectDir, systemPrompt: rules, fetch: globalThis.fetch, tidyAt: () => tidyAt,
    tools: [
      bindLaneTool(spec('read_script'), async () => ({ ok: true, text: script() })),
      bindLaneTool(spec('look_at_canvas'), async () => ({ ok: true, text: canvas() })),
      bindLaneTool(spec('preview_timeline'), async () => ({ ok: true, text: '逐段看过了', images: [{ type: 'image', mimeType: 'image/jpeg', data: PICTURE_DATA }] })),
    ],
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none', contextWindow: window },
  }
  let lane = await openLane(options)
  onTestFinished(async () => { await lane.close(); await http.close(); cleanupTestTemp(projectDir) })
  let calls = 0
  /** 他说一句；助手先读这几样（一组就是一步里一起读），再答这一句。 */
  const say = async (text: string, { reads = [], answer = '好的' }: { reads?: (string | string[])[]; answer?: string } = {}) => {
    answers.push(...reads.map((names): FixtureReply => ({
      type: 'tool', calls: [names].flat().map((name) => ({ id: `call-${++calls}`, name, arguments: {} })),
    })), { type: 'text', text: answer })
    await lane.execute({ kind: 'prompt', text })
  }
  const parts = (kind: string) => lane.projection().parts.flatMap((part) => (part.kind === kind && 'text' in part ? [part.text] : []))
  return {
    say, requests, refused, answers, parts, options,
    lane: () => lane,
    context: () => lane.projection().usage.context,
    chat: () => requests.filter((raw) => !isSummary(raw)),
    summaries: () => requests.filter(isSummary),
    choose: (at: LaneTidyAt) => { tidyAt = at; lane.refreshTidyAt() },
    reopen: async () => {
      const { sessionId } = lane
      await lane.close()
      lane = await openLane({ ...options, sessionId })
    },
    entries: async () => {
      const { sessionId } = lane
      await lane.close()
      const { session, release } = await openLaneSession({ projectDir, sessionId })
      const entries = [...session.branchEntries()]
      await release()
      lane = await openLane({ ...options, sessionId })
      return entries
    },
  }
}

it('pi 挑「收起哪一段」的那个函数还在老地方', async () => {
  expect(typeof await loadPrepareCompaction()).toBe('function')
})

it('平时发过的内容一个字不改：三轮里画布变了三次、剧本读了三遍，每次请求都是上一次原样接着写', async () => {
  let version = 0
  const { say, requests } = await talk({ window: 1_000_000, canvas: () => long(3_000, `画布第 ${++version} 版`), script: () => long(5_000, '剧本') })
  for (const text of ['拆成分镜', '第二镜再亮一点', '排到时间轴上']) await say(text, { reads: ['read_script', 'look_at_canvas', 'look_at_canvas'] })
  expect(requests).toHaveLength(12)
  for (const [index, raw] of requests.entries()) {
    if (index === 0) continue
    const [before, after] = [JSON.parse(requests[index - 1]!), JSON.parse(raw)]
    expect(after.tools).toEqual(before.tools)
    expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages)
  }
})

describe('一回合里反复读长剧本', () => {
  it('没变的只带一份', async () => {
    const { say, requests, context } = await talk({ script: () => long(14_000, '剧本') })
    await say('逐场核对', { reads: Array(8).fill('read_script') })
    expect(requests).toHaveLength(9)
    expect(requests.at(-1)!.split('剧本：').length - 1).toBe(1)
    expect(requests.at(-1)).toContain('Nothing changed')
    expect(context().tokens).toMatchObject({ state: 'known' })
  })

  it.each([true, false])('每次都变的，中途自己清掉过期的那几份：不撑爆，也不用整理（供应商报用量：%s）', async (reportsUsage) => {
    let version = 0
    // 系统提示占掉三分之一：清掉旧读数以后要从头估，漏算它就看不出快满了。
    const { say, requests, refused, summaries, chat } = await talk({ reportsUsage, rules: long(30_000, '规矩'), script: () => long(14_000, `剧本第 ${++version} 版`) })
    await say('改到顺为止', { reads: Array(12).fill('read_script') })
    expect(refused).toEqual([])
    expect(summaries()).toEqual([])
    expect(chat()).toHaveLength(13)
    expect(requests.at(-1)).toContain('剧本第 12 版')
    expect(requests.at(-1)).not.toContain('剧本第 1 版')
  })
})

describe('快装满时', () => {
  type Talking = Awaited<ReturnType<typeof talk>>
  let turn = 0
  /** 一句一句聊下去，直到……；真聊不到那儿就算没过。 */
  const chatUntil = async (one: Talking, reached: () => boolean, size = 4_000) => {
    for (let left = 60; !reached(); left -= 1) {
      expect(left).toBeGreaterThan(0)
      await one.say(`第 ${turn += 1} 句话`, { answer: long(size, `回答 ${turn}`) })
    }
  }
  const drafting = (one: Talking) => () => one.summaries().length > 0
  const tidied = (one: Talking) => () => one.parts('tidied').length > 0

  it('要点先在后台写好，到点直接换上：只写一次，创作者的话一句不少，整理完离线还远', async () => {
    let canvas = 0
    const one = await talk({ canvas: () => `画布第 ${++canvas} 版` })
    await one.say('先看看画布', { reads: ['look_at_canvas'] })
    await chatUntil(one, drafting(one))
    const said = one.parts('user').length
    await chatUntil(one, tidied(one))
    // 开始写要点以后，至少还有一句是在换上之前答完的：他没有等。
    expect(one.parts('user').length - said).toBeGreaterThan(1)
    await one.say('整理完接着说')
    expect(one.refused).toEqual([])
    expect(one.summaries()).toHaveLength(1)
    const after = one.requests.at(-1)!
    expect(after).toContain('要点正文')
    expect(countTokens(after)).toBeLessThan(96_000 / 2)
    for (const text of one.parts('user')) expect(after).toContain(text)
    // 片子现状是换上那一刻重新读的，不是要点转述的。
    expect(after).toContain('画布第 2 版')
    expect(after).not.toContain('画布第 1 版')
    expect(one.summaries()[0]).toContain('they are read again from the project')
    expect(one.context()).not.toHaveProperty('estimated')
  })

  it('后台正写着的时候说的话不等、不丢；到点了还没写完就等这一份，不另写', async () => {
    let write!: (reply: FixtureReply) => void
    const written = new Promise<FixtureReply>((resolve) => { write = resolve })
    const one = await talk({ summary: () => ({ type: 'deferred', beforeReply: () => written }) })
    await chatUntil(one, drafting(one))
    await one.say('写要点时说的这一句', { answer: '答了' })
    expect(one.parts('assistant-text').at(-1)).toBe('答了')
    const filling = chatUntil(one, tidied(one))
    await vi.waitFor(() => expect(one.lane().projection().compacting).toBe(true))
    write({ type: 'text', text: '要点正文' })
    await filling
    expect(one.summaries()).toHaveLength(1)
    await one.say('换上以后')
    const after = one.chat().at(-1)!
    expect(after).toContain('要点正文')
    expect(after).toContain('写要点时说的这一句')
  })

  it('写到一半关掉：不留半份；重开接着聊，整理也只有一次', async () => {
    let done = false
    const one = await talk({ summary: () => (done ? { type: 'text', text: '要点正文' } : { type: 'deferred', beforeReply: () => new Promise(() => undefined) }) })
    await chatUntil(one, drafting(one))
    done = true
    const before = await one.entries()
    expect(before.filter(({ type }) => type === 'compaction' || type === 'usage')).toEqual([])
    await chatUntil(one, tidied(one))
    expect(one.refused).toEqual([])
    expect((await one.entries()).filter(({ type }) => type === 'compaction')).toHaveLength(1)
  })

  it('每一句都重读一遍长剧本、一读就过线：先清旧的接着答，要点在后台写，他一次也不停下来等', async () => {
    let version = 0
    let waited = 0
    const one: Talking = await talk({
      window: 64_000, rules: long(17_000, '规矩'), script: () => long(14_000, `剧本第 ${++version} 版`),
      summary: () => { waited += one.lane().projection().compacting ? 1 : 0; return { type: 'text', text: '要点正文' } },
    })
    for (let index = 1; index <= 10; index += 1) await one.say(`收紧第 ${index} 场`, { reads: ['read_script'], answer: long(2_000, `第 ${index} 场`) })
    expect(waited).toBe(0)
    expect(one.refused).toEqual([])
    expect(one.parts('tidied').length).toBeGreaterThan(0)
    expect(one.summaries().length).toBeLessThan(6)
  })

  it('后台写要点花的钱，用没用上都算进「已花」', async () => {
    const one = await talk()
    one.options.model = { ...one.options.model, tokenPricing: { inputPerMTokUsd: 1, outputPerMTokUsd: 2 } }
    await one.reopen()
    await chatUntil(one, tidied(one))
    const cost = one.requests.reduce((sum, raw) => sum + countTokens(raw), 0) / 1e6 + one.requests.length * 50 * 2 / 1e6
    const spent = one.lane().projection().usage.cost
    expect(spent.state === 'known' && spent.value).toBeCloseTo(cost, 6)
  })

  it('上一句发起的后台要点在下一句回答前落账，不算进下一句，重开也一样', async () => {
    let write!: (reply: FixtureReply) => void
    const summary = new Promise<FixtureReply>((resolve) => { write = resolve })
    const one = await talk({ summary: () => ({ type: 'deferred', beforeReply: () => summary }) })
    one.options.model = { ...one.options.model, tokenPricing: { inputPerMTokUsd: 1, outputPerMTokUsd: 2 } }
    await one.reopen()
    await chatUntil(one, drafting(one))
    const before = one.lane().projection().usage
    const spent = one.chat().reduce((sum, raw) => sum + countTokens(raw) + 50 * 2, 0)

    // 看到下一句的请求才让要点写完。等它那 6 个 token 落了账，再让下一句答完。
    let finish!: (reply: FixtureReply) => void
    const answer = new Promise<FixtureReply>((resolve) => { finish = resolve })
    one.answers.push({ type: 'deferred', beforeReply: () => {
      write({ type: 'text', text: '要点正文', usage: { input: 5, output: 1 } })
      return answer
    } })
    const pending = one.lane().execute({ kind: 'prompt', text: '接着说' })
    try {
      await vi.waitFor(() => expect(one.lane().projection().usage.totalTokens).toBe(before.totalTokens + 6))
    } finally {
      finish({ type: 'text', text: '接着答', usage: { input: 32, output: 4 } })
      await pending
    }
    const check = () => {
      const { cost, turnCost, turnId } = one.lane().projection().usage
      expect(turnId).toBeDefined()
      expect(turnId).not.toBe(before.turnId)
      expect(cost.state === 'known' && cost.value).toBeCloseTo((spent + 7 + 40) / 1e6, 10)
      expect(turnCost?.state === 'known' && turnCost.value).toBeCloseTo(40 / 1e6, 10)
    }
    await vi.waitFor(check)
    await one.reopen()
    check()
  })

  it('刚说完的一句自己就占了大半：收起来腾不出地方，先不写；有得收了才写，也只写一次', async () => {
    const one = await talk()
    await one.say('写一整部', { answer: long(68_000, '一整部') })
    await one.say('接着说', { answer: '接着答' })
    expect(one.summaries()).toEqual([])
    await chatUntil(one, tidied(one))
    expect(one.summaries()).toHaveLength(1)
    expect(one.refused).toEqual([])
  })

  it('写坏了：对话照常，不在后台一遍遍花钱', async () => {
    const one = await talk({ summary: () => ({ type: 'error', status: 400, message: 'summary model is gone' }) })
    await chatUntil(one, drafting(one))
    await one.say('接着说', { answer: '接着答' })
    expect(one.summaries()).toHaveLength(1)
    expect(one.parts('assistant-text').at(-1)).toBe('接着答')
    // 过了线也一样：他说一句只再试一次，不是助手每走一步都试。
    await one.say('写长一点', { answer: long(15_000, '很长') })
    const tried = one.summaries().length
    await one.say('都读一遍', { reads: ['read_script', 'look_at_canvas', 'read_script', 'look_at_canvas'], answer: '读完了' })
    expect(one.summaries()).toHaveLength(tried + 1)
    expect(one.parts('assistant-text').at(-1)).toBe('读完了')
    expect(one.parts('tidied')).toEqual([])
    expect(one.refused).toEqual([])
  })
})

describe('32k 的小窗口', () => {
  it.each([80, 90] as const)('到百分之 %i 整理：聊 30 句，一次都没撑爆', async (tidyAt) => {
    const one = await talk({ window: 32_000, tidyAt, canvas: () => long(1_500, '画布') })
    for (let turn = 0; turn < 30; turn += 1) await one.say(`第 ${turn} 句话`, { reads: turn % 3 ? [] : ['look_at_canvas'], answer: long(1_500, `回答 ${turn}`) })
    expect(one.refused).toEqual([])
    expect(one.parts('assistant-text').filter((text) => text !== '')).toHaveLength(30)
    expect(one.parts('tidied').length).toBeGreaterThan(0)
    // 不是每一句都停下来整理一次。
    expect(one.parts('tidied').length).toBeLessThan(8)
  })

  it('不自动：不会自己整理；装满前先说，点了整理才整理，之后又能聊', async () => {
    const one = await talk({ window: 32_000, tidyAt: 'off' })
    let turn = 0
    while (!one.context().full && turn < 40) await one.say(`第 ${turn += 1} 句话`, { answer: long(1_500, `回答 ${turn}`) })
    expect(one.context()).toMatchObject({ full: true, tidyAt: 'off', capacity: 32_000 })
    expect(one.refused).toEqual([])
    expect(one.summaries()).toEqual([])
    await one.lane().execute({ kind: 'compact' })
    expect(one.context()).toMatchObject({ estimated: true })
    expect(one.context().full).toBeUndefined()
    await one.say('接着聊', { answer: '好' })
    expect(one.refused).toEqual([])
    expect(one.parts('user')).toHaveLength(turn + 1)
  })

  it('开着的对话里改成不自动、再改回来，马上算数', async () => {
    const one = await talk({ window: 32_000 })
    one.choose('off')
    expect(one.context()).toMatchObject({ tidyAt: 'off' })
    for (let turn = 0; turn < 18; turn += 1) await one.say(`第 ${turn} 句话`, { answer: long(1_500, `回答 ${turn}`) })
    expect(one.summaries()).toEqual([])
    one.choose(80)
    await one.say('再来一句', { answer: '好' })
    expect(one.parts('tidied')).toHaveLength(1)
    expect(one.refused).toEqual([])
  })
})

describe('什么时候都不发装不下的请求', () => {
  it.each([[96_000, 80], [128_000, 90]] as const)('窗口 %i、到百分之 %i 整理：回答很长、看很多图、整理完马上又读一大段，一起来', async (window, tidyAt) => {
    let version = 0
    const one = await talk({ window, tidyAt, script: () => long(14_000, `剧本第 ${++version} 版`), canvas: () => long(9_000, `画布第 ${++version} 版`) })
    let seen = 0
    let afterTidy = 0
    for (let turn = 1; turn <= 40; turn += 1) {
      const fresh = one.parts('tidied').length > seen
      seen = one.parts('tidied').length
      if (fresh) afterTidy += 1
      await one.say(`第 ${turn} 句话`, {
        // 刚整理完：一步里三样一起读，再接着读两遍剧本。平时：隔一句看三张图。
        reads: fresh ? [['read_script', 'look_at_canvas', 'preview_timeline'], 'read_script', 'read_script'] : turn % 2 ? Array(3).fill('preview_timeline') : [],
        answer: long(turn % 3 ? 6_000 : 12_000, `回答 ${turn}`),
      })
    }
    expect(one.refused).toEqual([])
    expect(afterTidy).toBeGreaterThan(1)
    for (let turn = 1; turn <= 40; turn += 1) expect(one.requests.at(-1)).toContain(`第 ${turn} 句话`)
    const answered = (await one.entries()).filter((entry) => entry.type === 'message' && entry.message.role === 'assistant' && entry.message.stopReason === 'stop')
    expect(answered).toHaveLength(40)
  })
})

it('中文多的长对话，整理完不会马上又到线', async () => {
  const one = await talk({ window: 128_000 })
  let turn = 0
  while (!one.parts('tidied').length && turn < 60) await one.say(`第 ${turn += 1} 句话`, { answer: long(6_000, `回答 ${turn}`) })
  const tidiedAt = turn
  while (one.parts('tidied').length < 2 && turn < 120) await one.say(`第 ${turn += 1} 句话`, { answer: long(6_000, `回答 ${turn}`) })
  expect(turn - tidiedAt).toBeGreaterThan(5)
  expect(one.refused).toEqual([])
})

describe('他改过的要点', () => {
  const EDITED = '主角穿蓝外套\n第三镜不要慢动作'

  it('关掉重开还是他改的那份；再整理一次，中间说的话写进去了，他改的一句不少，删掉的不回来', async () => {
    let round = 0
    const one = await talk({ window: 32_000, tidyAt: 'off', summary: () => ({ type: 'text', text: round++ ? '新的要点\n主角穿红外套' : '主角穿红外套\n第三镜慢动作' }) })
    for (let turn = 0; turn < 5; turn += 1) await one.say(`第 ${turn} 句话`, { answer: long(1_500, `回答 ${turn}`) })
    await one.lane().execute({ kind: 'compact' })
    const note = () => one.lane().projection().parts.filter((part) => part.kind === 'tidied').at(-1)!
    await one.say('整理以后的一句', { answer: long(1_500, '整理以后的回答') })
    await one.lane().execute({ kind: 'edit-summary', entryId: note().entryId!, text: EDITED })
    expect(one.parts('tidied')).toEqual([EDITED])
    await one.reopen()
    expect(one.parts('tidied')).toEqual([EDITED])
    expect(note()).toMatchObject({ editable: true })

    await one.say('改完以后的第一句', { answer: long(3_000, '改完以后的回答') })
    const sent = one.chat().at(-1)!
    expect(sent).toContain('主角穿蓝外套')
    expect(sent).toContain('整理以后的一句')
    expect(sent).not.toContain('主角穿红外套')

    await one.say('改完以后的第二句', { answer: long(3_000, '第二个回答') })
    await one.lane().execute({ kind: 'compact' })
    const [second, ...more] = one.requests.slice(one.requests.indexOf(sent) + 1).filter(isSummary)
    expect(more).toEqual([])
    expect(second).toContain('改完以后的第一句')
    expect(second).toContain('第三镜不要慢动作')
    expect(one.parts('tidied')).toHaveLength(2)
    expect(one.parts('tidied')[1]).toContain('主角穿蓝外套')
    expect(one.parts('tidied')[1]).toContain('第三镜不要慢动作')
    expect(one.parts('tidied')[1]).not.toContain('主角穿红外套')
    // 改过的话再整理一遍，仍然只有最近的一份能改。
    await one.reopen()
    expect(one.lane().projection().parts.flatMap((part) => (part.kind === 'tidied' ? [part.editable === true] : []))).toEqual([false, true])
  })

  it('写要点的没照他改的写：他那几句放在最前面，不会落到别的小标题下面', async () => {
    const one = await talk({ window: 32_000, tidyAt: 'off', summary: () => ({ type: 'text', text: '主角穿红外套\n\n还没定\n开头要不要雨声' }) })
    for (let turn = 0; turn < 5; turn += 1) await one.say(`第 ${turn} 句话`, { answer: long(1_500, `回答 ${turn}`) })
    await one.lane().execute({ kind: 'compact' })
    const { entryId } = one.lane().projection().parts.find((part) => part.kind === 'tidied')!
    await one.lane().execute({ kind: 'edit-summary', entryId: entryId!, text: '主角穿蓝外套\n\n还没定\n开头要不要雨声' })
    for (const text of ['改完以后', '再来一句']) await one.say(text, { answer: long(3_000, text) })
    await one.lane().execute({ kind: 'compact' })
    expect(one.parts('tidied').at(-1)).toBe('主角穿蓝外套\n\n还没定\n开头要不要雨声')
  })

  it('他看到、改到的只有要点；他说过的原话照样跟着发给助手，改完、再整理一次都在', async () => {
    const one = await talk({ window: 32_000, tidyAt: 'off', summary: () => ({ type: 'text', text: '主角穿红外套\n第三镜慢动作' }) })
    for (let turn = 0; turn < 5; turn += 1) await one.say(`第 ${turn} 句话`, { answer: long(1_500, `回答 ${turn}`) })
    await one.lane().execute({ kind: 'compact' })
    expect(one.parts('tidied')).toEqual(['主角穿红外套\n第三镜慢动作'])
    const { entryId } = one.lane().projection().parts.find((part) => part.kind === 'tidied')!
    await one.lane().execute({ kind: 'edit-summary', entryId: entryId!, text: EDITED })
    await one.say('改完以后', { answer: long(3_000, '改完以后的回答') })
    expect(one.chat().at(-1)).toContain('第 0 句话')
    expect(one.chat().at(-1)).toContain('以要点为准')

    await one.say('再来一句', { answer: long(3_000, '再来的回答') })
    await one.lane().execute({ kind: 'compact' })
    expect(one.parts('tidied').at(-1)).toBe(EDITED)
    await one.say('整理完接着', { answer: '好' })
    for (const said of ['第 0 句话', '改完以后', '以要点为准']) expect(one.chat().at(-1)).toContain(said)
  })

  it('后台写要点时他改了旧的那份：那次写的作废，不盖掉他改的', async () => {
    let write: ((reply: FixtureReply) => void) | undefined
    let hold = false
    const one = await talk({
      summary: () => (hold && !write
        ? { type: 'deferred', beforeReply: () => new Promise((resolve) => { write = resolve }) } : { type: 'text', text: '主角穿红外套' }),
    })
    for (let turn = 0; turn < 3; turn += 1) await one.say(`第 ${turn} 句话`, { answer: long(8_000, `回答 ${turn}`) })
    await one.lane().execute({ kind: 'compact' })
    hold = true
    for (let turn = 3; turn < 40 && !write; turn += 1) await one.say(`第 ${turn} 句话`, { answer: long(4_000, `回答 ${turn}`) })
    expect(write).toBeDefined()
    const note = one.lane().projection().parts.find((part) => part.kind === 'tidied')!
    await one.lane().execute({ kind: 'edit-summary', entryId: note.entryId!, text: EDITED })
    write!({ type: 'text', text: '旧的后台要点' })
    await one.say('接着', { answer: '好' })
    expect(one.chat().at(-1)).toContain('主角穿蓝外套')
    expect(one.chat().at(-1)).not.toContain('旧的后台要点')
  })

  it('更早的那份、空的、认不得的都不收', async () => {
    const one = await talk({ window: 32_000, tidyAt: 'off' })
    for (let turn = 0; turn < 5; turn += 1) await one.say(`第 ${turn} 句话`, { answer: long(1_500, `回答 ${turn}`) })
    await one.lane().execute({ kind: 'compact' })
    const { entryId } = one.lane().projection().parts.find((part) => part.kind === 'tidied')!
    await expect(one.lane().execute({ kind: 'edit-summary', entryId: 'nobody', text: '改' })).rejects.toThrow('agent_lane_invalid_command')
    await expect(one.lane().execute({ kind: 'edit-summary', entryId: entryId!, text: '   ' })).rejects.toThrow('agent_lane_invalid_command')
    expect(one.parts('tidied')).toHaveLength(1)
  })
})

it('读数里带图的、短的、读失败的、不是快照的，都不说「没变」', async () => {
  const projectDir = makeTempDir('nomi-unchanged-')
  const { session, release } = await openLaneSession({ projectDir })
  onTestFinished(async () => { await release(); cleanupTestTemp(projectDir) })
  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
  const body = long(2_000, '画布')
  await session.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: 'a', name: 'look_at_canvas', arguments: {} }], api: 'openai-completions', provider: 'f', model: 'f', stopReason: 'toolUse', timestamp: 0, usage })
  await session.appendMessage({ role: 'toolResult', toolCallId: 'a', toolName: 'look_at_canvas', content: [{ type: 'text', text: body }], isError: false, timestamp: 0 })
  const again = (read: Partial<Parameters<typeof unchangedRead>[2]>) =>
    unchangedRead(session, LANE_MODEL_TOOL_CATALOG, { toolName: 'look_at_canvas', args: {}, content: [{ type: 'text', text: body } as never], ...read })
  expect(again({})).toContain('Nothing changed')
  expect(again({ content: [{ type: 'text', text: `${body}变了` } as never] })).toBeUndefined()
  expect(again({ content: [{ type: 'text', text: body } as never, { type: 'image' }] })).toBeUndefined()
  expect(again({ content: [{ type: 'text', text: '短' } as never] })).toBeUndefined()
  expect(again({ toolName: 'ask_user' })).toBeUndefined()
})

it('停用整理时：后台预写要点也不起，一次整理请求都不发；放开后恢复', async () => {
  onTestFinished(() => adoptPausedList(NOTHING_PAUSED, Date.now()))
  adoptPausedList({ ...NOTHING_PAUSED, pausedFeatures: ['tidy'] }, Date.now())
  const one = await talk({ window: 96_000 })
  for (let i = 1; i <= 18; i += 1) {
    await one.say(`第 ${i} 句话`, { answer: long(4_000, `回答 ${i}`) })
  }
  expect(one.summaries()).toEqual([])
  expect(one.parts('tidied')).toEqual([])

  adoptPausedList(NOTHING_PAUSED, Date.now())
  await one.say('放开后再聊一句', { answer: long(4_000, '放开后的回答') })
  expect(one.summaries().length).toBeGreaterThan(0)
})
