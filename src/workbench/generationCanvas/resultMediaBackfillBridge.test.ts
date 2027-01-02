// 项目打开后的结果补全。
// 锁的行为：① 只救 http(s) 的图/视频结果，写回本地 url 时原链保进 providerUrl，预览两栏只来自落盘回执；
// ② 补预览：没有已知预览事实的本地图 / 视频（含 thumbnailUrl = url 的旧形状）都补，图片也补（2026-10-16）；
//    已有事实的（ready / source / missing）不再补——missing 不重试；
// ③ 队列：并发 ≤ 2、视口内先补、小图在内存里解码完才写回、写回前核对 url 没被换。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from './model/generationCanvasTypes'

type Listener = (state: { nodes: GenerationCanvasNode[] }, previous: { nodes: GenerationCanvasNode[] }) => void
const canvas = vi.hoisted(() => ({
  state: { nodes: [] as GenerationCanvasNode[], updateNode: (_id: string, _patch: Partial<GenerationCanvasNode>, _options?: unknown) => {} },
  listeners: [] as Listener[],
  openProject: null as null | ((project: unknown) => void),
  view: { x: 0, y: 0, width: 1000, height: 800 } as { x: number; y: number; width: number; height: number } | null,
  measured: 0,
}))

vi.mock('./store/generationCanvasStore', () => ({
  useGenerationCanvasStore: {
    // 后台写回走 applyRunOutcome；这里的假 store 只有一个落补丁的口，两边接到一起。
    getState: () => ({ ...canvas.state, applyRunOutcome: (id: string, { patch, screenOnly }: { patch: Partial<GenerationCanvasNode>; screenOnly?: boolean }) => canvas.state.updateNode(id, patch, { screenOnly }) }),
    subscribe: (listener: Listener) => { canvas.listeners.push(listener); return () => { canvas.listeners = canvas.listeners.filter((l) => l !== listener) } },
  },
}))
vi.mock('../project/projectCanvasReadSurface', () => ({
  subscribeProjectOpened: (listener: (project: unknown) => void) => { canvas.openProject = listener; return () => { canvas.openProject = null } },
  // 真按项目上下文走：签发的 context 带 signal，项目关了 / 换了 = signal 中止 = 不再是当前项目。
  isProjectExecutionContextCurrent: (project: { signal?: AbortSignal } | undefined) => !project?.signal?.aborted,
}))
// 回填桥挂在 nodes 订阅上：只许读上一次在屏的值（lastCanvasView），现量（readCanvasView）记一次数，下面断言为 0。
vi.mock('./store/canvasVisibleArea', () => ({
  readCanvasView: () => { canvas.measured += 1; return null },
  lastCanvasView: () => null,
  visibleCanvasRect: () => canvas.view,
}))

const { relocalizedResult, resetRemoteMediaSavesForTests, saveRemoteMedia } = await import('./runner/resultAssetLocalization')
const { useSavedLinks } = await import('../timeline/timelinePlaybackUrl')
const {
  backfilledPreviewPatch,
  collectPreviewCandidates,
  initResultMediaBackfillBridge,
  shouldBackfillPreview,
  shouldRelocalizeResult,
} = await import('./resultMediaBackfillBridge')

function result(partial: Partial<GenerationNodeResult>): GenerationNodeResult {
  return { id: 'r1', type: 'video', createdAt: 0, ...partial } as GenerationNodeResult
}

function imageNode(id: string, x: number, partial: Partial<GenerationNodeResult> = {}): GenerationCanvasNode {
  const url = `nomi-local://asset/p1/assets/${id}.png`
  return {
    id, kind: 'image', title: id, categoryId: 'canvas', position: { x, y: 0 }, size: { width: 300, height: 300 },
    result: result({ id: `${id}-r`, type: 'image', url, ...partial }),
  } as unknown as GenerationCanvasNode
}

