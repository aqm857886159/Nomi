// 模拟 Pass 1 输出的 96×54 RGB24 原始帧（25fps：前 50 帧纯红，后 25 帧纯蓝 → 2 秒处 1 刀）。
function makeTwoShotRgbStream(): Buffer {
  const frameBytes = 96 * 54 * 3
  const red = Buffer.alloc(frameBytes)
  const blue = Buffer.alloc(frameBytes)
  for (let i = 0; i < frameBytes; i += 3) {
    red[i] = 210; red[i + 1] = 30; red[i + 2] = 30
    blue[i] = 30; blue[i + 1] = 60; blue[i + 2] = 220
  }
  return Buffer.concat([...Array.from({ length: 50 }, () => red), ...Array.from({ length: 25 }, () => blue)])
}
export const DETECT_STDOUT = makeTwoShotRgbStream()
export const DETECT_STDERR = Array.from({ length: 75 }, (_, i) => `[Parsed_showinfo_1 @ 0x100] n:   ${i} pts: ${i} pts_time:${i / 25} fmt:rgb24\n`).join('')
