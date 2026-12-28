// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { TooltipProvider } from '../../design/tooltip'
import { createTimelineHistory } from '../history/historyMiddleware'
import TimelinePanel from '../timeline/TimelinePanel'
import { createDefaultTimeline } from '../timeline/kernel/timelineSavedForm'
import { EditingDropZone } from './EditingDropZone'
import type { DirEntryLike } from './assetFileDropIntake'
import { ImportBatchFeedback } from './ImportBatchFeedback'
import { EditingImportContext } from './assetEditingImport'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { DesktopAssetsSurface } from '../../desktop/bridgeAssetsSurface'
import i18n from '../../i18n'
import { resources } from '../../i18n/resources'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../workbenchStore'
import { IMPORT_CONCURRENCY } from './uploadClassification'
import { useEditingBatch } from './useEditingBatch'

type NativeImport = NonNullable<DesktopAssetsSurface['importNativeFile']>
type Listener = Parameters<NonNullable<DesktopAssetsSurface['onLocalizationStarted']>>[0]
type Request = Parameters<NativeImport>[1]
const clip = (n: number) => new File([String(n)], n + '.mp4', { type: 'video/mp4' })
const drawer = () => useWorkbenchStore.getState().previewAssetKinds

// Only the desktop transport is held back. Each request retains its original project and cancellation address.
function holdImports() {
  const listeners = new Set<Listener>()
  const cancelled: string[] = []
  const sent: { file: File; request: Request; finish(durationSeconds?: number | null): void; abort(): void; unreadable(): void }[] = []
  const importNativeFile: NativeImport = (file, request) => new Promise<Awaited<ReturnType<NativeImport>>>((resolve, reject) => {
    const { projectId, fileName: name } = request
    const relativePath = 'assets/imported/' + (file.webkitRelativePath || name)
    const date = '2026-01-01T00:00:00Z'
    sent.push({
      file, request,
      finish: (durationSeconds = 2) => resolve({ ok: true, asset: {
        id: projectId + '/' + (file.webkitRelativePath || name), name, userId: 'local', projectId, createdAt: date, updatedAt: date,
        data: { relativePath, url: 'nomi-local://asset/' + projectId + '/' + relativePath, mediaType: file.type.split('/')[0], kind: 'upload', durationSeconds: durationSeconds ?? undefined, width: 1280, height: 720 },
      } }),
      unreadable: () => resolve({ ok: false, failure: { code: 'capability_execution_failed', reason: 'decode-failed' } }),
      abort: () => reject(new DOMException('Cancelled', 'AbortError')),
    })
  })
  const assets = {
    importNativeFile,
    cancelImport: async ({ requestId }) => { cancelled.push(requestId); return true },
    onLocalizationStarted: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
  } satisfies Pick<DesktopAssetsSurface, 'importNativeFile' | 'cancelImport' | 'onLocalizationStarted'>
  vi.stubGlobal('nomiDesktop', { assets })
  return { sent, cancelled, listeners }
}

