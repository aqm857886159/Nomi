import type { TFunction } from 'i18next'

/** 帧 → `0:03.40`。时间轴、预览条、属性栏写时间都用这一个写法；句子里只说到秒（`wholeSeconds`，`0:03`，只舍不入）。先算成整的百分之一秒再拆，59.999 秒进位到 `1:00.00`。 */
export function timelineTimecodePrecise(frame: number, fps: number, wholeSeconds = false): string {
  const hundredths = Math.round((Math.max(0, frame) / (fps > 0 ? fps : 30)) * 100)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${Math.floor(hundredths / 6000)}:${pad(Math.floor(hundredths / 100) % 60)}${wholeSeconds ? '' : `.${pad(hundredths % 100)}`}`
}

/** 多了还是少了多少，总带着正负号。 */
export const signedTimecode = (frames: number, fps: number): string => `${frames < 0 ? '−' : '+'}${timelineTimecodePrecise(Math.abs(frames), fps)}`

/** 松手落在第几秒、挪了多少、带几条字幕。写在手里那一段旁边、新开的那一行上、从外面拿进来的框上，都是这几句。 */
export const dropReading = (t: TFunction, fps: number, { start, moved, captions = 0, copy = false }: { start: number; moved?: number; captions?: number; copy?: boolean }): string[] => [
  t(copy ? 'timelineEditor.track.copyAt' : 'timelineEditor.track.placeAt', { timecode: timelineTimecodePrecise(start, fps) }),
  ...(moved === undefined ? [] : [signedTimecode(moved, fps)]),
  ...(captions > 0 ? [t('timelineEditor.track.withCaptions', { count: captions })] : []),
]

/** `0:00.50`、`0.5`、`1:02` → 帧数；认不出给 null。 */
export function parseTimelineTimecode(text: string, fps: number): number | null {
  const parts = /^\s*(?:(\d+):)?(\d+(?:\.\d*)?|\.\d+)\s*$/.exec(text)
  return parts ? Math.round((Number(parts[1] ?? 0) * 60 + Number(parts[2])) * (fps > 0 ? fps : 30)) : null
}

/** 帧长 → 秒数字符串（不带单位，调用方自己拼 i18n 的「秒」）。 */
export function timelineSeconds(frames: number, fps: number, digits = 2): string {
  const safeFps = fps > 0 ? fps : 30
  return (Math.abs(frames) / safeFps).toFixed(digits)
}