describe('shouldRelocalizeResult', () => {
  it('http(s) 的媒体结果要救：图、视频、声音、3D', () => {
    expect(shouldRelocalizeResult(result({ type: 'video', url: 'https://cdn.vendor.com/a.mp4' }))).toBe(true)
    expect(shouldRelocalizeResult(result({ type: 'image', url: 'http://cdn.vendor.com/a.png' }))).toBe(true)
    expect(shouldRelocalizeResult(result({ type: 'audio', url: 'https://cdn.vendor.com/a.mp3' }))).toBe(true)
    expect(shouldRelocalizeResult(result({ type: 'model3d', url: 'https://x.com/a.glb' }))).toBe(true)
  })

  it('已本地化(nomi-local)/文本/空结果不动', () => {
    expect(shouldRelocalizeResult(result({ url: 'nomi-local://p1/assets/a.mp4' }))).toBe(false)
    expect(shouldRelocalizeResult(result({ type: 'text', url: 'https://x.com/a' }))).toBe(false)
    expect(shouldRelocalizeResult(result({ url: '' }))).toBe(false)
    expect(shouldRelocalizeResult(undefined)).toBe(false)
  })
})

describe('relocalizedResult', () => {
  const asset = (url: string, id = '', data: Record<string, unknown> = {}) => ({ id, data: { url, ...data } }) as never
  it('reported case：图片没派生预览时不再把本地源填进 thumbnailUrl，旧的远端「预览」（= 源）一并去掉', () => {
    const source = result({ type: 'image', url: 'https://cdn.vendor.com/a.png', thumbnailUrl: 'https://cdn.vendor.com/a.png' })
    const patch = relocalizedResult(source, asset('nomi-local://p1/assets/a.png', 'asset-1', { previewState: 'source' }))
    expect(patch?.url).toBe('nomi-local://p1/assets/a.png')
    expect(patch?.providerUrl).toBe('https://cdn.vendor.com/a.png')
    expect(patch).not.toHaveProperty('thumbnailUrl')
    expect(patch?.previewState).toBe('source')
    expect(patch?.assetId).toBe('asset-1')
  })

  it('落盘回执派生了预览 → 图片/视频都挂预览；视频没派生出 poster → 不留会过期的远端封面链', () => {
    const image = result({ type: 'image', url: 'https://cdn.vendor.com/a.png' })
    const patch = relocalizedResult(image, asset('nomi-local://p1/assets/a.png', 'asset-1', { thumbnailUrl: 'nomi-local://p1/assets/a.preview.jpg', previewState: 'ready' }))
    expect(patch).toMatchObject({ thumbnailUrl: 'nomi-local://p1/assets/a.preview.jpg', previewState: 'ready' })
    const video = result({ type: 'video', url: 'https://cdn.vendor.com/a.mp4', thumbnailUrl: 'https://cdn.vendor.com/poster.jpg' })
    expect(relocalizedResult(video, asset('nomi-local://p1/assets/a.mp4', '', { thumbnailUrl: 'nomi-local://p1/assets/a.preview.jpg', previewState: 'ready' }))?.thumbnailUrl).toBe('nomi-local://p1/assets/a.preview.jpg')
    const noPoster = relocalizedResult(video, asset('nomi-local://p1/assets/a.mp4', '', { previewState: 'missing' }))
    expect(noPoster).not.toHaveProperty('thumbnailUrl')
    expect(noPoster?.previewState).toBe('missing')
  })

  it('声音没有派生预览：换成本机地址时原有的封面留着', () => {
    const song = result({ type: 'audio', url: 'https://cdn.vendor.com/a.mp3', thumbnailUrl: 'https://cdn.vendor.com/cover.jpg' })
    expect(relocalizedResult(song, asset('nomi-local://p1/assets/a.mp3', 'asset-1', {})))
      .toMatchObject({ url: 'nomi-local://p1/assets/a.mp3', providerUrl: 'https://cdn.vendor.com/a.mp3', thumbnailUrl: 'https://cdn.vendor.com/cover.jpg' })
  })

  it('多长跟着存好的那份走：声音、视频都换成主进程量的数，图片没有这一格', () => {
    const receipt = asset('nomi-local://p1/assets/a', 'asset-1', { durationSeconds: 15, previewState: 'missing' })
    expect(relocalizedResult(result({ type: 'audio', url: 'https://cdn.vendor.com/a.mp3' }), receipt)?.durationSeconds).toBe(15)
    expect(relocalizedResult(result({ type: 'video', url: 'https://cdn.vendor.com/a.mp4', durationSeconds: 5 }), receipt)?.durationSeconds).toBe(15)
    expect(relocalizedResult(result({ type: 'image', url: 'https://cdn.vendor.com/a.png' }), receipt)).not.toHaveProperty('durationSeconds')
  })

  it('已有 providerUrl 不覆盖；本地 url 为空/与原值相同 → null（不产生无谓写）', () => {
    const source = result({ url: 'https://cdn.vendor.com/a.mp4', providerUrl: 'https://origin.vendor.com/a.mp4' })
    expect(relocalizedResult(source, asset('nomi-local://p1/assets/a.mp4'))?.providerUrl).toBe('https://origin.vendor.com/a.mp4')
    expect(relocalizedResult(source, asset(''))).toBeNull()
    expect(relocalizedResult(source, asset('https://cdn.vendor.com/a.mp4'))).toBeNull()
  })
})

