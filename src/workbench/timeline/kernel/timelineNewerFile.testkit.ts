// 手写，形状出自「轨道条数不限」方案 A 节：比这一版新的 Nomi 存下来的时间轴。没有哪个版本真的写过这份文件。
// 这一版看不到的东西各放一样：第 4 条轨（没有旧 type）、整轨静音和隐藏、主轨里的图片、片段和字幕上的新字段、
// 没见过的清晰度 / 字幕样式 / 转场、读不出来的一条字幕、顶层新字段。轨的次序是视频在图片前面，版本号 2。
// 第 4 条轨上的编号正好是这一版切开、复制、重号改名时会取的 -split、-copy、~2。

export const newerClip = (id: string, type: string, startFrame: number, endFrame: number, extra: object = {}) => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame,
  offsetStartFrame: 0, offsetEndFrame: 0, url: `nomi-local://asset/project/assets/${id}`, ...extra,
})

export const newerTimeline = () => ({
  version: 2,
  fps: 30,
  aspect: '16:9',
  aspectAuthority: 'explicit',
  resolution: '2160p',
  quality: 'standard',
  scale: 1,
  playheadFrame: 0,
  markers: [{ id: 'mark-1', frame: 45, label: '转折' }],
  tracks: [
    { id: 'videoTrack', kind: 'visual', type: 'video', label: '主画面', clips: [
      newerClip('shot-1', 'video', 0, 60),
      newerClip('shot-2', 'video', 60, 120, { blend: { mode: 'screen', maskUrl: 'nomi-local://asset/project/assets/mask' } }),
      newerClip('still-on-main', 'image', 120, 150),
      newerClip('shot-3', 'video', 150, 210, { audio: { gainDb: -6, muted: false, fadeInFrames: 0, fadeOutFrames: 0, ducking: true } }),
      newerClip('shot-4', 'video', 210, 270),
    ] },
    { id: 'imageTrack', kind: 'visual', type: 'image', label: '图片轨', hidden: true, clips: [newerClip('backdrop', 'image', 0, 270)] },
    { id: 'trk_9f2c', kind: 'audio', label: '配乐', muted: true, clips: [
      newerClip('shot-1-split', 'audio', 0, 90),
      newerClip('shot-1-copy', 'audio', 90, 180),
      newerClip('line-1~2', 'audio', 180, 270),
    ] },
    { id: 'audioTrack', kind: 'audio', type: 'audio', label: '音频轨', muted: true, clips: [newerClip('voice', 'audio', 150, 200)] },
  ],
  textClips: [
    { id: 'line-1', text: '第一句', style: 'caption', startFrame: 0, endFrame: 50 },
    { ref: 'title-card-7', startFrame: 50, endFrame: 60 },
    { id: 'line-2', text: '第二句', style: 'karaoke', startFrame: 60, endFrame: 110, outline: { width: 2 } },
  ],
  transitions: [
    { fromClipId: 'shot-1', toClipId: 'shot-2', type: 'dissolve', durationFrames: 6, easing: 'soft' },
    { fromClipId: 'shot-2', toClipId: 'shot-3', type: 'glitch', seed: 7 },
    { fromClipId: 'shot-3', toClipId: 'shot-4', type: 'fade', durationFrames: 4 },
  ],
})

const framing = (fit: 'contain' | 'cover', scale: number) => ({ fit, scale, offsetX: 0, offsetY: 0.1 })

/**
 * 存盘格式 1 里能写的字段全用上的一份，手写，照 Nomi#329 定的格式。几条线以后都拿它当样例，加字段就加在这里。
 * 这一版还没用到的也放进来了，存回去要原样在：片段的拍点（beats）、「放在主画面行」的图片（trackId）、叠在上面的第二条画面轨。
 */
export const fullTimeline = () => ({
  version: 1,
  fps: 30,
  aspect: '9:16',
  otherAspects: ['16:9', '1:1'],
  viewAspect: '16:9',
  aspectAuthority: 'explicit',
  resolution: '1080p',
  quality: 'standard',
  scale: 1,
  playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [
      // 几种画幅共用一份：老字段里照抄一份，老版本才看得到。
      newerClip('still', 'image', 120, 150, { framing: framing('cover', 1.2), framingIn: { every: framing('cover', 1.2) }, trackId: 'videoTrack' }),
    ] },
    { id: 'videoTrack', type: 'video', label: '视频轨', clips: [
      newerClip('shot-1', 'video', 0, 60, { framing: framing('contain', 1.5), framingIn: { '16:9': framing('cover', 1) }, beats: { added: [12], removed: [40] } }),
      newerClip('shot-2', 'video', 60, 120),
    ] },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [newerClip('music', 'audio', 0, 150)] },
    { id: 'videoTrack-2', type: 'video', label: '视频轨 2', clips: [newerClip('overlay', 'video', 10, 40)] },
  ],
  textClips: [{ id: 'line-1', text: '第一句', style: 'caption', startFrame: 0, endFrame: 50 }],
  transitions: [{ fromClipId: 'shot-1', toClipId: 'shot-2', type: 'dissolve', durationFrames: 6 }],
})
