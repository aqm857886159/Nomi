// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { acceptAttrForSurface } from '../../../electron/shared/contracts/mediaImportPolicy'
import i18n from '../../i18n'
import { EditingImportContext } from './assetEditingImport'
import { AssetLibraryToolbar, type AssetLibraryToolbarProps } from './AssetLibraryToolbar'

function toolbarProps(uploadInput: HTMLInputElement): AssetLibraryToolbarProps {
  const noop = () => undefined
  return {
    compact: true, uploadInputRef: { current: uploadInput }, onPasteLink: noop,
    sourceOptions: [], sourceFilter: 'all', onSourceFilterChange: noop,
    onResetSelection: noop, onResetKinds: noop, onCloseFilter: noop, onResetFolder: noop, onCloseNewFolder: noop,
    searchRef: { current: null }, query: '', onQueryChange: noop, projectSelectionEnabled: false,
    selectedProjectAssetCount: 0, onDeleteSelected: noop, newFolderOpen: false, onOpenNewFolder: noop,
    onCreateFolder: noop, filterButtonRef: { current: null }, filterMenuRef: { current: null },
    visibleKinds: new Set(), filterCounts: new Map(), visibleProvenances: new Set(), provenanceCounts: new Map(),
    filterOpen: false, filterActive: false, activeFilterLabel: '', onToggleFilter: noop, onToggleKind: noop,
    onShowAllKinds: noop, onToggleProvenance: noop, folderViewActive: false, activeFolder: null,
    folderManagementEnabled: false, scopedAssetCount: 0, onBackToAllAssets: noop, onDropToFolder: noop,
  }
}

const press = (target: HTMLElement, key: string) => act(async () => {
  target.focus()
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
})

function choose(input: HTMLInputElement, files: File[]) {
  // 清空值时同一份选择也消失，让持有活动 FileList 的错误实现可见。
  const selection = { ...files, length: files.length }
  let value = files[0]?.name ?? ''
  Object.defineProperties(input, {
    files: { configurable: true, get: () => selection },
    value: { configurable: true, get: () => value, set: (next: string) => {
      value = next
      if (!value) selection.length = 0
    } },
  })
  act(() => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(input.value).toBe('')
}

it('keeps canvas upload direct and lets editing pick original files or a whole folder by keyboard', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const original = document.createElement('input')
  const direct = vi.spyOn(original, 'click').mockImplementation(() => undefined)
  const props = toolbarProps(original)
  const pick = vi.fn<(files: File[]) => void>()
  const render = async (busy: boolean | null) => {
    await act(async () => root.render(
      <EditingImportContext value={busy === null ? null : { value: { busy, pick }, feedback: null, drop: vi.fn() }}>
        <AssetLibraryToolbar {...props} />
      </EditingImportContext>,
    ))
    return Array.from(host.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === i18n.t('assetLibrary.uploadAssets'))!
  }
  try {
    const canvas = await render(null)
    expect(canvas.hasAttribute('aria-haspopup')).toBe(false)
    act(() => canvas.click())
    expect(direct).toHaveBeenCalledOnce()

    const trigger = await render(false)
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    const files = host.querySelector<HTMLInputElement>('input[type=file]:not([webkitdirectory])')!
    const directory = host.querySelector<HTMLInputElement>('input[type=file][webkitdirectory]')!
    expect(files.accept).toBe(acceptAttrForSurface('asset-library'))
    expect(files.multiple).toBe(true)
    expect(directory.hasAttribute('accept')).toBe(false)
    const openFiles = vi.spyOn(files, 'click').mockImplementation(() => undefined)
    const openFolder = vi.spyOn(directory, 'click').mockImplementation(() => undefined)
    const menu = async () => {
      await press(trigger, 'ArrowDown')
      const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      expect(items.map(item => item.textContent)).toEqual([i18n.t('assetLibrary.chooseFiles'), i18n.t('assetLibrary.chooseFolder')])
      return items
    }
    await press((await menu())[0]!, 'Enter')
    expect(openFiles).toHaveBeenCalledOnce()
    expect(openFolder).not.toHaveBeenCalled()
    const clip = new File(['clip'], '10.mp4')
    const image = new File(['image'], '2.png')
    choose(files, [])
    expect(pick).not.toHaveBeenCalled()
    choose(files, [clip, image])
    choose(files, [clip, image])
    expect(pick).toHaveBeenCalledTimes(2)
    expect(pick.mock.calls[0]![0][0]).toBe(clip)
    expect(pick.mock.calls[1]![0][1]).toBe(image)

    await press((await menu())[1]!, 'Enter')
    expect(openFolder).toHaveBeenCalledOnce()
    const other = new File(['?'], 'notes.unknown')
    Object.defineProperty(other, 'webkitRelativePath', { value: 'demo/sub/notes.unknown' })
    choose(directory, [clip, other])
    expect(pick.mock.calls[2]![0][1]).toBe(other)
    expect(direct).toHaveBeenCalledOnce()
    const busy = await render(true)
    expect(busy.disabled).toBe(true)
    choose(directory, [clip])
    expect(pick).toHaveBeenCalledTimes(3)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
