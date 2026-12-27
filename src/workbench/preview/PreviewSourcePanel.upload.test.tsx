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
import PreviewSourcePanel from './PreviewSourcePanel'

it('uploads a mixed selection through Preview → Assets without changing the canvas or timeline', async () => {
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
  const importNativeFile = vi.fn(async (file: File) => {
    if (file === broken) return { ok: false, failure: { code: 'capability_execution_failed', reason: 'import-failed' } }
    saved.push(file)
    return { ok: true, asset: { id: file.name, data: { url: 'nomi-local://asset/' + file.name } } }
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
      list: async () => ({
        items: saved.map(({ name }) => ({ name, projectId: binding.projectId, data: { relativePath: 'assets/' + name } })),
        cursor: null,
      }),
    },
  })
  resetAllProjectAssetsForTest()
  try {
    useWorkbenchStore.setState({ workspaceMode: 'preview', previewSourceTab: 'shots' })
    await act(async () => root.render(
      <NomiColorSchemeProvider>
        <MantineProvider env="test">
          <PreviewSourcePanel collapsed={false} onExpand={vi.fn()} onCollapse={vi.fn()} />
        </MantineProvider>
      </NomiColorSchemeProvider>,
    ))
    const assets = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find((tab) => tab.textContent === i18n.t('previewSource.tabs.assets'))!
    await act(async () => { assets.click() })
    await act(async () => { await vi.dynamicImportSettled() })
    const upload = Array.from(document.querySelectorAll('button'))
      .find((button) => button.getAttribute('aria-label') === i18n.t('assetLibrary.uploadAssets'))!
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const picker = vi.spyOn(input, 'click')
    await act(async () => { upload.click() })
    expect(picker).toHaveBeenCalledOnce()
    Object.defineProperty(input, 'files', { value: batch, configurable: true })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(addCards).not.toHaveBeenCalled()
    expect(importNativeFile).toHaveBeenCalledTimes(batch.length)
    for (const file of batch) expect(importNativeFile).toHaveBeenCalledWith(file, expect.objectContaining({
      projectBinding: binding, projectId: binding.projectId, ownerNodeId: null,
    }))
    expect(peekAllProjectAssets()?.map((asset) => asset.name).sort()).toEqual(files.map((file) => file.name).sort())
    const failure = i18n.t('assetLibrary.skippedFailed', { count: 1 })
    expect(document.querySelector('[data-asset-library-feedback]')?.textContent).toContain(failure)
    // An empty picker result must leave the previous import report and selection intact.
    Object.defineProperty(input, 'files', { value: [] })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(document.querySelector('[data-asset-library-feedback]')?.textContent).toContain(failure)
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
