import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGenerationNode } from './generationRunController'
import { generateText } from './textActions'
import { withConnectedTextPrompts } from './connectedTextPrompt'
import { requestTaskCancel } from './localTaskControl'
import { bodyBeforeReplaced, pendingWriting } from './textGenerationDocument'
import { useGenerationQueueStore } from './generationQueueStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { replayCanvasEvents, type CanvasProjection } from '../events/canvasEventReducer'
import { createProjectSessionTestHarness, testProjectBinding, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { createProjectRecord } from '../../project/projectNormalize'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import type { GenerationCanvasNode, TiptapDocJson } from '../model/generationCanvasTypes'
import type { TaskResultDto } from '../../api/taskApi'

// 模型写的字怎么进正文：写的时候正文只归创作者，写完、停下、断掉时并一次（docs/plan/2026-12-24-canvas-text-writing.md 反例 1–13）。
// 全走公开的门：起跑 runGenerationNode、停 requestTaskCancel、创作者打字 writeNodeBody、Agent 写 setNodeText。唯一的假东西是模型的回复。
const PROJECT = 'project-test'
/** 主进程那一侧：盘上的项目，和「只改一个节点」那扇写门。读盘走产品自己的读法。 */
const disk = new Map<string, { payload: { generationCanvas: CanvasProjection } }>()
const projects = {
  readAsync: async (projectId: string) => structuredClone(disk.get(projectId) ?? null),
  applyCanvasNodePatch: async ({ projectId, nodeId, patch }: { projectId: string; nodeId: string; patch: object }) => {
    const canvas = disk.get(projectId)?.payload.generationCanvas
    if (!canvas) return { applied: false }
    canvas.nodes = structuredClone(canvas.nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)))
    return { applied: true }
  },
}

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const doc = (...lines: string[]): TiptapDocJson => ({ type: 'doc', content: lines.map(paragraph) })
const ORIGINAL = ['林夏把旧船票攥在手里。', '远处汽笛响了两声。']
const store = useGenerationCanvasStore.getState
const node = (id: string) => store().nodes.find((candidate) => candidate.id === id)!
const lines = (target: Pick<GenerationCanvasNode, 'contentJson'>): string[] => ((target.contentJson?.content ?? []) as Array<{ content?: Array<{ text?: string }> }>)
  .map((block) => (block.content ?? []).map((part) => part.text ?? '').join(''))
const kept = (target: GenerationCanvasNode) => target.runs?.[0]?.writing

let session: ProjectSessionTestHarness

function textNode(body: string[], meta: Record<string, unknown> = {}): string {
  const { id } = store().addNode({ kind: 'text', title: '', prompt: '写', position: { x: 0, y: 0 } })
  store().writeNodeBody(id, doc(...body))
  store().updateNode(id, { meta: { modelVendor: 'v', modelKey: 'm', textGenMode: 'append', ...meta } }, { history: false })
  return id
}
/** 创作者在节点里选中了第一句。 */
const firstLine = { textGenMode: 'rewrite', textGenSelection: { from: 1, to: 1 + ORIGINAL[0].length, text: ORIGINAL[0] } }
/** 接在它后面的图片节点，真正发给模型的话。 */
const sentDownstream = (source: GenerationCanvasNode): string | undefined => {
  const image: GenerationCanvasNode = { id: 'down', kind: 'image', title: '', position: { x: 0, y: 0 }, prompt: '', references: [source.id] }
  return withConnectedTextPrompts(image, { nodes: [source, image], edges: [{ id: 'e', source: source.id, target: 'down', mode: 'reference', order: 0 }] }).prompt
}

