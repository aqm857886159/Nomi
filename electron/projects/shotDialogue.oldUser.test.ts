// 0.21.0 真落的项目：台词单独存在 meta.dialogue。打开时并进视频镜的提示词末尾，原话挪到字幕那一格。
// sent-by-v0.25.1.json 是 0.25.1 拿同一个项目真会发出去的提示词（怎么来的见 tests/fixtures/old-user-data/README.md）。
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { seedOldUserData } from '../../tests/world'
const dirs = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: (name: string) => path.join(dirs.root, name), getAppPath: () => process.cwd(), getName: () => 'Nomi', getVersion: () => '0.21.0', on: () => undefined } }))
import { createProject, listProjects, readProject, readProjectAsync, saveProject, updateProject } from './repository'
import type { ProjectSaveCommand } from '../shared/contracts/projectSave'
import { readProjectForOpening } from './projectOpenRead'
import { appendEvents, readRecoveryTail, resetEventLogStateForTests } from '../events/eventLogRepository'
import { semanticCanvasNodeSnapshotFromGraph } from '../shared/canvas/canvasNodeScopeSnapshot'
import { openWorkspaceFolder } from '../workspace/workspaceIpc'
import type { GenerationCanvasNode, GenerationCanvasSnapshot } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { catalogTaskOf } from '../../src/workbench/generationCanvas/runner/canvasNodeTask'
import { captureCanvasWorkflowTemplate } from '../../src/workbench/generationCanvas/plugins/canvasWorkflowTemplates'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createWorkbenchProjectPersistenceService } from '../../src/workbench/project/projectPersistenceService'
import { listLocalProjects, renameLocalProject } from '../../src/workbench/project/projectRepository'
import { persistActiveWorkbenchProjectNow } from '../../src/workbench/project/workbenchProjectSession'

type Saved = { id: string; revision: number; payload: { generationCanvas: GenerationCanvasSnapshot } }
type Release = () => Promise<void>
let folder = ''
const undo: Array<() => void> = []
const releases: Release[] = []
const onDisk = () => fs.readFileSync(path.join(folder, '.nomi/project.json'), 'utf8')
const saved = () => JSON.parse(onDisk()) as Saved
const canvas = () => useGenerationCanvasStore.getState()
const keyOf = (node: Pick<GenerationCanvasNode, 'kind' | 'meta'>) => `${String(node.meta?.shotId)}/${node.kind}`
const byShot = <T extends Pick<GenerationCanvasNode, 'kind' | 'meta'>>(nodes: readonly T[]) => Object.fromEntries(nodes.map((node) => [keyOf(node), node]))
const save = vi.fn(async (id: string, command: ProjectSaveCommand) => ({ ok: true, value: await saveProject(id, structuredClone(command)) }))

async function open() {
  for (const release of releases.splice(0)) await release()
  await openWorkspaceFolder({ rootPath: folder, initialize: false }, { createProject, selectedRootPaths: new Set([folder]), confirmInitialize: () => true, homedir: dirs.root })
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: () => {}, isActiveProject: () => true })
  const project = await service.hydrateProject(saved().id, { signal: new AbortController().signal, assertCurrent: () => {}, readProject: async (id) => ({ record: await readProjectForOpening(id) }) })
  releases.push(service.bindProjectPersistence({ project: project!, isHydrating: () => false, canPersist: () => true, onSaved: () => {}, onSaveError: (error) => { throw error } }))
}

async function editAndSave(title: string) {
  const silent = byShot(canvas().nodes)['silent/video']!
  canvas().updateNode(silent.id, { title })
  await persistActiveWorkbenchProjectNow()
}

beforeEach(() => {
  save.mockClear()
  const rootDir = makeTempDir('nomi-shot-dialogue-')
  fs.mkdirSync(path.join(rootDir, 'old-user/userData'), { recursive: true })
  const world = seedOldUserData('projects/v0.21.0-shot-dialogue', { rootDir })
  dirs.root = world.rootDir
  folder = path.join(rootDir, 'old-user/project')
  undo.push(world.activate(), world.cleanup)
  const storage = new Map<string, string>()
  vi.stubGlobal('window', {
    nomiDesktop: { projects: { read: readProject, readAsync: readProjectAsync, listAsync: listProjects, save }, events: { recoveryTail: readRecoveryTail } },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    setTimeout, clearTimeout, dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {},
  })
})

