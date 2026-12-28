// 换了创作者原话的存法以后，老项目里的对话照样打开、照样接着聊。
// 「之前有几句」从盘上的老行直接数，不经过我们的代码；「之后有几句」走两条路：界面读的那份，和 pi 自己真发给模型的那份。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { convertToLlm, SessionManager } from '@earendil-works/pi-coding-agent'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { prepareMainDirectory } from '../../tests/agent-runtime/laneAclFixture.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { LANE_APPROVAL_NOTE_TYPE } from '../shared/agentLane/laneContracts'
import { isLaneInputMessage, laneInputMessage } from '../shared/agentLane/laneInputMessage'
import { openLaneHistoryPage } from './laneHistoryPage.mjs'
import { openLane } from './laneHost.mjs'
import { migrateLaneLegacy } from './laneLegacyMigration.mjs'
import { openLaneSession, type LaneSession } from './laneSession.mjs'
import { LANE_TRACE_NOTE } from './laneTrace.mjs'

const FIXTURES = path.join(process.cwd(), 'tests/fixtures/old-user-data/projects')
const LANE_DIR = '.nomi/agent-sessions/--nomi-lane-main--'
const V3 = path.join(FIXTURES, 'main-77d70f23d-agent-task-card/project', LANE_DIR, '2026-12-17T22-49-12-287Z_01a28631-f4ad-76c2-a799-85220d2181cb.jsonl')
const V4 = path.join(FIXTURES, 'v0.24.1-multiturn-session/project', LANE_DIR, '2026-12-23T10-01-52-829Z_01a2a259-a1bd-71a2-8750-5b1d1cc7a705.jsonl')

/** 样本里一直用的那个模型：没换模型，打开就什么都不该记。 */
const MODEL = { providerId: 'agent-runtime-loopback', modelId: 'agent-runtime-text' }

type Row = Record<string, unknown> & { id?: string; type?: string; customType?: string; message?: { role?: string; content?: string } }
const rowsOf = (text: string): Row[] => text.split('\n').filter(Boolean)
  .flatMap((line) => { const parsed = JSON.parse(line) as Row | Row[]; return Array.isArray(parsed) ? parsed : [parsed] })
const oldWords = (rows: readonly Row[]) => rows.filter((row) => row.message?.role === 'nomi.input').map((row) => row.message!.content!)
const notes = (rows: readonly { type?: string; customType?: string }[], type: string) =>
  rows.filter((row) => row.type === 'custom' && row.customType === type).length

/** 界面和记账读的那份。 */
const wordsOnBranch = (session: LaneSession) => session.branchEntries()
  .flatMap((entry) => (entry.type === 'message' && isLaneInputMessage(entry.message) ? [entry.message.content] : []))
/** pi 自己拼出来、真要发给模型的那份：不经过我们任何一层翻译。 */
const wordsForModel = (manager: SessionManager) => convertToLlm(manager.buildSessionContext().messages).flatMap((message) =>
  message.role !== 'user' ? [] : [typeof message.content === 'string'
    ? message.content : message.content.map((part) => (part.type === 'text' ? part.text : '')).join('')])

const say = (text: string): AgentMessage => laneInputMessage(text, { approvalPolicy: { mode: 'request' } })
function oldProjectDirectory() {
  const projectDir = makeTempDir('nomi-old-conversation-')
  // Vitest runs finished hooks as a stack. Later owners close before their files disappear.
  onTestFinished(() => fs.rmSync(projectDir, { recursive: true, force: true }))
  return projectDir
}

async function projectWith(content: string | undefined) {
  const projectDir = oldProjectDirectory()
  const file = path.join(projectDir, LANE_DIR, path.basename(V3))
  if (content !== undefined) {
    await prepareMainDirectory(projectDir)
    fs.writeFileSync(file, content)
  }
  return { projectDir, file, open: () => openLaneSession({ projectDir, laneName: 'main' }) }
}