async function mountBatch(surface?: 'stage' | 'timeline') {
  const previous = useWorkbenchStore.getState()
  const canvas = useGenerationCanvasStore.getState()
  const session = createProjectSessionTestHarness()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const bridge = holdImports()
  onTestFinished(async () => {
    try { await act(async () => root.unmount()) } finally {
      host.remove()
      session.dispose()
      useWorkbenchStore.setState(previous)
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
  const binding = await session.open('movie-a')
  useWorkbenchStore.setState({ workspaceMode: 'preview', previewAssetKinds: null })
  let latest!: ReturnType<typeof useEditingBatch>
  function Reader() {
    const batch = useEditingBatch()
    React.useLayoutEffect(() => { latest = batch })
    return surface ? (
      <MantineProvider env="test">
        <TooltipProvider>
          <EditingImportContext value={batch}>
            {surface === 'timeline'
              ? <TimelinePanel density="full" regionLabel="Editing" />
              : <EditingDropZone region="stage">Stage</EditingDropZone>}
            {batch.feedback && <ImportBatchFeedback key={batch.value.batchId} {...batch.feedback} />}
          </EditingImportContext>
        </TooltipProvider>
      </MantineProvider>
    ) : null
  }
  if (surface === 'timeline') {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const history = createTimelineHistory()
    useWorkbenchStore.setState({ timeline: createDefaultTimeline(), timelineHistory: history, timelineLanding: null })
    onTestFinished(async () => { await act(async () => history.release()) })
  }
  if (surface) {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  }
  await act(async () => root.render(<Reader />))
  const untouched = () => {
    expect(useGenerationCanvasStore.getState().nodes).toBe(canvas.nodes)
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toBe(canvas.selectedNodeIds)
    expect(useWorkbenchStore.getState().timeline).toBe(previous.timeline)
    expect(bridge.listeners.size).toBe(0)
  }
  return { ...bridge, host, session, binding, read: () => latest, untouched }
}

it('only reveals the first receipt, ignores a simultaneous pick and ranks by source instead of completion', async () => {
  const { sent, listeners, read, binding, untouched } = await mountBatch()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const two = clip(2), ten = clip(10)
  await act(async () => {
    read().value.pick([ten, two])
    read().value.pick([clip(99)])
  })
  expect(sent.map(r => r.file.name)).toEqual(['2.mp4', '10.mp4'])
  const last = sent[1]!
  expect(last.request).toMatchObject({ projectBinding: binding, ownerNodeId: null, requestId: expect.any(String) })
  const { projectId, requestId } = last.request
  const id = read().value.batchId
  expect(id).toBeTruthy()
  expect(requestId).not.toBe(sent[0]!.request.requestId)
  await act(async () => {
    for (const notify of listeners) {
      notify({ projectId, requestId, nodeId: '', phase: 'copying', ratio: 1, durationSeconds: 12, totalBytes: ten.size })
      notify({ projectId, requestId, nodeId: '', phase: 'finalizing', totalBytes: ten.size })
    }
    vi.runOnlyPendingTimers()
  })
  expect(read().feedback).toMatchObject({ total: 2, done: 0, activeFile: { name: '10.mp4', phase: 'finalizing', durationSeconds: 12 } })
  expect(drawer()).toBeNull()
  expect(read().value.order?.size).toBe(0)
  await act(async () => last.finish())
  await act(async () => { vi.runOnlyPendingTimers() })
  expect(drawer()).toEqual(expect.arrayContaining(['image', 'video', 'audio']))
  expect(read().feedback?.activeFile).toBeUndefined()
  expect(read().feedback?.done).toBe(1)
  expect(read().value.order).toEqual(new Map([['assets/imported/10.mp4', 1]]))
  await act(async () => useWorkbenchStore.getState().askTimelineAssets(null))
  await act(async () => sent[0]!.finish())
  expect(drawer()).toBeNull()
  expect(read().value).toMatchObject({ batchId: id, busy: false })
  expect(read().value.order).toEqual(new Map([['assets/imported/2.mp4', 0], ['assets/imported/10.mp4', 1]]))
  expect(read().feedback).toMatchObject({ done: 2, total: 2, skipped: [] })
  untouched()
})

it('does not suggest files were added after stopping before the first receipt', async () => {
  const { sent, read, untouched } = await mountBatch()
  await act(async () => read().value.pick([clip(1)]))
  expect(sent).toHaveLength(1)
  await act(async () => read().feedback!.onCancel!())
  await act(async () => sent[0]!.abort())
  expect(read().value.order?.size).toBe(0)
  expect(read().feedback).toMatchObject({ notice: i18n.t('assetLibrary.importStoppedEmpty') })
  untouched()
})

it('stops only pending copies, waits for their replies and keeps the completed file', async () => {
  const { sent, cancelled, read, untouched } = await mountBatch()
  const files = Array.from({ length: IMPORT_CONCURRENCY + 2 }, (_, i) => clip(i + 1))
  await act(async () => read().value.pick(files))
  expect(sent).toHaveLength(IMPORT_CONCURRENCY)
  await act(async () => sent[0]!.finish())
  const pending = sent.slice(1)
  expect(pending).toHaveLength(IMPORT_CONCURRENCY)
  await act(async () => read().feedback!.onCancel!())
  expect(new Set(cancelled)).toEqual(new Set(pending.map(r => r.request.requestId)))
  expect(new Set(cancelled).size).toBe(pending.length)
  expect(cancelled).toHaveLength(pending.length)
  expect(cancelled).not.toContain(sent[0]!.request.requestId)
  expect(read().value.busy).toBe(true)
  await act(async () => { for (const copy of pending) copy.abort() })
  expect(sent).toHaveLength(files.length - 1)
  expect(read().value.busy).toBe(false)
  expect(read().value.order).toEqual(new Map([['assets/imported/1.mp4', 0]]))
  expect(read().feedback).toMatchObject({ done: 1, total: 1, skipped: [], notice: i18n.t('assetLibrary.importStopped') })
  expect(read().feedback?.onCancel).toBeUndefined()
  untouched()
})

it('does not let a late receipt from the previous project reveal or finish the new batch', async () => {
  const { sent, cancelled, session, read, untouched } = await mountBatch()
  await act(async () => read().value.pick([clip(1)]))
  const stale = sent[0]!
  await act(async () => { await session.open('movie-b') })
  expect(cancelled).toEqual([stale.request.requestId])
  expect(read().feedback).toBeNull()
  await act(async () => read().value.pick([clip(2)]))
  expect(sent[1]!.request.projectId).toBe('movie-b')
  const id = read().value.batchId
  await act(async () => stale.finish())
  expect(drawer()).toBeNull()
  expect(read().value).toMatchObject({ busy: true, batchId: id })
  expect(read().value.order?.size).toBe(0)
  expect(read().feedback).toMatchObject({ done: 0, total: 1, skipped: [] })
  await act(async () => sent[1]!.finish())
  expect(drawer()).toEqual(expect.arrayContaining(['image', 'video', 'audio']))
  expect(read().value.busy).toBe(false)
  expect(read().value.order).toEqual(new Map([['assets/imported/2.mp4', 0]]))
  untouched()
})

it('does not revive a busy batch or route its callbacks to a reopened project with the same binding', async () => {
  const { session, binding, read, sent, cancelled, untouched } = await mountBatch()
  await act(async () => read().value.pick([clip(1)]))
  const first = read()
  const stale = sent[0]!
  expect(first.value.busy).toBe(true)
  // Both real coordinator handovers happen before React needs to commit a different tab.
  await act(async () => {
    await session.open('movie-b')
    expect(await session.open(binding.projectId)).toEqual(binding)
  })
  expect(cancelled).toEqual([stale.request.requestId])
  expect(read().value.busy).toBe(false)
  expect(read().value.batchId).toBeUndefined()
  expect(read().feedback).toBeNull()
  await act(async () => read().value.pick([clip(2)]))
  const fresh = sent[1]!
  const id = read().value.batchId
  expect(id).toBeTruthy()
  expect(id).not.toBe(first.value.batchId)
  expect(fresh.request.projectBinding).toEqual(stale.request.projectBinding)
  expect(fresh.request.requestId).not.toBe(stale.request.requestId)
  await act(async () => {
    first.feedback!.onCancel!()
    first.feedback!.onDismiss()
    stale.finish()
  })
  expect(cancelled).toEqual([stale.request.requestId])
  expect(drawer()).toBeNull()
  expect(read().value).toMatchObject({ busy: true, batchId: id })
  expect(read().value.order?.size).toBe(0)
  expect(read().feedback).toMatchObject({ done: 0, total: 1, skipped: [] })
  await act(async () => fresh.finish())
  expect(drawer()).toEqual(expect.arrayContaining(['image', 'video', 'audio']))
  expect(read().value.busy).toBe(false)
  expect(read().value.order).toEqual(new Map([['assets/imported/2.mp4', 0]]))
  untouched()
})

it.each(['zh-CN', 'en'])('keeps the accepted file and names each skipped folder entry once in %s', async language => {
  const initial = i18n.language
  await i18n.changeLanguage(language)
  const show = i18n.t('assetLibrary.batchShow')
  const unsupported = i18n.t('assetLibrary.importNotSupported')
  const damaged = i18n.t('assetLibrary.importUnreadable')
  const duplicate = i18n.t('assetLibrary.importDuplicate')
  expect(new Set([unsupported, damaged, duplicate]).size).toBe(3)
  onTestFinished(async () => { await i18n.changeLanguage(initial) })
  const { sent, read, host, untouched } = await mountBatch('stage')
  const file = (name: string, type = 'image/png'): DirEntryLike => {
    const source = new File(['x'], name, { type })
    return { name, isFile: true, isDirectory: false, file: ok => ok(source) }
  }
  const directory = (name: string, entries: DirEntryLike[]): DirEntryLike => ({
    name, isFile: false, isDirectory: true, createReader() {
      const pages = [entries, []]
      return { readEntries: ok => ok(pages.shift() ?? []) }
    },
  })
  const good = file('3.png')
  const root = directory('Client', [
    directory('B', [file('3.png')]), file('1.xyz', 'application/octet-stream'), directory('A', [good, good]),
  ])
  const items = [{ kind: 'file', webkitGetAsEntry: () => root }]
  const drop = Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true }), {
    dataTransfer: { types: ['Files'], items, files: [] },
  })
  await act(async () => { host.querySelector('[data-editing-import="stage"]')!.dispatchEvent(drop) })
  expect(drop.defaultPrevented).toBe(true)
  expect(sent.map(item => item.request.fileName)).toEqual(['3.png', '3.png'])
  await act(async () => { sent[1]!.unreadable(); sent[0]!.finish() })
  expect(read().feedback).toMatchObject({ done: 4, total: 4 })
  expect(read().value.order).toEqual(new Map([['assets/imported/3.png', 1]]))
  expect(drawer()).toEqual(expect.arrayContaining(['image', 'video', 'audio']))
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="' + show + '"]')
  expect(button).not.toBeNull()
  await act(() => button!.click())
  expect([...host.querySelectorAll('li')].map(item => item.textContent).sort()).toEqual([
    'Client/1.xyz · ' + unsupported, 'Client/A/3.png · ' + duplicate, 'Client/B/3.png · ' + damaged,
  ])
  untouched()
})

