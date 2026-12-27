import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateText } from './textActions'
import { getTextGenMode } from './textGenerationDocument'
import { clearTaskCancel, requestTaskCancel } from './localTaskControl'
import { taskCancelRoute } from '../model/taskCancelRoute'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { TaskResultDto } from '../../api/taskApi'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'

const PROJECT_ID = 'project-test'

const textBrain = vi.hoisted(() => ({ current: null as { vendor: string; modelKey: string } | null }))
vi.mock('../../api/promptLibraryApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/promptLibraryApi')>()),
  getTextBrain: async () => textBrain.current,
}))

// 这里只测「问模型什么、怎么停」。收到的字怎么进正文在 textRunLanding.test.ts。
function addTextNode(patch: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  const store = useGenerationCanvasStore.getState()
  const created = store.addNode({ kind: 'text', title: '', prompt: '要求', position: { x: 0, y: 0 } })
  store.updateNode(created.id, { meta: { modelVendor: 'v', modelKey: 'm', ...(patch.meta || {}) } })
  if (patch.contentJson) store.writeNodeBody(created.id, patch.contentJson)
  return useGenerationCanvasStore.getState().nodes.find((n) => n.id === created.id)!
}

let session: ProjectSessionTestHarness
let projectTarget: Awaited<ReturnType<ProjectSessionTestHarness['open']>>
beforeEach(async () => {
  useGenerationCanvasStore.setState({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  session = createProjectSessionTestHarness()
  projectTarget = await session.open(PROJECT_ID)
})
afterEach(() => session.dispose())

describe('getTextGenMode', () => {
  it('选过的照选的来；没选过，写了要求 = 改整篇，没写 = 续写', () => {
    expect(getTextGenMode({ meta: undefined })).toBe('append')
    expect(getTextGenMode({ prompt: ' ', meta: undefined })).toBe('append')
    expect(getTextGenMode({ prompt: '改短', meta: undefined })).toBe('replace')
    expect(getTextGenMode({ prompt: '改短', meta: { textGenMode: 'append' } })).toBe('append')
    expect(getTextGenMode({ meta: { textGenMode: 'replace' } })).toBe('replace')
    expect(getTextGenMode({ meta: { textGenMode: 'rewrite' } })).toBe('rewrite')
    expect(getTextGenMode({ meta: { textGenMode: 'garbage' } })).toBe('append')
  })
})

describe('generateText — 加工框预设与「跟随 Agent 的模型」', () => {
  const doc = (text: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  type Captured = { vendor: string; request: { kind: string; prompt: string; extras?: Record<string, unknown> } }
  const capturing = (reply: string) => {
    const calls: Captured[] = []
    const runTask = async (vendor: string, request: Captured['request']): Promise<TaskResultDto> => {
      calls.push({ vendor, request })
      return { id: 'task-p', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: reply } }] } }
    }
    return { calls, runTask }
  }
  function addPlainTextNode(meta: Record<string, unknown> | undefined, body: string): GenerationCanvasNode {
    const store = useGenerationCanvasStore.getState()
    const created = store.addNode({ kind: 'text', title: '', prompt: '', position: { x: 0, y: 0 } })
    if (meta) store.updateNode(created.id, { meta })
    store.writeNodeBody(created.id, doc(body))
    return useGenerationCanvasStore.getState().nodes.find((n) => n.id === created.id)!
  }

  beforeEach(() => { textBrain.current = null })

  it('扩写预设：给模型的话带着预设要求和现有正文', async () => {
    const node = addTextNode({ meta: { textGenPreset: 'expand' }, contentJson: doc('雨夜便利店') })
    const { calls, runTask } = capturing('一条写得很细的提示词')
    await generateText(node, { projectTarget, runTask })
    expect(calls[0]!.request.kind).toBe('chat')
    expect(calls[0]!.request.prompt).toContain('扩写成一条可以直接交给图片 / 视频生成模型的提示词')
    expect(calls[0]!.request.prompt).toContain('雨夜便利店')
  })

  it('改写选中的那段：给模型的只有那段和要求，不带整篇', async () => {
    const text = '要改的那段'
    const node = addTextNode({ meta: { textGenMode: 'rewrite', textGenSelection: { from: 1, to: 1 + text.length, text } }, contentJson: { type: 'doc', content: [...doc(text).content, ...doc('别的段落').content] } })
    const { calls, runTask } = capturing('改好了')
    await generateText(node, { projectTarget, runTask })
    expect(calls[0]!.request.prompt).toContain(text)
    expect(calls[0]!.request.prompt).not.toContain('别的段落')
  })

  it('看图写描述：连了图 → 同一条文本流改走 image_to_prompt，图作为参考一并发给模型', async () => {
    const node = addTextNode({ meta: { textGenPreset: 'describe' }, contentJson: doc('') })
    const image = { id: 'img', kind: 'image', title: '林薇', position: { x: 0, y: 0 }, prompt: '', result: { id: 'r1', type: 'image', url: 'https://x/a.png' } } as GenerationCanvasNode
    const edge = { id: 'e1', source: 'img', target: node.id, mode: 'reference', order: 0 } as never
    const { calls, runTask } = capturing('一位穿深色外套的女子')
    await generateText(node, { projectTarget, runTask, referenceContext: { nodes: [image, node], edges: [edge] } })
    expect(calls[0]!.request.kind).toBe('image_to_prompt')
    expect(calls[0]!.request.extras?.referenceImages).toEqual(['https://x/a.png'])
  })

  it('看图写描述：没连图就当场说清缺什么，不发请求', async () => {
    const node = addTextNode({ meta: { textGenPreset: 'describe' } })
    const { calls, runTask } = capturing('不会被用到')
    await expect(generateText(node, { projectTarget, runTask, referenceContext: { nodes: [node], edges: [] } })).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it('连进来的文字当背景一起发给模型（与下游小签、拼提示词同一个投影）', async () => {
    const node = addTextNode({ meta: { textGenPreset: 'translate' }, contentJson: doc('今晚下雨') })
    const source = { id: 'src', kind: 'text', title: '风格说明', position: { x: 0, y: 0 }, prompt: '', contentJson: doc('冷色夜景，胶片颗粒') } as GenerationCanvasNode
    const edge = { id: 'e2', source: 'src', target: node.id, mode: 'reference', order: 0 } as never
    const { calls, runTask } = capturing('Rain tonight')
    await generateText(node, { projectTarget, runTask, referenceContext: { nodes: [source, node], edges: [edge] } })
    expect(calls[0]!.request.prompt).toContain('冷色夜景，胶片颗粒')
    expect(calls[0]!.request.prompt).toContain('今晚下雨')
  })

  it('节点没选文本模型 = 跟随 Agent 的模型：这一次用 Agent 的文本大脑，不写回节点', async () => {
    textBrain.current = { vendor: 'agent-vendor', modelKey: 'agent-model' }
    const node = addPlainTextNode(undefined, '一句话')
    const { calls, runTask } = capturing('ok')
    await generateText(node, { projectTarget, runTask })
    expect(calls[0]!.vendor).toBe('agent-vendor')
    expect(calls[0]!.request.extras?.modelKey).toBe('agent-model')
    const after = useGenerationCanvasStore.getState().nodes.find((n) => n.id === node.id)!
    expect(after.meta?.modelKey).toBeUndefined()
  })

  it('节点自己选了模型：用它，不去问 Agent', async () => {
    textBrain.current = { vendor: 'agent-vendor', modelKey: 'agent-model' }
    const node = addTextNode({ meta: { modelVendor: 'mine', modelKey: 'my-model' } })
    const { calls, runTask } = capturing('ok')
    await generateText(node, { projectTarget, runTask })
    expect(calls[0]!.vendor).toBe('mine')
  })

  it('没有任何可用的文本模型：报「没有可用的文本模型」（错误卡会给去设置的入口），不静默失败也不发请求', async () => {
    const node = addPlainTextNode(undefined, '一句话')
    const { calls, runTask } = capturing('不会被用到')
    await expect(generateText(node, { projectTarget, runTask })).rejects.toThrow(/No usable text model/)
    expect(calls).toHaveLength(0)
  })
})

describe('generateText — 「停止」真的掐断流', () => {
  it('点停止：abort 信号送到流上，运行以「已取消」收尾，不是红色错误', async () => {
    const node = addTextNode({ contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '开头' }] }] } })
    let seenSignal: AbortSignal | undefined
    const streamRun = (_v: string, _r: unknown, _p: unknown, opts: { onDelta?: (d: string) => void; signal?: AbortSignal }): Promise<TaskResultDto> => {
      seenSignal = opts.signal
      opts.onDelta?.('写到一半')
      return new Promise((_resolve, reject) => {
        opts.signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true })
      })
    }
    // 和运行控制器一样：先立这次的运行记录、排队那一报就声明文本的停的路，进度按这次的号原样落进 store——停止钮读的就是这份。
    const runId = useGenerationCanvasStore.getState().appendNodeRun(node.id, { status: 'running' }).id
    useGenerationCanvasStore.getState().setNodeProgress(node.id, { runId, cancel: { via: 'text-stream' } })
    const running = generateText(node, {
      projectTarget, onTextDelta: () => {}, runTextStream: streamRun,
      onProgress: (progress) => useGenerationCanvasStore.getState().setNodeProgress(node.id, { ...progress, runId }),
    })
    const outcome = running.then(() => 'resolved', (error: unknown) => error)
    await vi.waitFor(() => expect(seenSignal).toBeDefined())
    const live = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)!
    // 流开着、写了一半，停的路还在（运行器没有半路收回它）。
    expect(taskCancelRoute(live)).toEqual({ via: 'text-stream' })
    requestTaskCancel(live, () => {})
    const error = await outcome
    clearTaskCancel(node.id)
    expect(seenSignal?.aborted).toBe(true)
    expect((error as Error).name).toBe('LocalTaskCancelledError')
  })
})
