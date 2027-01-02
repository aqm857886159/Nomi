// 样张媒体唯一入口：仓库真实视频及从该视频抽出的缩略图；只渲染，不持久化。
import { FIRST_FILM_STILLS, firstFilmRuntimeUrl } from '../../../../electron/shared/firstFilm'

export const VIDEO = new URL('../../../../tests/ux/fixtures/real-shot-640x360.mp4', import.meta.url).href
/** 一直响着测试音的视频（2 秒，波形是满的）和一段旁白：看波形用，上面那条真实镜头没有声轨。 */
export const VOICED_VIDEO = new URL('../../../../tests/ux/fixtures/fixture-video.mp4', import.meta.url).href
export const VOICE = new URL('../../../../tests/ux/fixtures/real-narration.mp3', import.meta.url).href
export const THUMBS = [
  new URL('./assets/clip-01.jpg', import.meta.url).href,
  new URL('./assets/clip-02.jpg', import.meta.url).href,
  new URL('./assets/clip-03.jpg', import.meta.url).href,
  new URL('./assets/clip-04.jpg', import.meta.url).href,
  new URL('./assets/clip-05.jpg', import.meta.url).href,
  new URL('./assets/clip-06.jpg', import.meta.url).href,
  new URL('./assets/clip-07.jpg', import.meta.url).href,
  new URL('./assets/clip-08.jpg', import.meta.url).href,
]
/** 真实长宽一致的样张静帧：横图 480×270（16:9），竖图取仓库既有首片素材（258×448 与 496×864）。 */
export const LANDSCAPE_STILLS = [
  new URL('./fixtures/seg1.jpg', import.meta.url).href,
  new URL('./fixtures/seg2.jpg', import.meta.url).href,
  new URL('./fixtures/seg3.jpg', import.meta.url).href,
] as const
// 软件自带的图走产品同一个地址函数；样张那次打包把它换成真文件（tests/ux/design-lab/labBundle.mjs），这里不再手写路径。
export const PORTRAIT_STILLS = {
  still1: firstFilmRuntimeUrl(FIRST_FILM_STILLS.shots[0]),
  still2: firstFilmRuntimeUrl(FIRST_FILM_STILLS.shots[1]),
  still3: firstFilmRuntimeUrl(FIRST_FILM_STILLS.shots[2]),
  ending: firstFilmRuntimeUrl(FIRST_FILM_STILLS.ending),
} as const

export type EditSegment = { start: number; end: number }
export type EditOutput = EditSegment & { id: number; type: 'image' | 'video'; image: string }
export const EDIT_SEGMENTS: EditSegment[] = [{ start: 0, end: 1.3 }, { start: 1.3, end: 3.1 }, { start: 3.1, end: 5 }]
export const thumbAtSeconds = (seconds: number): string => THUMBS[Math.min(7, Math.floor(seconds / 5 * 8))] ?? THUMBS[0]!
export const seedEditOutputs = (segments: EditSegment[], type: EditOutput['type']): EditOutput[] =>
  segments.map((segment, id) => ({ ...segment, id, type, image: thumbAtSeconds(segment.start) }))