afterEach(async () => {
  for (const release of releases.splice(0)) await release()
  resetEventLogStateForTests()
  vi.unstubAllGlobals()
  for (const step of undo.splice(0)) step()
})

it('打开只并台词，别的一格不动；出过片的那一镜还是那条片子，不算他改过，也不写盘', async () => {
  const before = onDisk()
  const old = byShot(saved().payload.generationCanvas.nodes)
  await open()
  const now = byShot(canvas().nodes)
  const merged = (key: string, words: { prompt?: string; subtitle: string }) => {
    const { shotIndex, meta: { dialogue: _dialogue, ...meta } = {}, ...rest } = old[key]!
    // 首帧图不占镜号，这一条打开时本来就会收走，和台词无关。
    return { ...rest, ...(key === 'spoken/image' ? {} : { shotIndex }), ...(words.prompt ? { prompt: words.prompt } : {}), meta: { ...meta, subtitle: words.subtitle } }
  }
  expect(now).toMatchObject({
    'spoken/video': merged('spoken/video', { prompt: '近景，小周推开店门\n\n对白：小周：有人吗？', subtitle: '小周：有人吗？' }),
    'rendered/video': merged('rendered/video', { prompt: '老板从柜台后抬头\n\n对白：老板：随便看。', subtitle: '老板：随便看。' }),
    // 自己写过字幕的不动；提示词里本来就有这句的不再并；图片和首帧图的提示词不带台词，否则字会画进图里。
    'own-caption/video': merged('own-caption/video', { prompt: '小周在书架前停下\n\n对白：小周：我找一本地图册。', subtitle: '他要找一本地图册' }),
    'already-in-prompt/video': merged('already-in-prompt/video', { subtitle: '最后一本了。' }),
    'still/image': merged('still/image', { subtitle: '小周：就是它。' }),
    'spoken/image': merged('spoken/image', { subtitle: '小周：有人吗？' }),
    'silent/video': old['silent/video'],
  })
  expect(canvas().nodes.filter((node) => 'dialogue' in node.meta!)).toEqual([])
  // 「他改过」只看这一格，出过片的那镜的结果、版本和运行记录也都还是原来那几条。
  expect(canvas().nodes.filter((node) => node.meta?.overriddenFields)).toEqual([])
  const { result, history, runs, status } = now['rendered/video']!
  expect({ result, history, runs, status }).toMatchObject({ result: old['rendered/video']!.result, runs: old['rendered/video']!.runs, status: 'success' })
  expect(history).toHaveLength(1)
  expect(save).not.toHaveBeenCalled()
  expect(onDisk()).toBe(before)
})

it('存了再开、再存再开，那句话只有一遍；旧版没存完的那几笔接回来也不多一遍', async () => {
  const raw = saved().payload.generationCanvas
  await open()
  const first = canvas().nodes.map((node) => [keyOf(node), node.prompt, node.meta?.subtitle])
  for (const title of ['改一下', '再改一下']) {
    await editAndSave(title)
    const nodes = saved().payload.generationCanvas.nodes
    expect(nodes.map((node) => [keyOf(node), node.prompt, node.meta?.subtitle])).toEqual(first)
    expect(nodes.filter((node) => 'dialogue' in node.meta!)).toEqual([])
    await open()
  }
  canvas().applyEventTail([{ seq: 1, type: 'canvas.snapshot.restored', payload: { snapshot: raw } }] as unknown as Parameters<ReturnType<typeof canvas>['applyEventTail']>[0])
  expect(canvas().nodes.map((node) => [keyOf(node), node.prompt, node.meta?.subtitle])).toEqual(first)
  expect(canvas().nodes.filter((node) => 'dialogue' in node.meta!)).toEqual([])
})