type Run = { say: (delta: string) => void; finish: () => Promise<unknown>; stop: () => Promise<unknown>; breakOff: () => Promise<unknown> }
/** 起跑一次，停在「模型还没出字」；之后由用例说模型什么时候写、什么时候停。 */
async function begin(id: string): Promise<Run> {
  let written = ''
  let say: ((delta: string) => void) | undefined
  let settle!: { resolve: (value: TaskResultDto) => void; reject: (error: unknown) => void }
  const outcome = runGenerationNode(id, {
    target: testProjectBinding(PROJECT),
    executor: (running, context) => generateText(running, {
      projectTarget: context.projectTarget, referenceContext: { nodes: context.nodes, edges: context.edges },
      onProgress: context.onProgress, ...('onTextDelta' in context ? { onTextDelta: context.onTextDelta } : {}),
      runTextStream: (_vendor, _request, _project, { onDelta, signal }) => new Promise((resolve, reject) => {
        settle = { resolve, reject }
        signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true })
        say = (delta) => { written += delta; onDelta?.(delta) }
      }),
    }),
  }).then(() => 'success', (error: unknown) => error)
  await vi.waitFor(() => expect(say).toBeDefined())
  const started = node(id)
  const ended = async () => { const value = await outcome; await Promise.resolve(); return value }
  return {
    say: say!,
    finish: () => { settle.resolve({ id: 'task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: written } }] } }); return ended() },
    stop: () => { requestTaskCancel(started, () => {}); return ended() },
    breakOff: () => { settle.reject(new Error('fetch failed')); return ended() },
  }
}
const ENDINGS = ['finish', 'stop', 'breakOff'] as const

/** 把此刻的画布存成盘上那一份。 */
function putOnDisk(): void {
  const { nodes, edges, groups } = store()
  const payload = { ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes, edges, groups, selectedNodeIds: [] } }
  const summary = { id: PROJECT, name: 'p', createdAt: 1, updatedAt: 1, revision: 1, savedAt: 1 }
  disk.set(PROJECT, structuredClone({ ...createProjectRecord(summary, payload), ...testProjectBinding(PROJECT), id: PROJECT }) as never)
}
async function leaveProject({ save = true } = {}): Promise<void> {
  if (save) putOnDisk()
  await session.open('project-other')
  store().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
}
const saved = (id: string) => disk.get(PROJECT)!.payload.generationCanvas.nodes.find((candidate) => candidate.id === id)!
async function comeBack(): Promise<void> {
  await session.open(PROJECT)
  store().restoreSnapshot(structuredClone(disk.get(PROJECT)!.payload.generationCanvas) as never)
}

beforeEach(async () => {
  disk.clear()
  vi.stubGlobal('window', { nomiDesktop: { projects } })
  __resetGenerationCanvasHistoryForTests()
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  store().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  session = createProjectSessionTestHarness()
  await session.open(PROJECT)
})
afterEach(() => { setCanvasEventSinkForTests(null); session.dispose(); vi.unstubAllGlobals() })

describe('写的时候，正文只归创作者', () => {
  it.each([['append', {}], ['replace', { textGenMode: 'replace' }], ['translate', { textGenPreset: 'translate' }], ['rewrite', firstLine]] as const)('%s：正在写的字不进正文，写完才并一次', async (_way, meta) => {
    const id = textNode(ORIGINAL, meta)
    const run = await begin(id)
    run.say('她数了')
    expect(lines(node(id))).toEqual(ORIGINAL)
    run.say('三遍。')
    expect(lines(node(id))).toEqual(ORIGINAL)
    expect(kept(node(id))?.text).toBe('她数了三遍。')
    expect(await run.finish()).toBe('success')
    expect(lines(node(id)).filter((line) => line === '她数了三遍。')).toHaveLength(1)
    expect(kept(node(id))).toBeUndefined()
  })

  it.each([
    ['出字之前', 0], ['出字当中', 1],
  ])('续写，%s在第一段打了一句：写完两边都在', async (_when, said) => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    if (said) run.say('她数了')
    store().writeNodeBody(id, doc('我加的一句。', ...ORIGINAL))
    if (!said) run.say('她数了')
    run.say('三遍。')
    expect(await run.finish()).toBe('success')
    expect(lines(node(id))).toEqual(['我加的一句。', ...ORIGINAL, '她数了三遍。'])
  })

  it('续写时打在正文末尾：创作者打的在前，写的在后', async () => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    run.say('她数了三遍。')
    store().writeNodeBody(id, doc(...ORIGINAL, '我加的一句。'))
    await run.finish()
    expect(lines(node(id))).toEqual([...ORIGINAL, '我加的一句。', '她数了三遍。'])
  })

  it.each([
    ['续写', {}, ['Agent 加的一句。'], [...ORIGINAL, 'Agent 加的一句。', '她数了三遍。']],
    ['整篇重写', { textGenMode: 'replace' }, ['Agent 加的一句。'], [...ORIGINAL, 'Agent 加的一句。']],
  ] as const)('%s到一半，Agent 往同一个节点接着写：Agent 写的一个字不少', async (_way, meta, added, expected) => {
    const id = textNode(ORIGINAL, meta)
    const run = await begin(id)
    run.say('她数了')
    store().setNodeText(id, added.join('\n'), 'append')
    run.say('三遍。')
    await run.finish()
    expect(lines(node(id))).toEqual(expected)
  })

  it('一批一批的字只标「该存盘」，不往日志里一批一条', async () => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    const events: unknown[] = []
    setCanvasEventSinkForTests((batch) => { events.push(...batch) })
    const before = store().persistRevision
    for (let index = 0; index < 40; index += 1) run.say('字')
    expect(events).toEqual([])
    expect(store().persistRevision).toBeGreaterThan(before)
    await run.finish()
    expect(events.length).toBeGreaterThan(0)
  })
})