describe('shouldBackfillPreview / backfilledPreviewPatch', () => {
  it('没有已知预览事实的本地图 / 视频都补（含 thumbnailUrl = url 的旧形状）；有事实的不补，missing 不重试', () => {
    expect(shouldBackfillPreview(result({ url: 'nomi-local://asset/p1/assets/a.mp4' }))).toBe(true)
    expect(shouldBackfillPreview(result({ type: 'image', url: 'nomi-local://asset/p1/assets/a.png' }))).toBe(true)
    expect(shouldBackfillPreview(result({ type: 'image', url: 'nomi-local://asset/p1/assets/a.png', thumbnailUrl: 'nomi-local://asset/p1/assets/a.png' }))).toBe(true)
    expect(shouldBackfillPreview(result({ url: 'nomi-local://asset/p1/assets/a.mp4', thumbnailUrl: 'nomi-local://asset/p1/assets/a.preview.jpg' }))).toBe(false)
    for (const previewState of ['ready', 'source', 'missing'] as const) {
      expect(shouldBackfillPreview(result({ type: 'image', url: 'nomi-local://asset/p1/assets/a.png', previewState }))).toBe(false)
    }
    expect(shouldBackfillPreview(result({ url: 'https://cdn.vendor.com/a.mp4' }))).toBe(false)
    expect(shouldBackfillPreview(result({ type: 'text', url: 'nomi-local://asset/p1/a.txt' }))).toBe(false)
    expect(shouldBackfillPreview(undefined)).toBe(false)
  })

  it('本机声音没存过多长（老项目）→ 补；有了不再补；补回来只多一格时长，封面不动', () => {
    const song = result({ type: 'audio', url: 'nomi-local://asset/p1/assets/a.mp3', thumbnailUrl: 'https://cdn.vendor.com/cover.jpg' })
    expect(shouldBackfillPreview(song)).toBe(true)
    expect(shouldBackfillPreview({ ...song, durationSeconds: 15 })).toBe(false)
    expect(backfilledPreviewPatch(song, { durationSeconds: 15 })).toEqual({ ...song, durationSeconds: 15 })
    expect(backfilledPreviewPatch(song, {})).toBeNull()
  })

  it('回执 → 写回：ready 挂小图；source / missing 只写事实并去掉等于源的旧 thumbnailUrl；不是本项目文件（null）→ 不写', () => {
    const legacy = result({ type: 'image', url: 'nomi-local://asset/p1/assets/a.png', thumbnailUrl: 'nomi-local://asset/p1/assets/a.png' })
    expect(backfilledPreviewPatch(legacy, { thumbnailUrl: 'nomi-local://asset/p1/assets/a.preview.jpg', previewState: 'ready' }))
      .toMatchObject({ thumbnailUrl: 'nomi-local://asset/p1/assets/a.preview.jpg', previewState: 'ready' })
    const bounded = backfilledPreviewPatch(legacy, { previewState: 'source' })
    expect(bounded).not.toHaveProperty('thumbnailUrl')
    expect(bounded?.previewState).toBe('source')
    expect(backfilledPreviewPatch(legacy, { previewState: 'missing' })?.previewState).toBe('missing')
    expect(backfilledPreviewPatch(legacy, null)).toBeNull()
    expect(backfilledPreviewPatch(legacy, {})).toBeNull()
  })
})

