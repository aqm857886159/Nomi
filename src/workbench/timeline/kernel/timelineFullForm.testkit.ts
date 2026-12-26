import { newerClip } from './timelineNewerFile.testkit'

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
