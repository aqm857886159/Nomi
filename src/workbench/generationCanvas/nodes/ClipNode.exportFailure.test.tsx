// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import ClipNode from './ClipNode'
import i18n from '../../../i18n'

const exportFilm = vi.hoisted(() => vi.fn())
vi.mock('../reactFlow/canvasViewportScale', async (original) => ({ ...(await original<Record<string, unknown>>()), useCanvasLiveZoom: () => 1 }))
vi.mock('../../export/exportApi', async (original) => ({ ...(await original<Record<string, unknown>>()), exportTimelineToMp4: exportFilm }))
vi.mock('../../project/useOpenProjectId', () => ({ useOpenProjectId: () => 'project-1' }))
vi.mock('../../project/projectCanvasReadSurface', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  withProjectAction: (run: (project: unknown) => unknown) => run({ binding: { projectId: 'project-1' } }),
}))

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
let nodeId: string
/** 画布怎么给剪辑节点，这里就怎么给：store 里的节点变了，卡跟着变。 */
function Card() {
  const node = useGenerationCanvasStore((state) => state.nodes.find((candidate) => candidate.id === nodeId)!)
  return <MantineProvider><ClipNode node={node} selected /></MantineProvider>
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  const { addNode, updateNode } = useGenerationCanvasStore.getState()
  nodeId = addNode({ kind: 'clip', title: 'clip', prompt: '', position: { x: 0, y: 0 } }).id
  updateNode(nodeId, { meta: { clip: { nodeRole: 'clip', sourceNodeIds: ['a'], clips: [{ id: 'a', type: 'image', label: 'A', url: 'nomi-local://asset/project-1/a.png', durationSeconds: 2, trimStart: 0, trimEnd: 2 }] } } })
  await act(async () => root.render(<Card />))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function exportFailsWith(error: Error): Promise<string | undefined> {
  exportFilm.mockRejectedValueOnce(error)
  await clickExport()
  expect(exportFilm).toHaveBeenCalled()
  return said()
}
const unreadable = '视频没有导出：0:00 处的「a.png」读不出来。'
const refused = (thrown: string) => new Error(`Error invoking remote method 'nomi:exports:start-job': ${thrown}`)
const trimTo = (trimEnd: number) => act(async () => {
  const { nodes, updateNode } = useGenerationCanvasStore.getState()
  const { meta } = nodes.find((candidate) => candidate.id === nodeId)!
  const clip = meta!.clip as { clips: Array<Record<string, unknown>> }
  updateNode(nodeId, { meta: { ...meta, clip: { ...clip, clips: clip.clips.map((one) => ({ ...one, trimEnd })) } } })
})
const said = () => container.querySelector('[role="status"]')?.textContent ?? undefined
async function clickExport(scope?: string): Promise<void> {
  for (const step of ['clip-node-clip', 'clip-node-export']) {
    await act(async () => container.querySelector<HTMLElement>(`[data-testid="${step}"]`)!.click())
  }
  const inMenu = (selector: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="clip-node-export-menu"] ${selector}`)]
  if (scope) await act(async () => inMenu('*').filter((one) => one.textContent === scope).at(-1)!.click())
  await act(async () => inMenu('button').at(-1)!.click())
}

it('shows the sentence the main process wrote, without the IPC prefix', async () => {
  expect(await exportFailsWith(refused(`ExportClipError: ${unreadable}`))).toBe(unreadable)
})

it('names no clip when the clips changed while it was exporting; a full disk is still a full disk', async () => {
  const failsAfterATrim = async (thrown: string, trimEnd: number) => {
    let fail!: (error: Error) => void
    exportFilm.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject }))
    await clickExport()
    await trimTo(trimEnd)
    await act(async () => fail(refused(thrown)))
    return said()
  }
  expect(await failsAfterATrim(`ExportClipError: ${unreadable}`, 1.5)).toBe(i18n.t('runtime.export.timelineChanged'))
  expect(await failsAfterATrim('ExportFailedError: 磁盘空间不够', 1)).toBe('磁盘空间不够')
})

it('keeps the sentence while the clips stay the same, and drops it once they change or export is clicked again', async () => {
  const { updateNode } = useGenerationCanvasStore.getState()
  expect(await exportFailsWith(new Error('读不出来'))).toBe('读不出来')
  await act(async () => updateNode(nodeId, { title: '改个标题' }))
  expect(said()).toBe('读不出来')
  await trimTo(1)
  expect(said()).toBeUndefined()

  expect(await exportFailsWith(new Error('又读不出来'))).toBe('又读不出来')
  exportFilm.mockReturnValueOnce(new Promise(() => {}))
  await clickExport()
  expect(said()).toBeUndefined()
})

it('exports one clip at a time, and still places each one by where the creator sees it in the node', async () => {
  const { nodes, updateNode } = useGenerationCanvasStore.getState()
  const { meta } = nodes.find((candidate) => candidate.id === nodeId)!
  const { clips: [first], ...clip } = meta!.clip as { clips: Array<Record<string, unknown>> }
  await act(async () => updateNode(nodeId, { meta: { ...meta, clip: { ...clip, clips: [first, { ...first, id: 'b' }] } } }))
  exportFilm.mockClear()
  exportFilm.mockResolvedValueOnce({ relativePath: 'exports/a.mp4' }).mockRejectedValueOnce(refused(`ExportClipError: ${unreadable}`))
  await clickExport(i18n.t('generationCommon.clipNode.exportSegments', { count: 2 }))
  const startOf = (one: { tracks: Array<{ clips: Array<{ id: string; startFrame: number }> }> }) => one.tracks[0].clips.find(({ id }) => id === 'clip-b')!.startFrame
  const { timeline, shownIn } = exportFilm.mock.calls[1][0]
  expect([startOf(timeline), startOf(shownIn)]).toEqual([0, 60])
  expect(said()).toBe(unreadable)
})

it.each([undefined, '9:16'] as const)('exports the local clip aspect %s with the original default', async aspectRatio => {
  const { nodes, updateNode } = useGenerationCanvasStore.getState()
  const { meta } = nodes.find(node => node.id === nodeId)!
  const clip = { ...(meta!.clip as Record<string, unknown>), aspectRatio }
  await act(async () => updateNode(nodeId, { meta: { ...meta, clip } }))
  exportFilm.mockClear()
  await exportFailsWith(new Error('stop at export boundary'))
  expect(exportFilm).toHaveBeenCalledTimes(1)
  expect(exportFilm.mock.calls[0][0].aspectRatio).toBe(aspectRatio ?? '16:9')
})

it('says nothing when the export was cancelled in the task center', async () => {
  const cancelled = new Error('Export cancelled')
  cancelled.name = 'ExportCancelledError'
  expect(await exportFailsWith(cancelled)).toBeUndefined()
})
