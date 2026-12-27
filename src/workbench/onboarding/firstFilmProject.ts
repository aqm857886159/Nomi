// 随包片子「冬禾护手霜」：照 electron/shared/firstFilm.ts 摆出画布和时间轴。
// 建项目时用的是写进项目的素材地址；第一屏还没有项目，用随包文件的地址，摆法是同一套。
import {
  FIRST_FILM_ASPECT, FIRST_FILM_CAPTIONS, FIRST_FILM_ENDING, FIRST_FILM_FRAMES, FIRST_FILM_MEDIA, FIRST_FILM_MEDIA_KEYS,
  FIRST_FILM_PRODUCT_NODE, FIRST_FILM_SHOTS, firstFilmResultId, firstFilmRuntimeUrl,
  type FirstFilmAsset, type FirstFilmAssets, type FirstFilmLocale, type FirstFilmMediaKey,
} from '../../../electron/shared/firstFilm'
import { connectNodes, createGenerationNode } from '../generationCanvas/model/graphOps'
import { buildClipFromGenerationNode } from '../generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { nodeRunOutcomePatch } from '../generationCanvas/store/nodeRunOutcome'
import type { WorkbenchProjectPayload } from '../project/projectRecordSchema'
import { editTimeline } from '../timeline/kernel/timelineKernel'
import { createDefaultTimeline, saveTimeline, type KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../timeline/timelineTypes'

export const FIRST_FILM_CLIP_IDS = FIRST_FILM_SHOTS.map((_, index) => `first-film-clip-${index + 1}`)
export const FIRST_FILM_MUSIC_CLIP_ID = 'first-film-music'
const MUSIC_SOURCE_ID = 'first-film-music-source'
const COLUMN = 520

/** 随包文件的地址：第一屏放片子用，不进项目文件。 */
export const BUNDLED_FIRST_FILM_ASSETS: FirstFilmAssets = Object.fromEntries(
  FIRST_FILM_MEDIA_KEYS.map((key) => [key, { url: firstFilmRuntimeUrl(FIRST_FILM_MEDIA[key].file) }]),
) as Record<FirstFilmMediaKey, FirstFilmAsset>

function filmNode(
  card: { nodeId: string; title: Record<FirstFilmLocale, string>; prompt: Record<FirstFilmLocale, string> },
  media: 'product' | 'shot1' | 'shot2' | 'shot3',
  column: number,
  assets: FirstFilmAssets,
  locale: FirstFilmLocale,
  createdAt: number,
): GenerationCanvasNode {
  const facts = FIRST_FILM_MEDIA[media]
  const kind = media === 'product' ? 'image' : 'video'
  const node = { ...createGenerationNode({
    id: card.nodeId, kind, title: card.title[locale], prompt: card.prompt[locale], x: 120 + column * COLUMN, y: 120,
  }), categoryId: 'shots' }
  const result: GenerationNodeResult = {
    id: firstFilmResultId(card.nodeId), type: kind, ...assets[media], createdAt,
    ...('seconds' in facts ? { durationSeconds: facts.seconds } : {}),
  }
  return { ...node, ...nodeRunOutcomePatch(node, { kind: 'result', result, mediaDimensions: { width: facts.width, height: facts.height } }) }
}

function musicClip(url: string, fps: number): TimelineClip {
  const frameCount = Math.round(FIRST_FILM_MEDIA.music.seconds * fps)
  return {
    id: FIRST_FILM_MUSIC_CLIP_ID, type: 'audio', sourceNodeId: MUSIC_SOURCE_ID, label: '', url,
    startFrame: 0, endFrame: frameCount, frameCount, offsetStartFrame: 0, offsetEndFrame: 0,
  }
}

function filmTimeline(shotNodes: readonly GenerationCanvasNode[], musicUrl: string, locale: FirstFilmLocale): KernelTimeline {
  const empty = createDefaultTimeline()
  const { fps } = empty
  let startFrame = 0
  const shots = shotNodes.map((node, index) => {
    const built = buildClipFromGenerationNode(node, { fps })
    if (!built) throw new Error(`first film shot has no media: ${node.id}`)
    const { frames, media } = FIRST_FILM_SHOTS[index]
    const clip: TimelineClip = {
      ...built, id: FIRST_FILM_CLIP_IDS[index], endFrame: frames, offsetEndFrame: built.frameCount - frames,
      sourceAspectRatio: FIRST_FILM_MEDIA[media].width / FIRST_FILM_MEDIA[media].height,
      audio: { muted: true },
    }
    const placement = { clip, startFrame }
    startFrame += frames
    return placement
  })
  const music = musicClip(musicUrl, fps)
  const edited = editTimeline(empty, [
    { kind: 'aspect', aspectRatio: FIRST_FILM_ASPECT, authority: 'explicit' },
    { kind: 'place', whenOccupied: 'refuse', clips: [
      ...shots,
      { clip: { ...music, label: FIRST_FILM_MEDIA.music.name[locale], endFrame: FIRST_FILM_FRAMES, offsetEndFrame: music.frameCount - FIRST_FILM_FRAMES }, startFrame: 0 },
    ] },
    ...[...FIRST_FILM_CAPTIONS, FIRST_FILM_ENDING].map(({ text, ...line }) => ({ kind: 'text' as const, action: 'add' as const, ...line, text: text[locale] })),
  ])
  if (!edited.ok) throw new Error(`first film timeline refused: ${edited.diagnostics[0]?.message}`)
  return edited.timeline
}

function filmNodes(assets: FirstFilmAssets, locale: FirstFilmLocale, createdAt: number): { product: GenerationCanvasNode; shots: GenerationCanvasNode[] } {
  return {
    product: filmNode(FIRST_FILM_PRODUCT_NODE, 'product', 0, assets, locale, createdAt),
    shots: FIRST_FILM_SHOTS.map((shot, index) => filmNode(shot, shot.media, index + 1, assets, locale, createdAt)),
  }
}

/** 只要片子本身：第一屏还没建项目，直接放随包文件。 */
export function buildFirstFilmTimeline(assets: FirstFilmAssets, locale: FirstFilmLocale): KernelTimeline {
  return filmTimeline(filmNodes(assets, locale, 0).shots, assets.music.url, locale)
}

/** 他项目里的那一份：产品图连着三段画面，时间轴上排好、配好乐、上好字。 */
export function buildFirstFilmContent(
  assets: FirstFilmAssets, locale: FirstFilmLocale, createdAt = Date.now(),
): Pick<WorkbenchProjectPayload, 'generationCanvas' | 'timeline'> {
  const { product, shots } = filmNodes(assets, locale, createdAt)
  const edges = shots.reduce<GenerationCanvasEdge[]>((lines, shot) => connectNodes(lines, product.id, shot.id), [])
  return {
    generationCanvas: { nodes: [product, ...shots], edges, selectedNodeIds: [], groups: [] },
    timeline: saveTimeline(filmTimeline(shots, assets.music.url, locale), null),
  }
}
