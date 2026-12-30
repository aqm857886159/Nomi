/** 听出来的一句。`words` = 每个词的时间；云端有的稿子没有。单位是素材里的秒。 */
export type HeardSegment = { start: number; end: number; text: string; words?: { start: number; end: number; text: string }[] };

/** 听一份素材的回话：助手读稿和剪辑页「自动字幕」认同一份。没人说话 = 听完了、一句没有。 */
export type ListenResult =
  | { state: "heard"; segments: HeardSegment[] }
  | { state: "listening"; secondsLeft: number; detail?: string }
  | { state: "needs_download"; megabytes: number; minutes: number }
  | { state: "paused" }
  | { state: "failed"; reason: string };
