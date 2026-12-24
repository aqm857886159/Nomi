// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import ClipNode from './ClipNode'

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
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  const { addNode, updateNode } = useGenerationCanvasStore.getState()
  const { id } = addNode({ kind: 'clip', title: 'clip', prompt: '', position: { x: 0, y: 0 } })
  updateNode(id, { meta: { clip: { nodeRole: 'clip', sourceNodeIds: ['a'], clips: [{ id: 'a', type: 'image', label: 'A', url: 'nomi-local://asset/project-1/a.png', durationSeconds: 2, trimStart: 0, trimEnd: 2 }] } } })
  const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === id)!
  await act(async () => root.render(<MantineProvider><ClipNode node={node} selected /></MantineProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function exportFailsWith(error: Error): Promise<string | undefined> {
  exportFilm.mockRejectedValueOnce(error)
  for (const step of ['clip-node-clip', 'clip-node-export']) {
    await act(async () => container.querySelector<HTMLElement>(`[data-testid="${step}"]`)!.click())
  }
  await act(async () => [...document.querySelectorAll<HTMLElement>('[data-testid="clip-node-export-menu"] button')].at(-1)!.click())
  expect(exportFilm).toHaveBeenCalled()
  return container.querySelector('[role="status"]')?.textContent ?? undefined
}

it('shows the sentence the main process wrote, without the IPC prefix', async () => {
  const sentence = '导出没有开始：0:00 处的「a.png」读不出来。'
  expect(await exportFailsWith(new Error(`Error invoking remote method 'nomi:exports:start-job': ExportFailedError: ${sentence}`))).toBe(sentence)
})

it('says nothing when the export was cancelled in the task center', async () => {
  const cancelled = new Error('Export cancelled')
  cancelled.name = 'ExportCancelledError'
  expect(await exportFailsWith(cancelled)).toBeUndefined()
})
