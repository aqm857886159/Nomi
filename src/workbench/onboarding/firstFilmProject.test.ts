import { describe, expect, it } from 'vitest'
import {
  FIRST_FILM_CAPTIONS, FIRST_FILM_ENDING, FIRST_FILM_FRAMES, FIRST_FILM_MEDIA, FIRST_FILM_MEDIA_KEYS, FIRST_FILM_NODE_IDS, FIRST_FILM_SHOTS,
  type FirstFilmAsset, type FirstFilmAssets, type FirstFilmMediaKey,
} from '../../../electron/shared/firstFilm'
import { computeTimelineDuration } from '../timeline/timelineMath'
import { loadTimeline, saveTimeline } from '../timeline/kernel/timelineSavedForm'
import { resolveClipFraming } from '../timeline/clipFraming'
import { resolveOverlayTransform } from '../timeline/textLayout'
import { BUNDLED_FIRST_FILM_ASSETS, buildFirstFilmContent, buildFirstFilmTimeline } from './firstFilmProject'

const ASSETS = Object.fromEntries(FIRST_FILM_MEDIA_KEYS.map((key) => [key, {
  url: `nomi-local://asset/p1/assets/generated/${FIRST_FILM_MEDIA[key].file}`,
  ...(FIRST_FILM_MEDIA[key].contentType === 'audio/mpeg' ? {} : { thumbnailUrl: `nomi-local://asset/p1/assets/generated/${key}.preview.jpg`, previewState: 'ready' }),
}])) as Record<FirstFilmMediaKey, FirstFilmAsset> as FirstFilmAssets

describe('随包片子的项目内容', () => {
  const payload = buildFirstFilmContent(ASSETS, 'zh-CN', 1_700_000_000_000)
  const opened = loadTimeline(payload.timeline).timeline
  const pictures = opened.tracks.filter((track) => track.type === 'visual').flatMap((track) => track.clips)

  it('从头到尾 426 格：三段画面首尾相接、都静音，一条配乐铺满', () => {
    expect(FIRST_FILM_FRAMES).toBe(426)
    expect(computeTimelineDuration(opened)).toBe(426)
    expect(pictures.map((clip) => [clip.startFrame, clip.endFrame, clip.audio?.muted])).toEqual([[0, 152, true], [152, 274, true], [274, 426, true]])
    const audio = opened.tracks.find((track) => track.type === 'audio')!.clips
    expect(audio.map((clip) => [clip.startFrame, clip.endFrame, clip.audio?.muted ?? false])).toEqual([[0, 426, false]])
  })

  it('竖屏 9:16，画面铺满，不露黑边', () => {
    expect(opened.aspects).toEqual(['9:16'])
    expect(pictures.map((clip) => resolveClipFraming(clip, '9:16').fit)).toEqual(['cover', 'cover', 'cover'])
  })

  it('七句字：六句字幕加结尾大字，位置和大小照定义', () => {
    const lines = [...FIRST_FILM_CAPTIONS, FIRST_FILM_ENDING]
    expect(opened.textClips.map((clip) => [clip.id, clip.text, clip.startFrame, clip.endFrame, clip.style])).toEqual(
      lines.map((line) => [line.id, line.text['zh-CN'], line.startFrame, line.endFrame, line.style]))
    for (const [index, line] of lines.entries()) {
      expect(resolveOverlayTransform(opened.textClips[index], true)).toMatchObject({ position: line.position, scale: line.scale })
    }
  })

  it('画布上四张卡都有成品，三段画面都连着产品图', () => {
    const { nodes, edges } = payload.generationCanvas
    expect(new Set(nodes.map((node) => node.id))).toEqual(FIRST_FILM_NODE_IDS)
    for (const node of nodes) expect(node).toMatchObject({ status: 'success', categoryId: 'shots', result: { url: expect.stringMatching(/^nomi-local:\/\/asset\//) } })
    expect(edges.map((edge) => [edge.source, edge.target])).toEqual(FIRST_FILM_SHOTS.map((shot) => ['first-film-product', shot.nodeId]))
    expect(pictures.map((clip) => clip.sourceNodeId)).toEqual(FIRST_FILM_SHOTS.map((shot) => shot.nodeId))
  })

  it('项目内容里没有网址，也没有本机路径', () => {
    const saved = JSON.stringify(payload)
    expect(saved).not.toMatch(/https?:/)
    expect(saved).not.toMatch(/file:|\/Users\/|[A-Z]:\\\\/)
  })

  it('英文界面：名字、七句字都是英文，时间一格不差', () => {
    const english = loadTimeline(buildFirstFilmContent(ASSETS, 'en').timeline).timeline
    expect(english.textClips.map((clip) => clip.text).join('')).not.toMatch(/[一-龥]/)
    expect(english.textClips.map((clip) => [clip.startFrame, clip.endFrame])).toEqual(opened.textClips.map((clip) => [clip.startFrame, clip.endFrame]))
  })

  it('第一屏放的是同一条片子，只是从随包文件读', () => {
    // 走一遍存盘再读出来，两边都带上存盘时补齐的默认值。
    const shown = loadTimeline(saveTimeline(buildFirstFilmTimeline(BUNDLED_FIRST_FILM_ASSETS, 'zh-CN'), null)).timeline
    const strip = (timeline: typeof opened) => timeline.tracks.flatMap((track) => track.clips.map(({ url: _url, thumbnailUrl: _poster, ...clip }) => clip))
    expect(strip(shown)).toEqual(strip(opened))
    expect(shown.textClips).toEqual(opened.textClips)
    expect(shown.tracks.flatMap((track) => track.clips.map((clip) => clip.url)).every((url) => url?.startsWith('nomi-local://runtime/first-film/'))).toBe(true)
  })
})
