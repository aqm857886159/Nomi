/** 剪点和素材窗口各自按整帧计。两端都用这两个已保存的长度决定如何补满，不另存一个会过期的速度。 */
export function slotPlayback(slotFrames: number, sourceFrames: number) {
  const missing = slotFrames - sourceFrames
  if (missing <= 0) return { playbackRate: 1, holdFrames: 0 }
  return missing * 10 <= slotFrames
    ? { playbackRate: sourceFrames / slotFrames, holdFrames: 0 }
    : { playbackRate: 1, holdFrames: missing }
}
