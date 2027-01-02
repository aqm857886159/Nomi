// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopAssetFoldersState } from '../../desktop/bridge'
import { useAssetFolders } from './useAssetFolders'

const mocks = vi.hoisted(() => ({
  foldersGet: vi.fn(),
  foldersSave: vi.fn(),
  logRendererError: vi.fn(),
}))

vi.mock('../../desktop/rendererLog', () => ({
  logRendererError: mocks.logRendererError,
}))

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  delete (window as unknown as { nomiDesktop?: unknown }).nomiDesktop
  vi.resetAllMocks()
})

function mount(projectId: string | null) {
  ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = {
    assets: {
      foldersGet: mocks.foldersGet,
      foldersSave: mocks.foldersSave,
    },
  }
  let latest!: ReturnType<typeof useAssetFolders>
  function Harness() {
    latest = useAssetFolders(projectId)
    return null
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  cleanups.push(() => {
    act(() => { root.unmount() })
    host.remove()
  })
  act(() => { root.render(<Harness />) })
  return { get: () => latest }
}

describe('useAssetFolders', () => {
  it('读坏分组文件时暴露原路径与原因、锁只读，修好后点重新加载恢复', async () => {
    const brokenPath = '/proj/demo/folders.json'
    mocks.foldersGet
      .mockResolvedValueOnce({
        ok: false,
        state: { version: 1, folders: [], assignments: {} },
        error: 'asset_folders_corrupt: Unexpected end of JSON input',
        reason: 'corrupt',
        filePath: brokenPath,
      })
      .mockResolvedValueOnce({
        ok: true,
        state: { version: 1, folders: [{ id: 'f1', label: '已恢复', order: 0 }], assignments: {} },
      })

    const mounted = mount('p1')
    await vi.waitFor(() => {
      expect((mounted.get() as unknown as { readError?: unknown }).readError).toEqual({
        reason: 'corrupt',
        filePath: brokenPath,
      })
    })
    expect((mounted.get() as unknown as { readOnly?: boolean }).readOnly).toBe(true)

    await act(async () => {
      ;(mounted.get() as unknown as { reload: () => void }).reload()
    })
    await vi.waitFor(() => {
      expect(mounted.get().state.folders).toEqual([{ id: 'f1', label: '已恢复', order: 0 }])
    })
    expect((mounted.get() as unknown as { readError?: unknown }).readError).toBeNull()
    expect((mounted.get() as unknown as { readOnly?: boolean }).readOnly).toBe(false)
  })

  it('连着改两次、第一次没存上时重新读盘，不拿旧快照把第二次一起退掉', async () => {
    const initial: DesktopAssetFoldersState = { version: 1, folders: [], assignments: {} }
    let diskState: DesktopAssetFoldersState = initial
    mocks.foldersGet.mockImplementation(async () => ({ ok: true, state: diskState }))

    let finishFirstSave!: (value: { ok: boolean; state: DesktopAssetFoldersState; error?: string }) => void
    mocks.foldersSave
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirstSave = resolve }))
      .mockImplementationOnce(async ({ state }: { state: DesktopAssetFoldersState }) => {
        diskState = state
        return { ok: true, state }
      })

    const mounted = mount('p1')
    await vi.waitFor(() => expect(mocks.foldersGet).toHaveBeenCalledTimes(1))

    act(() => { mounted.get().createFolder('第一组') })
    act(() => { mounted.get().createFolder('第二组') })

    // 第二次保存成功落盘后，第一次保存才迟到失败：必须重读盘上真值，保住第二次的「第二组」。
    await vi.waitFor(() => expect(diskState.folders.map((f) => f.label)).toEqual(['第一组', '第二组']))
    await act(async () => {
      finishFirstSave({ ok: false, state: initial, error: 'EBUSY' })
    })

    await vi.waitFor(() => expect(mocks.foldersGet).toHaveBeenCalledTimes(2))
    expect(mounted.get().state.folders.map((f) => f.label)).toEqual(['第一组', '第二组'])
  })
})
