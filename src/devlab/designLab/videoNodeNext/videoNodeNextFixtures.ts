// 样张媒体唯一入口：仓库真实视频及从该视频抽出的缩略图；只渲染，不持久化。
export const VIDEO = new URL('../../../../tests/ux/fixtures/real-shot-640x360.mp4', import.meta.url).href
/** 一直响着测试音的视频（2 秒，波形是满的）和一段旁白：看波形用，上面那条真实镜头没有声轨。 */
// 两段都随实验室内联。预览服务给出的 HTTP 地址会等主进程保存，实验室没有这一步。
export const VOICED_VIDEO = new URL('../../../../tests/ux/fixtures/fixture-video.mp4?inline', import.meta.url).href
export const VOICE = new URL('../../../../tests/ux/fixtures/real-narration.mp3?inline', import.meta.url).href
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