describe('会换掉原文的：写完了、原文没动过，才换', () => {
  const WAYS = [
    ['整篇重写', { textGenMode: 'replace' }, ['她数了三遍。']],
    ['翻译', { textGenPreset: 'translate' }, ['她数了三遍。']],
    ['选中改写', firstLine, ['她数了三遍。', ORIGINAL[1]]],
  ] as const

  it.each(WAYS)('%s：没人动过，换掉', async (_way, meta, expected) => {
    const id = textNode(ORIGINAL, meta)
    const run = await begin(id)
    run.say('她数了三遍。')
    expect(await run.finish()).toBe('success')
    expect(lines(node(id))).toEqual(expected)
    expect(node(id).status).toBe('success')
  })

  it('换掉的原文跟着这次运行留下，整篇连格式；往后接的不用留；下一次运行开始就清掉', async () => {
    const [whole, picked, added] = [textNode(ORIGINAL, { textGenMode: 'replace' }), textNode(ORIGINAL, firstLine), textNode(ORIGINAL)]
    for (const id of [whole, picked, added]) {
      const run = await begin(id)
      run.say('她数了三遍。')
      await run.finish()
    }
    await leaveProject()
    await comeBack()
    expect([whole, picked, added].map((id) => bodyBeforeReplaced(node(id)))).toEqual([doc(...ORIGINAL), doc(...ORIGINAL), undefined])
    const again = await begin(whole)
    expect(node(whole).runs?.some((run) => run.replaced)).toBe(false)
    await again.stop()
  })

  it('换上以后又改过字：那是创作者自己的新一版，不再拿原来的盖它', async () => {
    const id = textNode(ORIGINAL, { textGenMode: 'replace' })
    const run = await begin(id)
    run.say('她数了三遍。')
    await run.finish()
    store().writeNodeBody(id, doc('她数了三遍，又数一遍。'))
    expect(bodyBeforeReplaced(node(id))).toBeUndefined()
  })

  it.each(WAYS)('%s：要换的那段改过，一个字不动，写好的留着看，后面的图片拿到的是改过的原文', async (_way, meta) => {
    const id = textNode(ORIGINAL, meta)
    const run = await begin(id)
    run.say('她数了')
    store().writeNodeBody(id, doc('林夏把旧船票收了起来。', ORIGINAL[1]))
    run.say('三遍。')
    await run.finish()
    expect(lines(node(id))).toEqual(['林夏把旧船票收了起来。', ORIGINAL[1]])
    expect(kept(node(id))).toMatchObject({ text: '她数了三遍。', done: true })
    expect(node(id).status).toBe('idle')
    expect(node(id).result).toBeUndefined()
    expect(sentDownstream(node(id))).toBe(['林夏把旧船票收了起来。', ORIGINAL[1]].join('\n'))
  })

  it('选中改写：只动了别的段落，照样换对地方', async () => {
    const id = textNode(ORIGINAL, firstLine)
    const run = await begin(id)
    run.say('她数了三遍。')
    store().writeNodeBody(id, doc(ORIGINAL[0], '远处没有汽笛。'))
    expect(await run.finish()).toBe('success')
    expect(lines(node(id))).toEqual(['她数了三遍。', '远处没有汽笛。'])
  })

  it.each(WAYS)('%s到一半停下、断线：原文不动，收到的留着看，后面的图片拿到的是原文', async (_way, meta) => {
    for (const ending of ['stop', 'breakOff'] as const) {
      const id = textNode(ORIGINAL, meta)
      const run = await begin(id)
      run.say('她数了')
      await run[ending]()
      expect(lines(node(id))).toEqual(ORIGINAL)
      expect(kept(node(id))?.text).toBe('她数了')
      expect(kept(node(id))?.done).toBeUndefined()
      expect(node(id).status).toBe(ending === 'stop' ? 'idle' : 'error')
      expect(sentDownstream(node(id))).toBe(ORIGINAL.join('\n'))
    }
  })

  it('没换上的那份：关掉再开还在；再跑一次，新的一次开始就清掉', async () => {
    const id = textNode(ORIGINAL, { textGenMode: 'replace' })
    const first = await begin(id)
    first.say('她数了')
    await first.stop()
    await leaveProject()
    await comeBack()
    expect(kept(node(id))?.text).toBe('她数了')
    const second = await begin(id)
    expect(node(id).runs?.map((run) => run.writing?.text)).toEqual(['', undefined])
    second.say('她又数了一遍。')
    await second.finish()
    expect(node(id).runs?.every((run) => !run.writing)).toBe(true)
  })
})