it('does not submit the good prefix of a looping directory or leave the batch busy', async () => {
  const { sent, read, host, untouched } = await mountBatch('stage')
  const good: DirEntryLike = { name: '1.mp4', isFile: true, isDirectory: false, file: ok => ok(clip(1)) }
  const root: DirEntryLike = { name: 'shoot', isFile: false, isDirectory: true }
  const pages = [[good], [root]]
  root.createReader = () => ({ readEntries: ok => ok(pages.shift() ?? []) })
  const items = [{ kind: 'file', webkitGetAsEntry: () => root }]
  await act(async () => {
    const drop = Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true }), {
      dataTransfer: { types: ['Files'], items, files: [] },
    })
    host.querySelector('[data-editing-import="stage"]')!.dispatchEvent(drop)
  })
  expect(sent).toHaveLength(0)
  expect(read().value.busy).toBe(false)
  expect(drawer()).toBeNull()
  expect(read().feedback).toMatchObject({ done: 0, total: 0, skipped: [] })
  expect(host.querySelector('[role="status"]')?.textContent).toBe(i18n.t('assetLibrary.importScanLimit'))
  untouched()
})

it('warns when placement failed and restoring the timeline also failed', async () => {
  const { sent, read } = await mountBatch()
  await act(async () => {
    void read().drop([clip(1)], () => ({
      place: async () => ({ status: 'failed', error: 'write rejected', recovered: false, placed: 0, skipped: [] }),
    }))
  })
  await act(async () => sent[0]!.finish())
  expect(read().feedback?.notice).toBe(i18n.t('timelineEditor.adoption.needsRecovery'))
  expect(read().value.order?.size).toBe(1)
  expect(read().value.busy).toBe(false)
})

