// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vitest'
import { resources } from '../../i18n/resources'
import { EditingBatchProvider, EditingDropZone } from '../assets/EditingDropZone'
import { useEditingImport } from '../assets/assetEditingImport'
import { ASSET_LIBRARY_DRAG_MIME } from '../assets/assetLibraryDrag'
import { TIMELINE_GENERATION_NODE_DRAG_MIME } from '../timeline/timelineDragPayload'
import { useWorkbenchStore } from '../workbenchStore'
import PreviewWorkspace from './PreviewWorkspace'

const batch = vi.hoisted(() => ({
  value: { busy: false, pick: vi.fn() },
  drop: vi.fn(), nested: vi.fn(), stop: vi.fn(), dismiss: vi.fn(),
}))
vi.mock('../assets/useEditingBatch', () => ({
  useEditingBatch: () => ({
    ...batch,
    feedback: batch.value.busy ? { done: 1, total: 2, skipped: [], onCancel: batch.stop, onDismiss: batch.dismiss } : null,
  }),
}))
vi.mock('./PreviewSourcePanel', () => ({
  default: function Source() {
    return <div data-source data-bound={!!useEditingImport()} onDrop={batch.nested}><span /><b /></div>
  },
}))
vi.mock('../timeline/TimelinePanel', () => ({ default: () => <div data-track onDrop={batch.nested} /> }))
vi.mock('./TimelinePreview', () => ({ default: () => <div data-stage /> }))
vi.mock('./inspector/PreviewInspector', () => ({ default: () => <div data-inspector /> }))
vi.mock('../AssistantPane', () => ({ AssistantPane: () => null }))

function drag(target: Element, type: string, types = ['Files'], relatedTarget: Element | null = null) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 193, clientY: 71, relatedTarget })
  const data = { types, dropEffect: 'none' }
  Object.defineProperty(event, 'dataTransfer', { value: data })
  act(() => { target.dispatchEvent(event) })
  return { data, prevented: event.defaultPrevented }
}

it('accepts files from shots, the drawer and stage once and leaves inner drags and timeline drops to their owners', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const previous = useWorkbenchStore.getState()
  const locale = createInstance()
  await locale.init({ lng: 'zh-CN', resources, fallbackLng: false })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const render = (active = true) => act(async () => root.render(
    <I18nextProvider i18n={locale}>
      <MantineProvider env="test">
        <EditingBatchProvider active={active}>
          <EditingDropZone region="assets"><b data-drawer onDrop={batch.nested} /></EditingDropZone>
          <PreviewWorkspace active={active} />
        </EditingBatchProvider>
      </MantineProvider>
    </I18nextProvider>,
  ))
  const hint = () => host.querySelector('[data-editing-import-hint]')
  const source = () => host.querySelector('[data-source] span')!
  try {
    useWorkbenchStore.setState({ previewSourceTab: 'shots' })
    await render()
    const stage = host.querySelector('[data-stage]')!
    const track = host.querySelector('[data-track]')!
    expect(drag(source(), 'dragenter').prevented).toBe(true)
    expect(host.querySelector('[data-source]')?.getAttribute('data-bound')).toBe('true')
    expect(hint()?.textContent).toBe(locale.t('assetLibrary.dropToLibrary'))
    drag(source(), 'dragleave', ['Files'], host.querySelector('[data-source] b'))
    expect(hint()).not.toBeNull()
    drag(source(), 'dragleave', ['Files'], stage)
    expect(hint()).toBeNull()

    for (const region of ['shots', 'assets', 'stage'] as const) {
      if (region === 'stage') await act(async () => { await locale.changeLanguage('en') })
      const target = region === 'stage' ? stage : region === 'assets' ? host.querySelector('[data-drawer]')! : source()
      expect(drag(target, 'dragover').data.dropEffect).toBe('copy')
      expect(hint()?.textContent).toBe(locale.t('assetLibrary.dropToLibrary'))
      const result = drag(target, 'drop')
      expect(result.prevented).toBe(true)
      expect(batch.drop).toHaveBeenLastCalledWith(result.data)
      expect(hint()).toBeNull()
    }
    expect(batch.drop).toHaveBeenCalledTimes(3)
    expect(batch.nested).not.toHaveBeenCalled()
    for (const types of [['text/plain'], [ASSET_LIBRARY_DRAG_MIME], [TIMELINE_GENERATION_NODE_DRAG_MIME, 'Files']]) {
      expect(drag(source(), 'drop', types).prevented).toBe(false)
    }
    expect(batch.nested).toHaveBeenCalledTimes(3)
    // The timeline owns its own drop. The outer surface must not quietly turn it into a library drop.
    expect(drag(track, 'drop').prevented).toBe(false)
    expect(batch.nested).toHaveBeenCalledTimes(4)
    drag(stage, 'dragover')
    act(() => { window.dispatchEvent(new Event('blur')) })
    expect(hint()).toBeNull()
    batch.value.busy = true
    await render()
    expect(drag(source(), 'dragover').data.dropEffect).toBe('none')
    expect(hint()?.textContent).toBe(locale.t('assetLibrary.importBusy'))
    expect(drag(source(), 'drop').prevented).toBe(true)
    expect(batch.nested).toHaveBeenCalledTimes(4)
    const stop = Array.from(host.querySelectorAll('button')).find(el => el.getAttribute('aria-label') === locale.t('assetLibrary.batchStop'))!
    expect(stop.closest('[data-editing-import="assets"]')).toBeTruthy()
    act(() => stop.click())
    expect(batch.stop).toHaveBeenCalledOnce()
    batch.value.busy = false
    await render(false)
    expect(drag(source(), 'drop').prevented).toBe(false)
    expect(batch.drop).toHaveBeenCalledTimes(3)
  } finally {
    batch.value.busy = false
    await act(async () => root.unmount())
    host.remove()
    useWorkbenchStore.setState(previous)
    vi.unstubAllGlobals()
  }
})
