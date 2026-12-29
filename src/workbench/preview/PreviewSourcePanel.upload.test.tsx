// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { NomiColorSchemeProvider } from '../../theme/NomiColorSchemeProvider'
import { peekAllProjectAssets, resetAllProjectAssetsForTest } from '../assets/useAllProjectAssets'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import * as canvasImport from '../generationCanvas/adapters/assetImportAdapter'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../workbenchStore'
import { AssetLibraryContent } from '../assets/AssetLibraryPanel'
import { EditingBatchProvider } from '../assets/EditingDropZone'
import { EditingImportContext } from '../assets/assetEditingImport'
import { ImportBatchFeedback } from '../assets/ImportBatchFeedback'

function EditingStatus() {
  const batch = React.useContext(EditingImportContext)
  return batch?.feedback ? <ImportBatchFeedback {...batch.feedback} /> : null
}

// 剪辑页的素材在左边抽屉里（ShellRail），这里照它的摆法开。
it('uploads a mixed selection through the edit page asset drawer without changing the canvas or timeline', async () => {
  const session = createProjectSessionTestHarness()
  const binding = await session.open('preview-library')
  const previous = useWorkbenchStore.getState()
  const canvas = useGenerationCanvasStore.getState()
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const files = [
    new File(['a'], 'poster.png', { type: 'image/png' }),
    new File(['b'], 'shot.mov', { type: 'application/octet-stream' }),
    new File(['c'], 'music.mp3', { type: 'audio/mpeg' }),
  ]
  const broken = new File(['bad'], 'broken.mp4', { type: 'video/mp4' })
  const batch = [files[0], broken, ...files.slice(1)]
  const saved: File[] = []
  const updated = new Set<(event: { projectId: string }) => void>()
  const importNativeFile = vi.fn(async (file: File) => {
    if (file === broken) return { ok: false, failure: { code: 'capability_execution_failed', reason: 'import-failed' } }
    saved.push(file)
    // uploadContentStore publishes the write to the library before returning the receipt.
    for (const notify of updated) notify({ projectId: binding.projectId })
    return { ok: true, asset: { id: file.name, projectId: binding.projectId, data: { relativePath: 'assets/' + file.name, url: 'nomi-local://asset/' + file.name } } }
  })
  const addCards = vi.spyOn(canvasImport, 'importLocalMediaFilesToGenerationCanvas').mockResolvedValue({
    created: [], succeededNodeIds: [], skippedDuplicateCount: 0, rejected: [], failedCount: 0,
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('nomiDesktop', {
    projects: { listAsync: async () => [{ id: binding.projectId }] },
    assets: {
      importNativeFile,
      onUpdated: (notify: (event: { projectId: string }) => void) => {
        updated.add(notify)
        return () => updated.delete(notify)
      },
      cancelImport: vi.fn(async () => undefined),
      list: async () => ({
        items: saved.map(({ name }) => ({ name, projectId: binding.projectId, data: { relativePath: 'assets/' + name } })),
        cursor: null,
      }),
    },
  })
  resetAllProjectAssetsForTest()
  try {
    useWorkbenchStore.setState({ workspaceMode: 'preview', previewSourceTab: 'shots' })
    const render = (open: boolean) => act(async () => root.render(
      <NomiColorSchemeProvider>
        <MantineProvider env="test">
          <EditingBatchProvider active>
            {open && <AssetLibraryContent projectId={binding.projectId} compact showHeader={false} includeAudio usageContext="timeline" />}
            <EditingStatus />
          </EditingBatchProvider>
        </MantineProvider>
      </NomiColorSchemeProvider>,
    ))
    await render(true)
    const input = document.querySelector<HTMLInputElement>('[data-editing-import="assets"] input[type="file"]:not([webkitdirectory])')!
    expect(input).toBeTruthy()
    Object.defineProperty(input, 'files', { value: batch, configurable: true })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(addCards).not.toHaveBeenCalled()
    expect(importNativeFile).toHaveBeenCalledTimes(batch.length)
    for (const file of batch) expect(importNativeFile).toHaveBeenCalledWith(file, expect.objectContaining({
      projectBinding: binding, projectId: binding.projectId, ownerNodeId: null, requestId: expect.any(String),
    }))
    expect(peekAllProjectAssets()?.map((asset) => asset.name).sort()).toEqual(files.map((file) => file.name).sort())
    const failure = i18n.t('assetLibrary.importNotRead')
    const drawer = '[data-editing-import="assets"]'
    const report = () => Array.from(document.querySelectorAll('[role="status"]')).filter(node => node.textContent?.includes(failure))
    expect(report()).toHaveLength(1)
    expect(report()[0]?.closest(drawer)).toBeTruthy()
    // An empty picker result must leave the previous import report and selection intact.
    Object.defineProperty(input, 'files', { value: [] })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(document.body.textContent).toContain(failure)
    expect(importNativeFile).toHaveBeenCalledTimes(batch.length)
    const details = () => document.querySelector<HTMLButtonElement>('button[aria-controls][aria-expanded][aria-label="' + i18n.t('assetLibrary.batchShow') + '"]')
    await act(async () => details()!.click())
    const expanded = () => document.querySelector<HTMLButtonElement>('button[aria-expanded="true"][aria-controls]')
    for (const open of [false, true]) {
      await render(open)
      expect(report()).toHaveLength(1)
      expect(!!report()[0]?.closest(drawer)).toBe(open)
      const id = expanded()!.getAttribute('aria-controls')!
      expect(document.getElementById(id)?.textContent).toContain(broken.name)
    }
    expect(importNativeFile).toHaveBeenCalledTimes(batch.length)
    expect(useGenerationCanvasStore.getState().nodes).toBe(canvas.nodes)
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toBe(canvas.selectedNodeIds)
    expect(useWorkbenchStore.getState().timeline).toBe(previous.timeline)
  } finally {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    useWorkbenchStore.setState(previous)
    resetAllProjectAssetsForTest()
    session.dispose()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
