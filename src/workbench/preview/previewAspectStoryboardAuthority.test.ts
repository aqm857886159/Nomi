// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyAdoption } from '../adoption/adoptionApply'
import { createWorkbenchAdoptionPorts } from '../adoption/adoptionStorePorts'
import StoryboardFilmAspect from '../creation/storyboard/StoryboardFilmAspect'
import { createEmptyStoryboardPlan, isEmptyStoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import { normalizePayload } from '../project/projectNormalize'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../project/workbenchProjectSession'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { workbenchStoreLifetime } from '../workbenchStoreLifetime'
import type { StoryboardDesign } from '../workbenchTypes'
import { selectPreviewAspectRatio } from './previewAspectRatios'

vi.mock('../creation/storyboard/storyboardBulkAspectOptions', async importOriginal => ({
  ...await importOriginal<typeof import('../creation/storyboard/storyboardBulkAspectOptions')>(),
  projectAspectOptions: () => ['16:9', '9:16'],
}))

const store = useWorkbenchStore.getState
function design(aspectRatio: string, updatedAt = 1, documentId = store().activeDocumentId): StoryboardDesign {
  const plan = { ...createEmptyStoryboardPlan(), aspectRatio, title: 'Storyboard' }
  return { id: String(updatedAt), documentId, plan, updatedAt, createdAt: 1, sourceDocumentUpdatedAt: 1,
    title: plan.title, status: 'draft', committed: false }
}

function seed(current: StoryboardDesign, activeStoryboardId: string | null = current.id) {
  useWorkbenchStore.setState({ activeStoryboardId, storyboardDesignsByDocumentId: { [current.documentId]: [current] } })
}

function insert(route: 'adopt' | 'direct', sourceAspectRatio = 1) {
  const clip: TimelineClip = { id: 'first', type: 'image', sourceNodeId: 'n', label: 'first', startFrame: 0,
    endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio }
  if (route === 'adopt') {
    expect(applyAdoption(createWorkbenchAdoptionPorts(), [{ clip, trackType: 'image', startFrame: 0 }]).ok).toBe(true)
  } else store().addTimelineClipAtFrame(clip, 'image', 0)
  expect(store().timeline.tracks.flatMap(track => track.clips).map(item => item.id)).toEqual(['first'])
}

describe('storyboard aspect across preview, placement and project restore', () => {
  beforeEach(() => workbenchStoreLifetime.releaseProject?.())

  it.each(['direct', 'adopt'] as const)('keeps a landscape film through square %s and redo', route => {
    seed(design('16:9'))
    insert(route)
    expect(store().previewAspect).toEqual({ ratio: '16:9', source: 'auto' })
    store().undoTimeline()
    expect(store().previewAspect).toBeUndefined()
    store().redoTimeline()
    expect(store().previewAspect).toEqual({ ratio: '16:9', source: 'auto' })
  })

  it('uses the last authored portrait without a selected storyboard', () => {
    seed(design('9:16'), null)
    expect(selectPreviewAspectRatio(store())).toBe('9:16')
    insert('adopt')
    expect(selectPreviewAspectRatio(store())).toBe('9:16')
  })

  it('prefers the selected plan, then latest authored in this document, then other documents', () => {
    const activeDocumentId = 'draft'
    const storyboardDesignsByDocumentId = {
      draft: [design('4:3', 3, 'draft'), design('3:4', 1, 'draft')],
      other: [design('9:16', 5, 'other')],
    }
    const state = { activeDocumentId, storyboardDesignsByDocumentId }
    expect(selectPreviewAspectRatio({ ...state, activeStoryboardId: '1' })).toBe('3:4')
    expect(selectPreviewAspectRatio(state)).toBe('4:3')
    expect(selectPreviewAspectRatio({ ...state, activeDocumentId: 'missing' })).toBe('9:16')
    const blank = { ...design('16:9', 6, 'draft'), plan: createEmptyStoryboardPlan() }
    expect(selectPreviewAspectRatio({ ...state, activeStoryboardId: blank.id,
      storyboardDesignsByDocumentId: { ...storyboardDesignsByDocumentId, draft: [blank] } })).toBe('9:16')
  })

  it('lets a portrait clip determine the aspect of a fresh starter', () => {
    const plan = createEmptyStoryboardPlan('16:9')
    expect(isEmptyStoryboardPlan(plan)).toBe(true)
    seed({ ...design('16:9'), plan })
    insert('direct', 9 / 16)
    expect(selectPreviewAspectRatio(store())).toBe('9:16')
  })

  it('respects an explicit model default even with a newer authored alternative', () => {
    const active = design('')
    useWorkbenchStore.setState({ activeStoryboardId: active.id,
      storyboardDesignsByDocumentId: { [active.documentId]: [active, design('9:16', 2)] } })
    insert('adopt')
    expect(store().previewAspect).toEqual({ ratio: '1:1', source: 'auto' })
  })

  it('retains the inspector choice over an authored film and clip', () => {
    seed(design('9:16'))
    store().setPreviewAspectRatio('4:5')
    insert('direct')
    expect(store().previewAspect).toEqual({ ratio: '4:5', source: 'manual' })
  })

  it('locks a blank film from the dropdown through insertion and reopening', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const plan = createEmptyStoryboardPlan()
    seed({ ...design('16:9'), plan })
    const onChange = vi.fn(store().setStoryboardPlan)
    try {
      await act(async () => root.render(createElement(MantineProvider, { env: 'test' },
        createElement(StoryboardFilmAspect, { plan, imageModelOptions: [], videoModelOptions: [], onChange }))))
      await act(async () => host.querySelector('button')!.click())
      const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(el => el.textContent?.includes('9:16'))
      expect(option).toBeDefined()
      await act(async () => option!.click())
      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ aspectRatio: '9:16' }))
      const chosen = { ratio: '9:16', source: 'manual' }
      expect(store().previewAspect).toEqual(chosen)
      insert('adopt')
      expect(store().previewAspect).toEqual(chosen)
      const saved = normalizePayload(readCurrentWorkbenchProjectPayload())
      workbenchStoreLifetime.releaseProject?.()
      restoreWorkbenchProjectPayload(saved)
      expect(store().previewAspect).toEqual(chosen)
    } finally {
      await act(async () => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })
})
