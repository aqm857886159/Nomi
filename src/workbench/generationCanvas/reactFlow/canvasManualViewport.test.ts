// @vitest-environment jsdom
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactFlowProps, Viewport } from '@xyflow/react'
import { expect, it, vi } from 'vitest'
import { createLocalProject, readLocalProject, saveProjectRecord } from '../../project/projectRepository'
import { persistActiveWorkbenchProjectNow, restoreWorkbenchProjectPayload, subscribeWorkbenchProjectPersistence } from '../../project/workbenchProjectSession'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import GenerationCanvasReactFlow from './GenerationCanvasReactFlow'
import type { GenerationCanvasReactFlowOverlays } from './GenerationCanvasReactFlowOverlays'

let controls: ComponentProps<typeof GenerationCanvasReactFlowOverlays>
let end: NonNullable<ReactFlowProps['onMoveEnd']>
let live: Viewport
vi.mock('./GenerationCanvasReactFlowOverlays', () => ({
  GenerationCanvasReactFlowOverlays: (props: typeof controls) => { controls = props; return null },
}))
vi.mock('@xyflow/react', async importOriginal => {
  const real = await importOriginal<typeof import('@xyflow/react')>()
  return {
    ...real,
    ReactFlow: (props: ReactFlowProps) => { end = props.onMoveEnd!; return null },
    useReactFlow: () => ({
      ...real.useReactFlow(),
      getViewport: () => live,
      zoomTo: (zoom: number) => { live = { ...live, zoom } },
      setCenter: (x: number, y: number) => { live = { ...live, x: -x, y: -y } },
    }),
  }
})

it.each(['zoom', 'minimap'])('restores the manual viewport after eventless %s and consumes intent once', async action => {
  const savedRecord = await createLocalProject('View')
  restoreWorkbenchProjectPayload(savedRecord.payload, savedRecord.id)
  useWorkbenchStore.getState().setActiveCategoryId('shots')
  const dispose = subscribeWorkbenchProjectPersistence({
    projectId: savedRecord.id, isHydrating: () => false, canPersist: () => true, onSaved: vi.fn(),
    baseline: { savedRecord, workbenchRevision: useWorkbenchStore.getState().persistRevision, canvasRevision: useGenerationCanvasStore.getState().persistRevision },
    saveProject: (id, state, options) => saveProjectRecord(id, state, undefined, options),
  })
  try {
    live = { x: 0, y: 0, zoom: 1 }
    renderToStaticMarkup(createElement(GenerationCanvasReactFlow, {}))
    if (action === 'zoom') controls.onZoomTo(0.5)
    else controls.onJumpToCanvasPoint({ x: 40, y: 50 })
    expect(live).toEqual(action === 'zoom' ? { x: 0, y: 0, zoom: 0.5 } : { x: -40, y: -50, zoom: 1 })
    end(null, live)
    await persistActiveWorkbenchProjectNow('close')
    end(null, live)
    expect(useWorkbenchStore.getState().categoryViewports.shots?.automatic).toBe(true)
  } finally { await dispose() }
  restoreWorkbenchProjectPayload(readLocalProject(savedRecord.id)!.payload, savedRecord.id)
  expect(useWorkbenchStore.getState().categoryViewports.shots).toEqual({
    zoom: live.zoom, offset: { x: live.x, y: live.y },
  })
})
