import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TimelineStrip } from './TimelineStrip'

const fixture = vi.hoisted(() => ({
  visual: 0,
  audio: 0,
}))

vi.mock('../workbenchStore', () => ({
  useWorkbenchStore: () => ({
    fps: 30,
    textClips: [],
    tracks: [{
      clips: Array.from(
        { length: fixture.visual + fixture.audio },
        (_, i) => ({
          id: String(i),
          type: i < fixture.visual ? 'image' : 'audio',
          url: `clip-${i}`,
          startFrame: i * 30,
          endFrame: (i + 1) * 30,
        }),
      ),
    }],
  }),
}))

vi.mock('../timeline/timelinePlaybackUrl', () => ({
  usePlayableTimeline: (timeline: unknown) => timeline,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, values: { count: number }) => String(values.count),
  }),
}))

function renderStrip(visual: number, audio: number) {
  fixture.visual = visual
  fixture.audio = audio
  return renderToStaticMarkup(
    <TimelineStrip
      onExpand={() => {}}
      label="timeline"
      expandLabel="expand"
      icon={null}
      expandIcon={null}
    />,
  )
}

describe('TimelineStrip thumbnail overflow', () => {
  it.each([[0, 15], [12, 15]])(
    'shows no overflow for %i visual and %i audio clips',
    (visual, audio) => {
      expect(renderStrip(visual, audio)).not.toMatch(/>\+\d+</)
    },
  )

  it('counts only undisplayed visual clips outside the clipped strip', () => {
    const html = renderStrip(13, 15)
    expect(html.match(/<img\b/g)).toHaveLength(12)
    expect(html).toMatch(/<\/span><span class="shrink-0[^"]*"[^>]*>\+1<\/span>/)
    expect(html).toContain('>28</span>')
  })
})