it.each(['直接打开', '后台更新', '项目库改名'])('旧快照只改提示词的恢复尾巴不能丢独立台词，手动删掉后不再补回（%s）', async (entry) => {
  await open()
  const { id, revision, payload } = saved()
  const shot = byShot(payload.generationCanvas.nodes)['own-caption/video']!
  const dialogue = '小周：我找一本地图册。'
  const subtitle = '他要找一本地图册'
  expect(shot.meta).toMatchObject({ dialogue, subtitle })
  // 旧快照配上真写口产生的 v2 日志。旧版 v1 可能遮过字，不能用来重放。
  const [base] = appendEvents(id, [{ id: 'snapshot', source: 'runtime', type: 'canvas.snapshot.restored', payload: { snapshot: payload.generationCanvas } }])
  expect(base?.v).toBe(2)
  await saveProject(id, { kind: 'content', baseRevision: revision, payload: { ...payload, generationCanvasLastSeq: base!.seq } })
  const restored = () => byShot(canvas().nodes)['own-caption/video']!
  const atCursor = onDisk()
  await open()
  expect(onDisk()).toBe(atCursor)
  expect(restored().prompt).toBe(shot.prompt + '\n\n对白：' + dialogue)
  expect(restored().meta).not.toHaveProperty('dialogue')
  const prompt = '镜头从书架慢慢推近'
  appendEvents(id, [{ id: 'edit', source: 'user', type: 'canvas.node.prompt-changed', payload: { nodeId: shot.id, prompt } }])
  if (entry === '后台更新') await updateProject(id, current => ({ ...current, name: entry }))
  if (entry === '项目库改名') {
    for (const release of releases.splice(0)) await release()
    const target = (await listLocalProjects()).find(project => project.id === id)
    expect(await renameLocalProject(target!, entry)).toMatchObject({ name: entry })
    expect(saved()).toMatchObject({ name: entry })
  }
  expect(readRecoveryTail(id, base!.seq)).toEqual([{ seq: base!.seq + 1, type: 'canvas.node.prompt-changed', payload: { nodeId: shot.id, prompt } }])
  const before = onDisk()
  await open()
  expect(onDisk()).toBe(before)
  expect(restored().prompt).toBe(prompt + '\n\n对白：' + dialogue)
  expect(restored().meta?.subtitle).toBe(subtitle)
  expect(restored().meta).not.toHaveProperty('dialogue')
  canvas().updateNodePrompt(shot.id, prompt)
  await persistActiveWorkbenchProjectNow()
  expect(byShot(saved().payload.generationCanvas.nodes)['own-caption/video']!.meta).not.toHaveProperty('dialogue')
  await open()
  expect(restored().prompt).toBe(prompt)
  expect(restored().meta?.subtitle).toBe(subtitle)
  expect(restored().meta).not.toHaveProperty('dialogue')
})

it.each(['先改提示词再后台改节点元信息', '仅后台改节点元信息'] as const)('后台改节点 meta 写进恢复日志时不能吞掉未重放旧台词（%s）', async (mode) => {
  await open()
  const { id, revision, payload } = saved()
  const shot = byShot(payload.generationCanvas.nodes)['own-caption/video']!
  const dialogue = '小周：我找一本地图册。'
  const subtitle = '他要找一本地图册'
  const [base] = appendEvents(id, [{ id: 'snapshot', source: 'runtime', type: 'canvas.snapshot.restored', payload: { snapshot: payload.generationCanvas } }])
  expect(base?.v).toBe(2)
  await saveProject(id, { kind: 'content', baseRevision: revision, payload: { ...payload, generationCanvasLastSeq: base!.seq } })
  const editedPrompt = '镜头从书架慢慢推近'
  if (mode === '先改提示词再后台改节点元信息') {
    appendEvents(id, [{ id: 'edit', source: 'user', type: 'canvas.node.prompt-changed', payload: { nodeId: shot.id, prompt: editedPrompt } }])
  }
  await updateProject(id, (current) => {
    const record = current.payload as { generationCanvas: GenerationCanvasSnapshot }
    return {
      ...current,
      payload: {
        ...record,
        generationCanvas: {
          ...record.generationCanvas,
          nodes: record.generationCanvas.nodes.map((node) =>
            node.id === shot.id ? { ...node, meta: { ...(node.meta ?? {}), resolution: '1080p' } } : node,
          ),
        },
      },
    }
  })
  await open()
  const restored = byShot(canvas().nodes)['own-caption/video']!
  const expectedBasePrompt = mode === '先改提示词再后台改节点元信息' ? editedPrompt : shot.prompt
  expect(restored.prompt).toBe(expectedBasePrompt + '\n\n对白：' + dialogue)
  expect(restored.meta?.resolution).toBe('1080p')
  expect(restored.meta?.subtitle).toBe(subtitle)
  expect(restored.meta).not.toHaveProperty('dialogue')
})

