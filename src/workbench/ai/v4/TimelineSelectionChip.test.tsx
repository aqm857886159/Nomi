import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { useFilmstrip } from '../../../media/useFilmstrip'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { useResidentSelectionReferences } from '../resident/residentSelectionReferences'
import { TimelineSelectionChip } from './TimelineSelectionChip'

vi.mock('../../../media/useFilmstrip', async original => ({
  ...await original<typeof import('../../../media/useFilmstrip')>(),
  useFilmstrip: vi.fn(),
}))
beforeAll(async () => { await i18n.changeLanguage('zh-CN') })

const clip: TimelineClip = {
  id: 'cut', sourceNodeId: 'video', type: 'video', label: '手改的片段名', url: 'https://example.test/a.mp4', thumbnailUrl: 'a.jpg',
  frameCount: 120, startFrame: 0, endFrame: 60, offsetStartFrame: 60, offsetEndFrame: 0,
}
const render = (media?: TimelineClip, title = clip.label) =>
  renderToStaticMarkup(<TimelineSelectionChip clip={media} title={title} />)

describe('the selected clip keeps its own take and title', () => {
  it('joins by clip ID across split shots and a caption, preserving order and removal identity', () => {
    const state = useWorkbenchStore.getInitialState()
    const { timeline, selectedTimelineClipIds, deselectTimelineItem } = state
    const remove = vi.fn()
    const current = () => true
    function Selection() {
      const refs = useResidentSelectionReferences('preview', current)
      expect(refs.map(ref => [ref.id, ref.label, ref.timelineClip?.offsetStartFrame])).toEqual([
        ['cut', clip.label, 60], ['head', '开头', 0], ['caption', '字幕', undefined],
      ])
      refs[0].onRemove()
      return null
    }
    try {
      state.timeline = loadTimeline({
        tracks: [{ id: 'videoTrack', type: 'video', label: '', clips: [{ ...clip, id: 'head', label: '开头', offsetStartFrame: 0 }, clip] }],
        textClips: [{ id: 'caption', style: 'caption', text: '字幕', startFrame: 1, endFrame: 15 }],
      }).timeline
      state.selectedTimelineClipIds = ['cut', 'caption', 'head', 'cut', 'missing']
      state.deselectTimelineItem = remove
      renderToStaticMarkup(<Selection />)
      expect(remove).toHaveBeenCalledWith('cut', current)
    } finally {
      Object.assign(state, { timeline, selectedTimelineClipIds, deselectTimelineItem })
    }
  })

  it('uses the adopted file and in point even when the current node has another take', () => {
    const state = useGenerationCanvasStore.getInitialState()
    const saved = state.nodes
    const node = {
      id: 'video', kind: 'video', categoryId: 'shots', shotIndex: 9, title: '另一版', position: { x: 0, y: 0 },
      history: [{ id: 'a', type: 'video', providerUrl: clip.url, url: 'nomi-local://asset/p/local-a.mp4', thumbnailUrl: 'local-a.jpg', createdAt: 1 }],
      result: { id: 'b', type: 'video', url: 'nomi-local://asset/p/b.mp4', thumbnailUrl: 'b.jpg', createdAt: 2 },
    } as GenerationCanvasNode
    state.nodes = [node]
    try {
      vi.mocked(useFilmstrip).mockReturnValue({ status: 'ready', url: 'strip.jpg', tiles: 5, tileAspect: 0.5625 })
      const html = render(clip)
      expect(useFilmstrip).toHaveBeenLastCalledWith('nomi-local://asset/p/local-a.mp4')
      expect(html).toContain('strip.jpg')
      expect(html).toContain('background-position:50% 0')
      expect(html).toContain('镜 09')
      expect(html).toContain(clip.label)
      expect(html).not.toMatch(/另一版|b\.jpg|<video/)
      expect(render({ ...clip, id: 'head', offsetStartFrame: 0 })).toContain('background-position:0% 0')
      vi.mocked(useFilmstrip).mockReturnValue({ status: 'failed' })
      expect(render(clip)).toContain('local-a.jpg')
    } finally {
      state.nodes = saved
      vi.mocked(useFilmstrip).mockReset()
    }
  })

  it('retains an image, audio, caption or missing cover without inventing a shot number', () => {
    vi.mocked(useFilmstrip).mockReturnValue(null)
    expect(render({ ...clip, type: 'image', url: 'still.png' })).toContain('still.png')
    for (const html of [render(undefined, '字幕'), render({ ...clip, type: 'audio' }), render({ ...clip, thumbnailUrl: '' })]) {
      expect(html).toMatch(/字幕|手改的片段名/)
      expect(html).not.toMatch(/<img|<video|镜 09|a\.jpg/)
    }
  })
})
