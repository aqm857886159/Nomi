// @vitest-environment jsdom
// 在「要怎么改」里连按两下 ⌘↵：只发一次。按键、起跑、排队都走真的那条路，只有问模型那一步换成计数。
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyPushedCatalogSnapshot, resetCatalogStoreForTests } from '../../../config/modelCatalogCache'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { WorkbenchProjectRecordV1 } from '../../project/projectRecordSchema'
import type { ModelCatalogSnapshotDto } from '../../api/modelCatalogApi'
import type { GenerationNodeExecutor } from '../runner/generationNodeExecutor'
import type { GenerationNodeResults } from '../runner/catalogTaskResultParse'
import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import TextNodeComposer from './TextNodeComposer'

type ProjectStore = typeof import('../../library/localProjectStore')
type TaskApi = typeof import('../../api/taskApi')
const calls = vi.hoisted(() => ({ execute: vi.fn<GenerationNodeExecutor>(), disk: new Map<string, WorkbenchProjectRecordV1>() }))
vi.mock('../../library/localProjectStore', () => ({
  readLocalProjectAsync: vi.fn<ProjectStore['readLocalProjectAsync']>(async (id) => structuredClone(calls.disk.get(id) ?? null)),
  saveLocalProject: vi.fn<ProjectStore['saveLocalProject']>(async (id, payload, binding, options) => {
    const previous = options?.previousRecord ?? calls.disk.get(id)
    const now = Date.now()
    const record: WorkbenchProjectRecordV1 = {
      ...previous, id, name: previous?.name ?? id, createdAt: previous?.createdAt ?? now, updatedAt: now,
      immutableProjectUuid: binding?.immutableProjectUuid ?? previous?.immutableProjectUuid,
      projectGeneration: binding?.projectGeneration ?? previous?.projectGeneration,
      version: 1, payload,
    }
    calls.disk.set(id, structuredClone(record))
    return record
  }),
}))
vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn<TaskApi['canvasOpenRuns']>(async () => []),
  withdrawCanvasShots: vi.fn<TaskApi['withdrawCanvasShots']>(),
  releaseCanvasShotRun: vi.fn<TaskApi['releaseCanvasShotRun']>(async () => undefined),
}))
vi.mock('../runner/generationNodeExecutor', () => ({ generationNodeExecutor: calls.execute }))

let session: ProjectSessionTestHarness
let root: ReturnType<typeof createRoot>
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  calls.disk.clear()
  calls.execute.mockReset()
  session = createProjectSessionTestHarness()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  session.dispose()
  resetCatalogStoreForTests()
  vi.unstubAllGlobals()
})

function Composer({ id }: { id: string }) {
  const node = useGenerationCanvasStore((state) => state.nodes.find((candidate) => candidate.id === id))
  return node ? <MantineProvider env="test"><TextNodeComposer inFlow node={node} visualSize={{ width: 360, height: 220 }} readOnly={false} onFeedback={() => {}} /></MantineProvider> : null
}

it.each([
  ['写了要求', { prompt: '写长一点' }],
  ['选过续写', { meta: { textGenMode: 'append' } }],
])('%s，连按两下 ⌘↵，写的时候再按一下：只问模型一次', async (_label, more) => {
  await session.open('project-a')
  let finish!: (value: GenerationNodeResults) => void
  calls.execute.mockImplementation(() => new Promise<GenerationNodeResults>((resolve) => { finish = resolve }))
  const { id } = useGenerationCanvasStore.getState().addNode({ kind: 'text', meta: {}, ...more })
  await act(async () => root.render(<Composer id={id} />))
  await act(async () => applyPushedCatalogSnapshot({
    revision: 1,
    vendors: [{ key: 'v', name: 'V', enabled: true, authType: 'bearer', createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    models: [{ modelKey: 'm', vendorKey: 'v', labelZh: 'm', kind: 'text', enabled: true, published: true, publishedModes: ['chat'], availability: { usable: true }, createdAt: '2026-01-01', updatedAt: '2026-01-01' }],
    mappings: [],
    health: {
      ok: true, counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
      byKind: [{ kind: 'text', enabledModels: 1, executableModels: 1 }], issues: [],
    },
  } satisfies ModelCatalogSnapshotDto))
  expect(container.querySelector<HTMLButtonElement>('[data-text-composer="send"]')!.disabled).toBe(false)
  const status = () => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)!.status
  const press = () => container.querySelector('[data-text-composer="instruction"]')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }))
  await act(async () => { press(); press() })
  await act(async () => { await vi.waitFor(() => expect(calls.execute).toHaveBeenCalled()) })
  await act(async () => { press() })
  expect(calls.execute).toHaveBeenCalledTimes(1)
  await act(async () => { finish([{ id: 'r', type: 'text', text: '写好了', createdAt: 1 }]) })
  await vi.waitFor(() => expect(status()).toBe('success'))
  expect(calls.execute).toHaveBeenCalledTimes(1)
})

it('下一帧画布还没到时，要求框逐次输入不退回旧字，后续外部改动也能进来', async () => {
  await session.open('project-a')
  const canvas = useGenerationCanvasStore
  const node = canvas.getState().addNode({ kind: 'text', meta: {}, prompt: '短' })
  // React Flow keeps its last render during the input events. Read the next edit from the real DOM.
  await act(async () => root.render(<MantineProvider env="test"><TextNodeComposer node={node} inFlow
    visualSize={{ width: 360, height: 220 }} readOnly={false} onFeedback={() => {}} /></MantineProvider>))
  const box = container.querySelector<HTMLTextAreaElement>('[data-text-composer="instruction"]')!
  const current = () => canvas.getState().nodes.find(item => item.id === node.id)!.prompt
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  const observed: Array<[string, ReturnType<typeof current>]> = []
  box.focus()
  for (const data of ['一', '点']) {
    act(() => {
      set.call(box, box.value + data)
      box.dispatchEvent(new InputEvent('input', { data, inputType: 'insertText', bubbles: true }))
      observed.push([box.value, current()])
    })
  }
  expect(observed).toEqual([['短一', '短一'], ['短一点', '短一点']])
  act(() => canvas.getState().updateNode(node.id, { prompt: '外部改写' }))
  expect(box.value).toBe('外部改写')
  act(() => canvas.getState().updateNode(node.id, { prompt: '' }))
  expect(box.value).toBe('')
  expect(document.activeElement).toBe(box)
})
