import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { enPreviewSource, zhPreviewSource } from '../../i18n/locales/previewSource'
import { enTimelineEditor, zhTimelineEditor } from '../../i18n/locales/timelineEditor'
import { enTimelinePreview, zhTimelinePreview } from '../../i18n/locales/timelinePreview'
import type { TimelineState } from '../timeline/timelineTypes'
import { TOUR_BEATS } from '../onboarding/journeyTour'
import { PanelRail } from './PanelRail'
import { PreviewControlBar } from './PreviewControlBar'
import PreviewInspector from './inspector/PreviewInspector'

const mockState = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'zh',
  timeline: undefined as unknown as TimelineState,
  selectedTimelineClipIds: ['clip-video'] as string[],
  timelineHistory: { entries: { pastStates: [] } },
  storyboardDesignsByDocumentId: {},
}))

function lookupTranslation(key: string): string {
  const root = mockState.locale === 'en' ? { timelinePreview: enTimelinePreview } : { timelinePreview: zhTimelinePreview }
  let current: unknown = root
  for (const part of key.split('.')) {
    if (current && typeof current === 'object' && part in current) {
      current = (current as Record<string, unknown>)[part]
    } else {
      return key
    }
  }
  return typeof current === 'string' ? current : key
}

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => lookupTranslation(key), i18n: { language: mockState.locale } }),
}))

vi.mock('../workbenchStore', () => ({
  // 只看画出来的字：动作一律不接。
  useWorkbenchStore: Object.assign((select: (snapshot: typeof mockState) => unknown) => select(mockState), {
    getState: () => mockState,
    subscribe: () => () => {},
  }),
}))

const SAMPLE_TIMELINE: TimelineState = {
  version: 1,
  aspects: ['16:9'],
  fps: 30,
  scale: 1,
  playheadFrame: 0,
  tracks: [
    {
      id: 'videoTrack',
      type: 'visual',
      label: 'video',
      clips: [
        {
          id: 'clip-video',
          type: 'video',
          sourceNodeId: 'node-1',
          label: 'Shot 1',
          startFrame: 0,
          endFrame: 120,
          frameCount: 180,
          offsetStartFrame: 0,
          offsetEndFrame: 0,
          audio: { gainDb: -6, muted: false, fadeInFrames: 15, fadeOutFrames: 30 },
        },
      ],
    },
  ],
  textClips: [],
  transitions: [],
}

function renderInspector(locale: 'en' | 'zh' = 'en', timeline = SAMPLE_TIMELINE): string {
  mockState.locale = locale
  mockState.timeline = timeline
  return renderToStaticMarkup(<MantineProvider><PreviewInspector /></MantineProvider>)
}

describe('「60 秒看 Nomi 怎么出片」讲加字幕那一步', () => {
  it.each(['en', 'zh'] as const)('%s：指着的就是片子下面那颗「添加文字」', (locale) => {
    mockState.locale = locale
    mockState.timeline = SAMPLE_TIMELINE
    const nothing = () => {}
    const markup = renderToStaticMarkup(
      <MantineProvider>
        <PreviewControlBar
          narrow={false} cornerTaken={false} clip={null}
          playing={false} isEmpty={false} onTogglePlayback={nothing} onStepFrame={nothing} onRewind={nothing} totalTime="0:15.00"
          muted={false} onMutedChange={nothing} volume={1} onVolumeChange={nothing} isFullscreen={false} onToggleFullscreen={nothing} onAddText={nothing}
        />
      </MantineProvider>,
    )
    const [target] = TOUR_BEATS.find(({ id }) => id === 'captions')!.selectors!
    const button = (markup.match(/<button[^>]*>/g) ?? []).filter((tag) => tag.includes(target.slice(1, -1)))
    expect(button).toHaveLength(1)
    expect(button[0]).toContain(locale === 'en' ? 'aria-label="Add text"' : 'aria-label="添加文字"')
  })
})