it('静音镜头里的单字对白和自写字幕，存盘重开后镜头与模板各保留一份', async () => {
  await open()
  const { id, payload } = saved()
  const { nodes, edges } = payload.generationCanvas
  const shot = byShot(nodes)['own-caption/video']!
  shot.prompt = '他走进灯光下'
  shot.meta = { ...shot.meta, generate_audio: false, dialogue: '走' }
  const template = captureCanvasWorkflowTemplate(nodes, edges, [shot.id], '静音镜头', 'quiet')!
  payload.generationCanvas.workflowTemplates = [template]
  await updateProject(id, record => ({ ...record, payload }))
  const before = onDisk()
  await open()
  expect(onDisk()).toBe(before)
  await editAndSave('改标题后关闭')
  await open()
  const prompt = '他走进灯光下\n\n对白：走'
  for (const snapshot of [saved().payload.generationCanvas, canvas()]) {
    const original = byShot(snapshot.nodes)['own-caption/video']!
    const copy = snapshot.workflowTemplates![0]!.nodes[0]!.node
    for (const node of [original, copy]) {
      expect.soft(node).toMatchObject({ prompt, meta: { generate_audio: false, subtitle: '他要找一本地图册' } })
      expect(node.meta).not.toHaveProperty('dialogue')
    }
  }
  const target = byShot(canvas().nodes)['own-caption/video']!
  const projectTarget = { projectId: id, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
  const task = catalogTaskOf(target, { projectTarget, nodes: canvas().nodes, edges: canvas().edges })
  expect(buildCatalogTaskRequest(task.node, task.options).request).toMatchObject({ prompt, extras: { generate_audio: false } })
})

it('会出声的方式：发出去的和 0.25.1 逐字一样，只有本来会说两遍的那句现在说一遍；没存过时，盘上读到的和窗口里是同一份', async () => {
  const sentBefore = JSON.parse(fs.readFileSync(path.join(path.dirname(folder), 'sent-by-v0.25.1.json'), 'utf8')) as Record<string, string>
  await open()
  const { nodes, edges } = canvas()
  const projectTarget = { projectId: saved().id, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
  const sent = Object.fromEntries(nodes.map((node) => {
    const task = catalogTaskOf(node, { projectTarget, nodes, edges })
    return [keyOf(node), buildCatalogTaskRequest(task.node, task.options).request.prompt]
  }))
  expect(sent).toEqual({ ...sentBefore, 'already-in-prompt/video': '特写，老板说：「最后一本了。」' })

  // 花钱前主进程拿盘上那份和窗口交来的那份比；后台改盘的人拿到的现值也是这一份。
  const read = (await readProjectAsync(saved().id))!.payload as Saved['payload']
  let current: Saved['payload'] | undefined
  await updateProject(saved().id, (record) => { current = record.payload as Saved['payload']; return null })
  for (const { id } of nodes) {
    const inWindow = semanticCanvasNodeSnapshotFromGraph(canvas(), id)
    expect(semanticCanvasNodeSnapshotFromGraph(read.generationCanvas, id)).toEqual(inWindow)
    expect(semanticCanvasNodeSnapshotFromGraph(current!.generationCanvas, id)).toEqual(inWindow)
  }
})