it('ends the placement notice when stopped after the last copy', async () => {
  const { sent, cancelled, read, untouched } = await mountBatch()
  await act(async () => {
    void read().drop([clip(1)], () => ({
      place: async (_assets, signal) => {
        await new Promise<void>(resolve => signal!.addEventListener('abort', () => resolve(), { once: true }))
        return { status: 'cancelled', placed: 0, skipped: [] }
      },
    }))
  })
  await act(async () => sent[0]!.finish())
  expect(read().feedback?.notice).toBe(i18n.t('assetLibrary.importPlacing'))
  await act(async () => read().feedback!.onCancel!())
  expect(read().value.busy).toBe(false)
  expect(read().value.order).toEqual(new Map([['assets/imported/1.mp4', 0]]))
  expect(read().feedback?.notice).toBe(i18n.t('assetLibrary.importStopped'))
  expect(read().feedback?.onCancel).toBeUndefined()
  expect(cancelled).toEqual([])
  untouched()
})

it('holds the timeline landing through native import and commits one ordered sequence at zero on an empty cut', async () => {
  const { sent, host, read } = await mountBatch('timeline')
  const state = useWorkbenchStore.getState
  const tracks = host.querySelector<HTMLElement>('.workbench-timeline__tracks')!
  const originalScroll = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = vi.fn()
  onTestFinished(() => { Element.prototype.scrollIntoView = originalScroll })
  const before = state().timeline
  const files = [clip(10), clip(2)]
  const data = { types: ['Files'], files, items: files.map(file => ({ kind: 'file', type: file.type, getAsFile: () => file })), dropEffect: 'none' }
  async function dispatch(type: string) {
    const event = Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 370, clientY: 20 }), { dataTransfer: data })
    await act(async () => { tracks.dispatchEvent(event) })
    return event.defaultPrevented
  }
  expect(await dispatch('dragover')).toBe(true)
  expect(state().timelineLanding).not.toBeNull()
  expect(data.dropEffect).toBe('copy')
  await dispatch('dragleave')
  expect(state().timelineLanding).toBeNull()
  await dispatch('dragover')
  act(() => { window.dispatchEvent(new Event('blur')) })
  expect(state().timelineLanding).toBeNull()
  expect(await dispatch('drop')).toBe(true)
  expect(sent.map(item => item.file.name)).toEqual(['2.mp4', '10.mp4'])
  expect(state().timelineLanding).not.toBeNull()
  expect(await dispatch('dragover')).toBe(true)
  expect(data.dropEffect).toBe('none')
  await act(async () => sent[1]!.finish())
  expect(state().timeline).toBe(before)
  expect(state().timelineLanding).not.toBeNull()
  await act(async () => sent[0]!.finish())
  expect(read().value.busy).toBe(false)
  expect(state().timelineLanding).toBeNull()
  expect(drawer()).toBeNull()
  expect(state().timeline.tracks.flatMap(track => track.clips).map(item => [item.label, item.startFrame, item.endFrame])).toEqual([
    ['2.mp4', 0, 60], ['10.mp4', 60, 120],
  ])
  act(() => state().undoTimeline())
  expect(state().timeline.tracks).toEqual(before.tracks)
})