describe('preview and timeline copy', () => {
  it('points to both paths for adding a shot', () => {
    expect(zhTimelinePreview.emptyHint).toMatch(/点左侧镜头.*拖入轨道/)
    expect(enTimelinePreview.emptyHint).toMatch(/Click a shot on the left .* drag onto a track/)
  })

  it('gives the collapsed clip library a distinct label and fits Latin text upright', () => {
    expect(zhPreviewSource.railLabel).toBe('片库')
    expect(enPreviewSource.railLabel).toBe('Clips')
    const rail = renderToStaticMarkup(<PanelRail icon={null} label={enPreviewSource.railLabel} title={enPreviewSource.expand} onClick={() => {}} />)
    expect(rail).toContain('>Clips</span>')
    expect(rail).not.toContain('vertical-rl')
  })

  it('says it as the creator sees it: bars, size, volume in percent, seconds', () => {
    const zh = renderInspector('zh')
    for (const word of ['黑边', '留着', '去掉', '大小', '音量', '淡入', '淡出', '50%']) expect(zh, word).toContain(word)
    // 一镜排在第几、多长，时间轴和卡头上都有，这里不再说一遍。
    for (const repeated of [zhTimelinePreview.previewInspector.start, zhTimelinePreview.previewInspector.duration]) expect(zh, repeated).not.toContain(repeated)
    for (const jargon of ['分贝', 'dB', '画面填充', '帧']) expect(zh, jargon).not.toContain(jargon)
    const en = renderInspector('en')
    for (const word of ['Bars', 'Size', 'Volume', 'Fade in']) expect(en, word).toContain(word)
    expect(en).not.toContain('dB')
  })

  it('renders clip framing and audio controls with design system primitives', () => {
    const html = renderInspector('en')
    const copy = enTimelinePreview.previewInspector
    expect(html).toContain('role="radiogroup"')
    for (const label of [copy.bars, copy.scale, copy.volume, copy.fadeIn, copy.fadeOut]) expect(html, label).toContain(`aria-label="${label}"`)
    expect(html).not.toMatch(/<input\b[^>]*type="number"/)
    expect(html).not.toMatch(/<label\b[^>]*>(?:(?!<\/label>).)*<label\b/s)
  })

  it('uses parallel track labels in both languages', () => {
    const labels = (locale: typeof enTimelineEditor | typeof zhTimelineEditor) => [
      locale.track.railOverlayLabel, locale.track.railMainLabel, locale.track.railBackdropLabel, locale.textTrack.title,
      locale.track.railAudioLabel, locale.textTrack.caption,
    ]
    expect(labels(zhTimelineEditor)).toEqual(['叠在上面', '画面', '底图', '文字', '配乐', '字幕'])
    expect(labels(enTimelineEditor)).toEqual(['Overlay', 'Visuals', 'Backdrop', 'Text', 'Music', 'Caption'])
  })

  it('shows time and audio controls for selected audio clips while hiding framing and transitions', () => {
    const audioTimeline: TimelineState = {
      ...SAMPLE_TIMELINE,
      tracks: [
        ...SAMPLE_TIMELINE.tracks,
        {
          id: 'audioTrack-2', type: 'audio', label: 'VO', audioRole: 'voiceover',
          clips: [{
            id: 'clip-vo', type: 'audio', sourceNodeId: 'node-vo', label: 'Narration',
            startFrame: 0, endFrame: 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0,
            audio: { gainDb: -3, muted: false, fadeInFrames: 5, fadeOutFrames: 10 },
          }],
        },
      ],
    }
    const previous = mockState.selectedTimelineClipIds
    mockState.selectedTimelineClipIds = ['clip-vo']
    try {
      const copy = enTimelinePreview.previewInspector
      const html = renderInspector('en', audioTimeline)
      expect(html).toContain('data-object-type="audio"')
      for (const shown of [copy.volume, copy.fadeIn, copy.start, copy.duration]) expect(html, shown).toContain(shown)
      for (const hidden of [copy.bars, copy.scale, copy.groups.transition]) expect(html, hidden).not.toContain(hidden)
    } finally {
      mockState.selectedTimelineClipIds = previous
    }
  })
})
