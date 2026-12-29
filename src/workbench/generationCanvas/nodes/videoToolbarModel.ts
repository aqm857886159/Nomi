/** 视频卡浮条、下拉项和播放器用同一组稳定标识，展示文案由各按钮自己翻译。 */
export const VIDEO_TOOL = {
  capture: 'capture-frame', first: 'capture-first', last: 'capture-last', current: 'capture-current',
  trim: 'trim', breakdown: 'break-down', cuts: 'shot-cuts', table: 'shot-table', depth: 'depth',
  duplicate: 'duplicate', freeze: 'toggle-frozen', fullscreen: 'fullscreen',
  download: 'download', provenance: 'provenance', playback: 'playback', seek: 'seek', volume: 'volume',
} as const

export type VideoToolId = typeof VIDEO_TOOL[keyof typeof VIDEO_TOOL]