it('keeps receipts in Assets without disturbing the cut when the drop target is lost', async () => {
  const { sent, read, untouched } = await mountBatch()
  await act(async () => { void read().drop([clip(1)], () => null) })
  await act(async () => sent[0]!.finish())
  expect(drawer()).toBeNull()
  expect(read().value.order).toEqual(new Map([['assets/imported/1.mp4', 0]]))
  expect(read().feedback?.notice).toBe(i18n.t('assetLibrary.importKept'))
  expect(read().value.busy).toBe(false)
  untouched()
})

it.each(['zh-CN', 'en'] as const)('names the imported file left off the timeline after a partial drop in %s', async locale => {
  const language = i18n.language
  await i18n.changeLanguage(locale)
  onTestFinished(async () => { await i18n.changeLanguage(language) })
  const { batchShow, importDuplicate, importNotSupported, importNotPlaced } = resources[locale].translation.assetLibrary
  expect(new Set([importDuplicate, importNotSupported, importNotPlaced]).size).toBe(3)
  const { sent, host, read } = await mountBatch('timeline')
  // Only the unknown-duration video needs a metadata probe. This browser cannot decode it.
  const probe = vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement) {
    queueMicrotask(() => this.dispatchEvent(new Event('error')))
  })
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const scroll = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = vi.fn()
  onTestFinished(() => {
    probe.mockRestore()
    load.mockRestore()
    Element.prototype.scrollIntoView = scroll
  })
  const named = (folder: string) => Object.defineProperty(clip(3), 'webkitRelativePath', { value: folder + '/3.mp4' })
  const ok = named('A'), unplaced = named('B')
  const files = [unplaced, new File(['x'], '0.xyz'), ok, ok]
  const data = { types: ['Files'], files, items: files.map(file => ({ kind: 'file', type: file.type, getAsFile: () => file })) }
  const event = Object.assign(new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 370, clientY: 20 }), { dataTransfer: data })
  await act(async () => { host.querySelector('.workbench-timeline__tracks')!.dispatchEvent(event) })
  expect(event.defaultPrevented).toBe(true)
  expect(sent.map(row => row.file.webkitRelativePath)).toEqual(['A/3.mp4', 'B/3.mp4'])
  await act(async () => { sent[1]!.finish(null); sent[0]!.finish() })
  expect(read().feedback).toMatchObject({ total: 4, done: 4 })
  expect(read().value.order?.size).toBe(2)
  const clips = useWorkbenchStore.getState().timeline.tracks.flatMap(track => track.clips)
  expect(clips.map(item => item.sourceNodeId)).toEqual(['asset:assets/imported/A/3.mp4'])
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="' + batchShow + '"]')
  expect(button).not.toBeNull()
  await act(() => button!.click())
  const rows = [...host.querySelectorAll('li')].map(row => row.textContent)
  expect(rows).toEqual(['A/3.mp4 · ' + importDuplicate, '0.xyz · ' + importNotSupported, 'B/3.mp4 · ' + importNotPlaced])
})