describe('往后接的：收到多少留多少', () => {
  it.each(ENDINGS)('续写，%s：收到的接在当时的末尾', async (ending) => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    run.say('她数了')
    store().writeNodeBody(id, doc('我加的一句。', ...ORIGINAL))
    await run[ending]()
    expect(lines(node(id))).toEqual(['我加的一句。', ...ORIGINAL, '她数了'])
    expect(kept(node(id))).toBeUndefined()
    expect(node(id).status).toBe({ finish: 'success', stop: 'idle', breakOff: 'error' }[ending])
  })

  it.each(['replace', 'rewrite'])('节点本来是空的，点的是 %s：和续写一样，停下也留着', async (textGenMode) => {
    const id = textNode([], { textGenMode })
    const run = await begin(id)
    run.say('她数了')
    await run.stop()
    expect(lines(node(id))).toEqual(['她数了'])
    expect(kept(node(id))).toBeUndefined()
  })

  it('改写但没有选区：当续写', async () => {
    const id = textNode(ORIGINAL, { textGenMode: 'rewrite', textGenSelection: null })
    const run = await begin(id)
    run.say('她数了三遍。')
    await run.finish()
    expect(lines(node(id))).toEqual([...ORIGINAL, '她数了三遍。'])
  })

  it('拆成多条：正文是一个有序列表', async () => {
    const id = textNode(ORIGINAL, { textGenPreset: 'split' })
    const run = await begin(id)
    run.say('1. 门口\n2. 推门\n3. 怀表')
    await run.finish()
    expect(node(id).contentJson?.content).toMatchObject([{ type: 'orderedList', content: [{}, {}, {}] }])
  })

  it.each(ENDINGS.slice(1))('一个字没收到就 %s：正文不动，也不留东西', async (ending) => {
    for (const meta of [{}, { textGenMode: 'replace' }, firstLine]) {
      const id = textNode(ORIGINAL, meta)
      await (await begin(id))[ending]()
      expect(lines(node(id))).toEqual(ORIGINAL)
      expect(kept(node(id))).toBeUndefined()
    }
  })
})

