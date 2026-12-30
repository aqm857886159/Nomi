// 样张媒体唯一入口：仓库真实视频及从该视频抽出的缩略图；只渲染，不持久化。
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
export const PORTRAIT_STILLS = {
  still1: new URL('../../../../resources/first-film/still-1.jpg', import.meta.url).href,
  still2: new URL('../../../../resources/first-film/still-2.jpg', import.meta.url).href,
  still3: new URL('../../../../resources/first-film/still-3.jpg', import.meta.url).href,
  ending: new URL('../../../../resources/first-film/ending.jpg', import.meta.url).href,
} as const