/** 老版本整理过的对话：v3 真实样本，补上 0.25.1 写下的那种整理记录和整理后的一轮。 */
function compactedV3(): string {
  const rows = rowsOf(fs.readFileSync(V3, 'utf8'))
  const inputs = rows.filter((row) => row.message?.role === 'nomi.input')
  const last = rows.filter((row) => row.type === 'message' || row.parentId !== null).at(-1)!
  const timestamp = '2026-12-18T00:00:00.000Z'
  const extra = [
    { type: 'compaction', id: 'c0000001', parentId: last.id, timestamp, summary: '前面聊过的', firstKeptEntryId: inputs.at(-1)!.id, tokensBefore: 9000 },
    { type: 'message', id: 'c0000002', parentId: 'c0000001', timestamp, message: { ...inputs[0]!.message, content: '整理以后说的一句' } },
    { type: 'message', id: 'c0000003', parentId: 'c0000002', timestamp, message: { ...fauxAssistantMessage('好'), provider: MODEL.providerId, model: MODEL.modelId, timestamp: Date.parse(timestamp) } },
  ]
  return [...rows, ...extra].map((row) => JSON.stringify(row)).join('\n') + '\n'
}

const samples = [
  { name: 'v3', content: () => fs.readFileSync(V3, 'utf8'), forModel: (words: string[]) => words },
  { name: 'v4', content: () => fs.readFileSync(V4, 'utf8'), forModel: (words: string[]) => words },
  { name: '老版本整理过的', content: compactedV3, forModel: (words: string[]) => ['前面聊过的', ...words.slice(-2)] },
]

describe('老对话换了存法照样接着聊', () => {
  it.each(samples)('$name：人说的话、花钱凭据、点头记录一条不少，接着说一句再开还在', async ({ content, forModel }) => {
    const before = rowsOf(content())
    const words = oldWords(before)
    expect(words.length).toBeGreaterThan(2)
    const project = await projectWith(content())
    const opened = await project.open()
    expect(wordsOnBranch(opened.session)).toEqual(words)
    const sent = wordsForModel(opened.session.manager)
    expect(sent).toHaveLength(forModel(words).length)
    forModel(words).forEach((word, index) => expect(sent[index]).toContain(word))
    for (const type of [LANE_APPROVAL_NOTE_TYPE, 'nomi.ui.task', 'nomi.ui.receipt-authority']) {
      expect(notes(opened.session.entries(), type), type).toBe(notes(before, type))
    }

    // v4 打开时按老规矩先换成 v3 文件；从这一刻起老行一个字节都不许变。
    const onDisk = fs.readFileSync(project.file, 'utf8')
    if (!content().startsWith('{"v":4') && !content().includes('"kind":"header"')) expect(onDisk).toBe(content())
    expect(oldWords(rowsOf(onDisk))).toEqual(words)
    await opened.session.appendMessage(say('接着说的一句'))
    await opened.session.appendMessage(fauxAssistantMessage('好'))
    await opened.release()
    expect(fs.readFileSync(project.file, 'utf8').startsWith(onDisk)).toBe(true)

    const reopened = await project.open()
    try {
      expect(wordsOnBranch(reopened.session)).toEqual([...words, '接着说的一句'])
      expect(wordsForModel(reopened.session.manager)).toEqual([...sent, '接着说的一句'])
    } finally {
      await reopened.release()
    }
  })

  it('最早那种整份存的对话，1,000 条迁进来：往上一页页翻到头一条不少，模型也拿到全部', async () => {
    const projectDir = oldProjectDirectory()
    const said = Array.from({ length: 1000 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: `第 ${index} 条` }))
    fs.mkdirSync(path.join(projectDir, '.nomi'), { recursive: true })
    fs.writeFileSync(path.join(projectDir, '.nomi/agent-session.json'), JSON.stringify({ sessions: { legacy: said } }))
    await migrateLaneLegacy({ projectDir, userDataDir: projectDir, locale: 'zh-CN',
      binding: { projectId: 'p', immutableProjectUuid: '12345678-1234-4234-8234-123456789abc', projectGeneration: 1 },
      labels: () => ({ summaryPrefix: '', unverifiedToolResult: '' }) })
    const { targets } = JSON.parse(fs.readFileSync(path.join(projectDir, '.nomi/lane-legacy-migration.json'), 'utf8')) as { targets: { laneName: string }[] }
    const opened = await openLaneSession({ projectDir, laneName: targets[0]!.laneName })
    try {
      const history = await openLaneHistoryPage(opened.session)
      for (let page = 0; page < 20 && history.state().hasMore; page += 1) await history.older(history.state().before!)
      const shown = history.entries().flatMap((entry) => (entry.type === 'message' ? [JSON.stringify(entry.message)] : []))
      expect(shown.length).toBe(1000)
      expect(shown.findIndex((text, index) => !text.includes(`第 ${index} 条`))).toBe(-1)
      expect(wordsForModel(opened.session.manager).length).toBe(500)
    } finally {
      await opened.release()
    }
  })

  it('退回老版本说过话再升上来：新行老行交错，顺序和内容都对', async () => {
    const project = await projectWith(undefined)
    const first = await project.open()
    const file = first.session.metadata.path
    await first.session.appendMessage(say('新版说的'))
    const tip = await first.session.appendMessage(fauxAssistantMessage('好'))
    await first.release()
    const timestamp = new Date().toISOString()
    fs.appendFileSync(file, `${JSON.stringify({ type: 'message', id: 'd0000001', parentId: tip, timestamp,
      message: { role: 'nomi.input', content: '老版说的', timestamp: Date.now(), context: { approvalPolicy: { mode: 'request' } } } })}\n`)
    const second = await project.open()
    try {
      await second.session.appendMessage(say('又回到新版'))
      expect(wordsOnBranch(second.session)).toEqual(['新版说的', '老版说的', '又回到新版'])
      expect(wordsForModel(second.session.manager)).toEqual(['新版说的', '老版说的', '又回到新版'])
    } finally {
      await second.release()
    }
  })

  it('改口后的老行和新写的行，在 pi 手里是同一种东西', async () => {
    const details = { approvalPolicy: { mode: 'request' as const }, attachments: [{ assetId: 'a1', version: 1 }] }
    const native = await projectWith(undefined)
    const created = await native.open()
    const nativeId = await created.session.appendMessage(laneInputMessage('一句话', details))
    const [row] = rowsOf(fs.readFileSync(created.session.metadata.path, 'utf8')).filter((entry) => entry.id === nativeId)
    const header = rowsOf(fs.readFileSync(created.session.metadata.path, 'utf8'))[0]!
    const nativeMessages = created.session.buildSessionContext().messages
    await created.release()

    const old = await projectWith([header, { type: 'message', id: row!.id, parentId: row!.parentId, timestamp: row!.timestamp,
      message: { role: 'nomi.input', content: '一句话', timestamp: 1, context: details } }].map((entry) => JSON.stringify(entry)).join('\n') + '\n')
    const opened = await old.open()
    try {
      expect(opened.session.manager.getEntries()).toEqual([row])
      expect(opened.session.buildSessionContext().messages).toEqual(nativeMessages)
      // 一句助手回话都没有的老文件也只往后追加，不整份重写。
      const onDisk = fs.readFileSync(old.file, 'utf8')
      await opened.session.appendMessage(say('第二句'))
      expect(fs.readFileSync(old.file, 'utf8').startsWith(onDisk)).toBe(true)
    } finally {
      await opened.release()
    }
  })
})