describe('字认准是哪个节点、哪个项目', () => {
  it.each(ENDINGS)('写到一半切走项目，%s：落在原项目盘上那一份，回来只有一份', async (ending) => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    run.say('她数了')
    await leaveProject()
    run.say('三遍。')
    await run[ending]()
    expect(store().nodes).toEqual([])
    expect(lines(saved(id))).toEqual([...ORIGINAL, '她数了三遍。'])
    await comeBack()
    expect(lines(node(id))).toEqual([...ORIGINAL, '她数了三遍。'])
  })

  // 正式版就有：一批批的字只进日志、不算该存，离开时没补存；写完落在盘上，再打开又被日志里的半篇盖回去。
  it('写到一半回项目库，等它写完，关掉再开：整篇都在，日志里没有半篇能盖回来', async () => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    const events: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests((batch) => { events.push(...batch) })
    putOnDisk()
    run.say('她数了')
    await leaveProject({ save: false })
    run.say('三遍。')
    await run.finish()
    const { nodes, edges, groups } = disk.get(PROJECT)!.payload.generationCanvas
    const reopened = replayCanvasEvents(events, { nodes, edges, groups })
    expect(lines(reopened.nodes.find((candidate) => candidate.id === id)!)).toEqual([...ORIGINAL, '她数了三遍。'])
  })

  it('写到一半切走，没写完就回来：接着写，写完只有一份', async () => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    run.say('她数了')
    await leaveProject()
    run.say('三')
    await comeBack()
    expect(lines(node(id))).toEqual(ORIGINAL)
    run.say('遍。')
    expect(kept(node(id))?.text).toBe('她数了三遍。')
    await run.finish()
    expect(lines(node(id))).toEqual([...ORIGINAL, '她数了三遍。'])
  })

  it('写到一半 Nomi 没了：再打开和停下一样，续写的接上、重写的留着看', async () => {
    const [added, whole] = [textNode(ORIGINAL), textNode(ORIGINAL, { textGenMode: 'replace' })]
    const nodes = [added, whole].map((id, index) => ({
      ...structuredClone(node(id)), status: 'running',
      runs: [{ id: `run-${index}`, status: 'running', startedAt: 1, updatedAt: 1, writing: { text: '她数了', into: index ? 'whole' : 'end', before: '' } }],
    }))
    store().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] } as never)
    expect(lines(node(added))).toEqual([...ORIGINAL, '她数了'])
    expect(lines(node(whole))).toEqual(ORIGINAL)
    expect(kept(node(whole))?.text).toBe('她数了')
    expect([node(added).status, node(whole).status]).toEqual(['idle', 'idle'])
  })

  it.each(ENDINGS)('写到一半删了节点，%s 之后撤销：节点回来，字在，只有一份', async (ending) => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    run.say('她数了')
    store().deleteNode(id)
    run.say('三遍。')
    await run[ending]()
    store().undo()
    expect(lines(node(id))).toEqual([...ORIGINAL, '她数了三遍。'])
    store().redo()
    store().undo()
    expect(lines(node(id))).toEqual([...ORIGINAL, '她数了三遍。'])
  })

  it.each(ENDINGS)('%s落地以后，画布撤销别的改动再重做：写的字一直在，只有一份', async (ending) => {
    const id = textNode(ORIGINAL)
    store().updateNodePrompt(id, '换个说法')
    const run = await begin(id)
    run.say('她数了三遍。')
    await run[ending]()
    store().undo()
    expect(lines(node(id))).toEqual([...ORIGINAL, '她数了三遍。'])
    store().redo()
    expect(lines(node(id))).toEqual([...ORIGINAL, '她数了三遍。'])
  })

  it('写的时候 Agent 也写了一句：撤销 Agent 那一步，模型写的字还在', async () => {
    const id = textNode(ORIGINAL)
    const run = await begin(id)
    store().setNodeText(id, '他没抬头。', 'append')
    run.say('她数了三遍。')
    await run.finish()
    expect(lines(node(id))).toEqual([...ORIGINAL, '他没抬头。', '她数了三遍。'])
    store().undo()
    expect(lines(node(id))).toContain('她数了三遍。')
  })

  it('没换上的那份不是落地：撤销 Agent 那一步，正文回到原文，不会这时候又被换掉', async () => {
    const id = textNode(ORIGINAL, { textGenMode: 'replace' })
    const run = await begin(id)
    store().setNodeText(id, '他没抬头。', 'append')
    run.say('整篇重写的一版。')
    await run.finish()
    store().undo()
    expect(lines(node(id))).toEqual(ORIGINAL)
    expect(pendingWriting(node(id))?.text).toBe('整篇重写的一版。')
  })
})