describe('补预览队列', () => {
  beforeEach(() => {
    canvas.listeners = []
    canvas.view = { x: 0, y: 0, width: 1000, height: 800 }
    canvas.measured = 0
  })

  it('视口内先补、离视口近的先于远的；当前结果先于版本列表里的旧版本', () => {
    const near = imageNode('near', 1200)
    const inside = imageNode('inside', 100)
    const far = imageNode('far', 9000)
    const withHistory = { ...imageNode('hist', 200), history: [result({ id: 'old', type: 'image', url: 'nomi-local://asset/p1/assets/old.png' })] } as GenerationCanvasNode
    const order = collectPreviewCandidates([far, near, withHistory, inside], () => canvas.view).map((candidate) => candidate.url.replace(/^.*assets\//, ''))
    expect(order).toEqual(['hist.png', 'inside.png', 'near.png', 'far.png', 'old.png'])
  })

  it('并发不超过 2；小图在内存里解码完才写回；回填不单独存盘或进撤销；失败只记一次 missing，不重试', async () => {
    const nodes = Array.from({ length: 6 }, (_, index) => imageNode(`n${index}`, index * 100))
    nodes.push(imageNode('broken', 50))
    const updates: Array<{ id: string; patch: Partial<GenerationCanvasNode>; options: unknown }> = []
    canvas.state = {
      nodes,
      updateNode: (id, patch, options) => {
        updates.push({ id, patch, options })
        canvas.state = { ...canvas.state, nodes: canvas.state.nodes.map((node) => node.id === id ? { ...node, ...patch } : node) }
      },
    }
    let inFlight = 0
    let peak = 0
    const events: string[] = []
    const ensurePreview = vi.fn(async ({ url }: { url: string }) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      if (url.includes('broken')) return { previewState: 'missing' }
      return { thumbnailUrl: url.replace('.png', '.preview.jpg'), previewState: 'ready' }
    })
    const decodePreview = vi.fn(async (url: string) => { events.push(`decode:${url.replace(/^.*assets\//, '')}`); return true })
    const dispose = initResultMediaBackfillBridge({ ensurePreview, decodePreview, yieldToForeground: async () => {} })
    canvas.openProject?.({ binding: { projectId: 'p1' } })
    await vi.waitFor(() => expect(updates).toHaveLength(7))
    expect(peak).toBeLessThanOrEqual(2)
    expect(ensurePreview).toHaveBeenCalledTimes(7)
    // 每张 ready 的写回之前，它的小图都已经解码过。
    for (const update of updates.filter((u) => u.id !== 'broken')) {
      expect(events).toContain(`decode:${update.id}.preview.jpg`)
      expect(update.patch.result).toMatchObject({ thumbnailUrl: expect.stringMatching(/\.preview\.jpg$/), previewState: 'ready' })
      expect(update.options).toEqual({ screenOnly: true })
    }
    expect(updates.find((u) => u.id === 'broken')?.patch.result).toMatchObject({ previewState: 'missing' })
    expect(decodePreview).not.toHaveBeenCalledWith(expect.stringContaining('broken'))
    // 写回触发的再次扫描不再补任何一张（有事实了；missing 也不重试）。
    for (const listener of canvas.listeners) listener(canvas.state, { nodes })
    await new Promise((resolve) => setTimeout(resolve, 20))
    // eslint-disable-next-line test-waits/wall-clock -- 要证的是没有再补
    expect(ensurePreview).toHaveBeenCalledTimes(7)
    // 打开一次 + 写回后的再扫描：这条路每次 nodes 变化都跑，一次都不现量 DOM。
    expect(canvas.measured).toBe(0)
    dispose()
  })

  it('老项目的本机声音没有时长：打开后补上，不用点播放；有了就不再问', async () => {
    const song = { ...imageNode('song', 0), kind: 'audio', result: result({ type: 'audio', url: 'nomi-local://asset/p1/assets/song.m4a' }) } as GenerationCanvasNode
    const updateNode = vi.fn((id: string, patch: Partial<GenerationCanvasNode>) => {
      canvas.state = { ...canvas.state, nodes: canvas.state.nodes.map((node) => node.id === id ? { ...node, ...patch } : node) }
    })
    canvas.state = { nodes: [song], updateNode }
    const ensurePreview = vi.fn(async () => ({ durationSeconds: 15 }))
    const dispose = initResultMediaBackfillBridge({ ensurePreview, decodePreview: async () => true, yieldToForeground: async () => {} })
    canvas.openProject?.({ binding: { projectId: 'p1' } })
    await vi.waitFor(() => expect(canvas.state.nodes[0]?.result?.durationSeconds).toBe(15))
    expect(updateNode).toHaveBeenCalledWith('song', expect.anything(), { screenOnly: true })
    for (const listener of canvas.listeners) listener(canvas.state, { nodes: [song] })
    await new Promise((resolve) => setTimeout(resolve, 20))
    // eslint-disable-next-line test-waits/wall-clock -- 要证的是没有再问
    expect(ensurePreview).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('小图解不出来 → 记 missing，不把解不了的图换上去；结果在补的过程中被换掉 → 不覆盖新结果', async () => {
    const replaced = imageNode('replaced', 0)
    const corrupt = imageNode('corrupt', 100)
    canvas.state = {
      nodes: [replaced, corrupt],
      updateNode: (id, patch) => { canvas.state = { ...canvas.state, nodes: canvas.state.nodes.map((node) => node.id === id ? { ...node, ...patch } : node) } },
    }
    const update = vi.spyOn(canvas.state, 'updateNode')
    const ensurePreview = vi.fn(async ({ url }: { url: string }) => {
      if (url.includes('replaced')) {
        // 补的过程中用户重新生成了：结果 url 换掉了。
        canvas.state = { ...canvas.state, nodes: canvas.state.nodes.map((node) => node.id === 'replaced' ? { ...node, result: result({ id: 'new', type: 'image', url: 'nomi-local://asset/p1/assets/new.png', previewState: 'ready', thumbnailUrl: 'nomi-local://asset/p1/assets/new.preview.jpg' }) } : node) }
      }
      return { thumbnailUrl: url.replace('.png', '.preview.jpg'), previewState: 'ready' }
    })
    const dispose = initResultMediaBackfillBridge({ ensurePreview, decodePreview: async (url) => !url.includes('corrupt'), yieldToForeground: async () => {} })
    canvas.openProject?.({ binding: { projectId: 'p1' } })
    await vi.waitFor(() => expect(ensurePreview).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 10))
    const latest = canvas.state.nodes
    expect(latest.find((node) => node.id === 'replaced')?.result?.url).toBe('nomi-local://asset/p1/assets/new.png')
    expect(latest.find((node) => node.id === 'corrupt')?.result).toMatchObject({ previewState: 'missing' })
    expect(latest.find((node) => node.id === 'corrupt')?.result).not.toHaveProperty('thumbnailUrl')
    expect(update).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('低优先级：打开本身跑完之前（startDelay 未到）不起任何派生，到了才开始', async () => {
    canvas.state = { nodes: [imageNode('late', 0)], updateNode: () => {} }
    let release!: () => void
    const ensurePreview = vi.fn(async () => ({ previewState: 'source' }))
    const dispose = initResultMediaBackfillBridge({
      ensurePreview, decodePreview: async () => true, yieldToForeground: async () => {},
      startDelay: () => new Promise<void>((resolve) => { release = resolve }),
    })
    canvas.openProject?.({ binding: { projectId: 'p1' } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(ensurePreview).not.toHaveBeenCalled()
    release()
    await vi.waitFor(() => expect(ensurePreview).toHaveBeenCalledTimes(1))
    dispose()
  })
})

// 生命周期（V-1209 首轮不通过的两项）：换项目 / 项目上下文失效 / dispose 必须撤掉排队和在途的补预览；
// 排队没执行就被撤的，同一项目再打开要能补上。context 用真的 AbortSignal，不恒定 true。
describe('补预览会话的生命周期', () => {
  const projectContext = () => {
    const controller = new AbortController()
    return { context: { binding: { projectId: 'p1' }, signal: controller.signal }, close: () => controller.abort() }
  }

  beforeEach(() => {
    canvas.listeners = []
    canvas.view = { x: 0, y: 0, width: 1000, height: 800 }
    canvas.state = { nodes: [imageNode('queued', 0)], updateNode: vi.fn() }
  })

  it('排队还没执行项目就关了：不起派生；同一项目再打开时照样补（不被永久跳过）', async () => {
    const releases: Array<() => void> = []
    const ensurePreview = vi.fn(async () => ({ previewState: 'source' }))
    const dispose = initResultMediaBackfillBridge({
      ensurePreview, decodePreview: async () => true, yieldToForeground: async () => {},
      startDelay: () => new Promise<void>((resolve) => { releases.push(resolve) }),
    })
    const first = projectContext()
    canvas.openProject?.(first.context)
    first.close()
    releases.shift()!()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(ensurePreview).toHaveBeenCalledTimes(0)
    canvas.openProject?.(projectContext().context)
    releases.shift()!()
    await vi.waitFor(() => expect(ensurePreview).toHaveBeenCalledTimes(1))
    dispose()
  })

  it('dispose 清掉启动等待和队列：项目上下文仍有效，dispose 之后也不再起任何派生', async () => {
    let release!: () => void
    const ensurePreview = vi.fn(async () => ({ previewState: 'source' }))
    const dispose = initResultMediaBackfillBridge({
      ensurePreview, decodePreview: async () => true, yieldToForeground: async () => {},
      startDelay: () => new Promise<void>((resolve) => { release = resolve }),
    })
    canvas.openProject?.(projectContext().context)
    dispose()
    release()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(ensurePreview).toHaveBeenCalledTimes(0)
  })

  it('在途派生时项目关了：带请求号撤回主进程那一张，不写回、不记试过；再打开重新补', async () => {
    type Receipt = { previewState?: string } | null
    const pendingCalls: Array<{ payload: { url: string; projectBinding?: unknown; requestId?: string }; resolve: (value: Receipt) => void }> = []
    const ensurePreview = vi.fn((payload: { url: string; projectBinding?: unknown; requestId?: string }) =>
      new Promise<Receipt>((resolve) => { pendingCalls.push({ payload, resolve }) }))
    const cancelPreview = vi.fn()
    const update = vi.fn()
    canvas.state = { nodes: [imageNode('inflight', 0)], updateNode: update }
    const dispose = initResultMediaBackfillBridge({ ensurePreview, cancelPreview, decodePreview: async () => true, yieldToForeground: async () => {} })
    const first = projectContext()
    canvas.openProject?.(first.context)
    await vi.waitFor(() => expect(ensurePreview).toHaveBeenCalledTimes(1))
    const call = pendingCalls[0]!
    // 请求带着发起项目的绑定与请求号：主进程据此在项目失效时杀进程。
    expect(call.payload).toMatchObject({ projectBinding: { projectId: 'p1' }, requestId: expect.stringMatching(/^preview-/) })
    first.close()
    expect(cancelPreview).toHaveBeenCalledWith({ requestId: call.payload.requestId })
    call.resolve(null)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(update).not.toHaveBeenCalled()
    canvas.openProject?.(projectContext().context)
    await vi.waitFor(() => expect(ensurePreview).toHaveBeenCalledTimes(2))
    pendingCalls[1]!.resolve({ previewState: 'source' })
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    dispose()
  })
})

// 打开项目时「存到本机」只有这一份（2026-12-23 并掉 projectAssetHealthCheck：同一条地址下两遍、写两次）。
describe('网页结果存到本机并写回', () => {
  const url = 'https://cdn.vendor.com/a.mp4'
  const local = 'nomi-local://asset/p1/assets/generated/a.mp4'
  let importRemoteUrl: ReturnType<typeof vi.fn>
  const context = () => {
    const controller = new AbortController()
    return { context: { binding: { projectId: 'p1' }, signal: controller.signal }, close: () => controller.abort() }
  }
  const webNode = (id: string, partial: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode =>
    ({ id, kind: 'video', title: id, position: { x: 0, y: 0 }, result: result({ id: `${id}-r`, url }), ...partial }) as unknown as GenerationCanvasNode
  const nodeOf = (id: string) => canvas.state.nodes.find((node) => node.id === id)
  const seed = (nodes: GenerationCanvasNode[]) => {
    canvas.state = {
      nodes,
      updateNode: (id, patch) => {
        const previous = canvas.state
        canvas.state = { ...canvas.state, nodes: canvas.state.nodes.map((node) => node.id === id ? { ...node, ...patch } : node) }
        for (const listener of canvas.listeners) listener(canvas.state, previous)
      },
    }
  }

  beforeEach(() => {
    resetRemoteMediaSavesForTests()
    useSavedLinks.setState({ local: new Map() })
    canvas.listeners = []
    importRemoteUrl = vi.fn().mockResolvedValue({ ok: true, asset: { id: 'a1', data: { url: local, width: 1080, height: 1920, previewState: 'missing' } } })
    vi.stubGlobal('window', { nomiDesktop: { assets: { importRemoteUrl } } })
  })

  it('两个节点用同一条地址、旧版本也用到：只下一遍，都换成本机地址，带上原始尺寸', async () => {
    seed([webNode('a', { history: [result({ id: 'a-r', url })] }), webNode('b'), webNode('c', { result: undefined, history: [result({ id: 'old', url })] })])
    const dispose = initResultMediaBackfillBridge(null)
    canvas.openProject?.(context().context)
    await vi.waitFor(() => expect(nodeOf('b')?.result?.url).toBe(local))
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
    expect(importRemoteUrl).toHaveBeenCalledWith({ projectId: 'p1', url, kind: 'generated', expectedKind: 'video', ownerNodeId: 'a', linkOf: 'existing-reference' })
    expect(nodeOf('a')).toMatchObject({ result: { url: local, providerUrl: url, assetId: 'a1' }, history: [{ url: local }], meta: { videoWidth: 1080, videoHeight: 1920 } })
    expect(nodeOf('c')?.history?.[0]?.url).toBe(local)
    dispose()
  })

  it('多长只有存下来那份说了算：写回结果，也交给时间轴（来源节点没了的片段靠它）', async () => {
    importRemoteUrl.mockResolvedValue({ ok: true, asset: { id: 'a1', data: { url: local, previewState: 'ready', thumbnailUrl: `${local}.jpg`, durationSeconds: 15 } } })
    const song = webNode('song', { kind: 'audio', result: result({ id: 'song-r', type: 'audio', url }) })
    seed([song])
    const dispose = initResultMediaBackfillBridge(null)
    canvas.openProject?.(context().context)
    await vi.waitFor(() => expect(nodeOf('song')?.result).toMatchObject({ type: 'audio', url: local, durationSeconds: 15 }))
    expect(useSavedLinks.getState().local.get(url)).toMatchObject({ url: local, durationSeconds: 15 })
    dispose()
  })

  it('不是它发起的下载（导出时才存下来的）也写回', async () => {
    seed([])
    const dispose = initResultMediaBackfillBridge(null)
    canvas.openProject?.(context().context)
    seed([webNode('late')])
    await saveRemoteMedia({ projectId: 'p1', url, expectedKind: 'video', ownerNodeId: null, linkOf: 'existing-reference' })
    expect(nodeOf('late')?.result?.url).toBe(local)
    dispose()
  })

  it('下载途中节点换了新结果 / 项目关了 → 都不写；再打开同一个项目问主进程要存好的那份', async () => {
    let finish!: (value: unknown) => void
    importRemoteUrl.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    seed([webNode('kept'), webNode('replaced')])
    const dispose = initResultMediaBackfillBridge(null)
    const first = context()
    canvas.openProject?.(first.context)
    canvas.state.updateNode('replaced', { result: result({ id: 'new', url: 'nomi-local://asset/p1/assets/new.mp4', previewState: 'missing' }) })
    first.close()
    finish({ ok: true, asset: { id: 'a1', data: { url: local } } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    // eslint-disable-next-line test-waits/wall-clock -- 要证的是项目关了就不写
    expect(nodeOf('kept')?.result?.url).toBe(url)
    importRemoteUrl.mockResolvedValue({ ok: true, asset: { id: 'a1', data: { url: local } } })
    canvas.openProject?.(context().context)
    await vi.waitFor(() => expect(nodeOf('kept')?.result?.url).toBe(local))
    expect(nodeOf('replaced')?.result?.url).toBe('nomi-local://asset/p1/assets/new.mp4')
    expect(importRemoteUrl).toHaveBeenCalledTimes(2)
    expect(importRemoteUrl).toHaveBeenLastCalledWith(expect.objectContaining({ url, linkOf: 'existing-reference' }))
    dispose()
  })

  it('存不下来 → 原样留着，本次打开不反复下；下次打开再试', async () => {
    importRemoteUrl.mockResolvedValue({ ok: false, failure: { code: 'capability_execution_failed', reason: 'import-failed' } })
    seed([webNode('dead')])
    const dispose = initResultMediaBackfillBridge(null)
    canvas.openProject?.(context().context)
    await vi.waitFor(() => expect(importRemoteUrl).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 10))
    canvas.state.updateNode('dead', { result: result({ id: 'dead-r', url, durationSeconds: 3 }) })
    await new Promise((resolve) => setTimeout(resolve, 10))
    // eslint-disable-next-line test-waits/wall-clock -- 要证的是没有再下一次
    expect(nodeOf('dead')?.result?.url).toBe(url)
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
    canvas.openProject?.(context().context)
    await vi.waitFor(() => expect(importRemoteUrl).toHaveBeenCalledTimes(2))
    dispose()
  })
})