describe('没有圈、没改过要点、没放过片子现状的老对话', () => {
  async function chat(content: string) {
    const project = await projectWith(content)
    const bodies: string[] = []
    const http = await createHttpFixture(({ raw }) => { bodies.push(raw); return { type: 'text', text: '好', usage: { input: 9_000, output: 5 } } })
    onTestFinished(() => http.close())
    const lane = await openLane({ projectDir: project.projectDir, laneName: 'main', systemPrompt: 'You are Nomi.', fetch: globalThis.fetch, tools: [],
      input: { capture: () => ({ approvalPolicy: { mode: 'request' } }), activate: () => undefined, rewritePayload: (payload) => payload, providerContent: async ({ content: said }) => said },
      model: { ...MODEL, kind: 'openai-compatible', baseURL: http.baseURL, authType: 'none', contextWindow: 128_000 } })
    onTestFinished(() => lane.close())
    return { ...project, lane, bodies, onDisk: () => fs.readFileSync(project.file, 'utf8') }
  }

  it.each(samples)('$name：打开、看圈、关上，文件一个字不变；接着说一句，发给模型的老话也一个字不变', async ({ content, forModel }) => {
    // 对照：只开文件、不接助手。v4 打开时按老规矩换成 v3，换完是什么样以它为准。
    const control = await projectWith(content())
    const opened = await control.open()
    const sentBefore = wordsForModel(opened.session.manager)
    await opened.release()
    // 换存法时那一条的编号每次都新起一个，对照前抹掉。
    const settled = (text: string) => text.replaceAll(/cfg-tools-[0-9a-f]+/g, 'cfg-tools')
    const untouched = settled(fs.readFileSync(control.file, 'utf8'))
    const words = oldWords(rowsOf(content()))

    const { lane, bodies, onDisk } = await chat(content())
    expect(lane.projection().usage.context).toMatchObject({ tidyAt: 80, capacity: 128_000 })
    expect(settled(onDisk())).toBe(untouched)
    expect(lane.projection().parts.flatMap((part) => (part.kind === 'user' ? [part.text] : []))).toEqual(words)

    await lane.execute({ kind: 'prompt', text: '接着说的一句' })
    expect(bodies).toHaveLength(1)
    const sent = (JSON.parse(bodies[0]!) as { messages: { role: string; content: string | { text?: string }[] }[] }).messages
      .flatMap(({ role, content: said }) => (role === 'user' ? [typeof said === 'string' ? said : said.map(({ text }) => text ?? '').join('')] : []))
    expect(sent).toEqual([...sentBefore, '接着说的一句'])
    expect(sent).toHaveLength(forModel(words).length + 1)
    expect(settled(onDisk()).startsWith(untouched)).toBe(true)
  })

  it('老版本把原话接在要点后面存：他只看到要点，改完，原话照样发给助手', async () => {
    const words = '创作者原话（按时间顺序，仅供核对偏好与约束）：\n- 第一句老话'
    const { lane, bodies, onDisk } = await chat(compactedV3().replace('"前面聊过的"', JSON.stringify(`前面聊过的\n\n${words}`)))
    const before = onDisk()
    const note = lane.projection().parts.find((part) => part.kind === 'tidied')!
    expect(note).toMatchObject({ text: '前面聊过的', editable: true })
    await lane.execute({ kind: 'edit-summary', entryId: note.entryId!, text: '前面定了：主角左手戴表' })
    await lane.execute({ kind: 'prompt', text: '接着说的一句' })
    expect(bodies.at(-1)).toContain('主角左手戴表')
    expect(bodies.at(-1)).toContain('第一句老话')
    expect(bodies.at(-1)).not.toContain('前面聊过的')
    expect(onDisk().startsWith(before)).toBe(true)
  })

  it('老版本留下的要点也能改，没写「从哪句起留着」的也一样；改完老的那条还在文件里', async () => {
    const rows = rowsOf(compactedV3()).map((row) => {
      const { firstKeptEntryId: _dropped, ...rest } = row
      return JSON.stringify(row.type === 'compaction' ? rest : row)
    }).join('\n') + '\n'
    for (const content of [compactedV3(), rows]) {
      const { lane, bodies, onDisk } = await chat(content)
      const note = lane.projection().parts.find((part) => part.kind === 'tidied')!
      expect(note).toMatchObject({ text: '前面聊过的', editable: true })
      await lane.execute({ kind: 'edit-summary', entryId: note.entryId!, text: '前面定了：主角左手戴表' })
      await lane.execute({ kind: 'prompt', text: '接着说的一句' })
      expect(bodies.at(-1)).toContain('主角左手戴表')
      expect(bodies.at(-1)).not.toContain('前面聊过的')
      expect(bodies.at(-1)).toContain('整理以后说的一句')
      expect(onDisk().startsWith(content)).toBe(true)
    }
  })
})

describe('新写的对话 pi 自己就能打开', () => {
  it('记过轨迹以后，pi 直接打开也停在对话末尾，每句话都在', async () => {
    const project = await projectWith(undefined)
    const opened = await project.open()
    await opened.session.appendMessage(say('第一句'))
    await opened.session.appendMessage(fauxAssistantMessage('好'))
    await opened.session.appendCustomEntry(LANE_TRACE_NOTE, { runId: 'r1' })
    const file = opened.session.metadata.path
    await opened.release()
    expect(wordsForModel(SessionManager.open(file))).toEqual(['第一句'])
  })

  it('轨迹笔记不进界面，也不把人说的话挤出这一页', async () => {
    const project = await projectWith(undefined)
    const opened = await project.open()
    try {
      for (let index = 0; index < 50; index += 1) {
        await opened.session.appendMessage(say(`第 ${index} 句`))
        await opened.session.appendCustomEntry(LANE_TRACE_NOTE, { runId: `r${index}` })
      }
      const history = await openLaneHistoryPage(opened.session, opened.session.getTipId())
      expect(history.entries()).toHaveLength(50)
      expect(history.entries().every((entry) => entry.type === 'message')).toBe(true)
      expect(history.state().hasMore).toBe(false)
    } finally {
      await opened.release()
    }
  })
})
