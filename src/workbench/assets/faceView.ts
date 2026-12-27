// 小图里要认得出人：一张定妆图缩到 18px，整个人只剩一条；这里问系统脸在哪，小图只取那一块。
// 找脸用操作系统自带的（Mac 的 Vision、Windows 的 FaceAnalysis，经 Chromium 的 FaceDetector），不带模型、不出网。
// 没有这个能力（Linux）、没找到、图读不到：都当没有脸，小图照旧取上部。
import React from 'react'

export type FaceBox = { x: number; y: number; width: number; height: number }
type FaceDetectorLike = { detect(image: ImageBitmap): Promise<{ boundingBox: FaceBox }[]> }

/** 脸小于短边的这么多，人在图里站不到一半高：那是路过的人，不是这张图要认的人。 */
const SMALLEST_FACE = 1 / 16
/** 方格边长是脸的几倍：头发和下巴都留得下。 */
const ROOM_AROUND = 1.7

/** 取哪一块：定妆图常有好几张脸，用最大的；一样大就用排在前面的那张。返回 CSS object-view-box。 */
export function faceViewBox(faces: readonly FaceBox[], width: number, height: number): string | undefined {
  const short = Math.min(width, height)
  const largest = Math.max(0, ...faces.map(face => face.width))
  if (largest < short * SMALLEST_FACE) return undefined
  const face = faces.filter(item => item.width >= largest * 0.95).sort((a, b) => (a.x + a.y) - (b.x + b.y))[0]
  const side = Math.min(short, face.width * ROOM_AROUND)
  const clamp = (value: number, max: number) => Math.min(Math.max(0, value), max)
  const left = clamp(face.x + (face.width - side) / 2, width - side)
  const top = clamp(face.y + (face.height - side) / 2, height - side)
  const percent = (value: number, whole: number) => `${Number((value / whole * 100).toFixed(2))}%`
  return `inset(${percent(top, height)} ${percent(width - left - side, width)} ${percent(height - top - side, height)} ${percent(left, width)})`
}

async function findFace(url: string): Promise<string | undefined> {
  const Detector = (globalThis as { FaceDetector?: new (options: { fastMode: boolean; maxDetectedFaces: number }) => FaceDetectorLike }).FaceDetector
  if (!Detector) return undefined
  const bitmap = await createImageBitmap(await (await fetch(url)).blob())
  try {
    const faces = await new Detector({ fastMode: true, maxDetectedFaces: 10 }).detect(bitmap).catch(() => [])
    return faceViewBox(faces.map(face => face.boundingBox), bitmap.width, bitmap.height)
  } finally { bitmap.close() }
}

/** 问过的图。同一个地址的图不会变，一次打开只问一遍；图没读到的不记，下次再问。 */
const asked = new Map<string, Promise<string | undefined>>()
const answers = new Map<string, string | undefined>()

function ask(url: string): Promise<string | undefined> {
  const pending = asked.get(url) ?? findFace(url).then(view => { answers.set(url, view); return view }, () => { asked.delete(url); return undefined })
  asked.set(url, pending)
  return pending
}

/** 小方格取哪一块；`url` 不给就是这里不用找脸。 */
export function useFaceView(url: string | undefined): string | undefined {
  const [, redraw] = React.useReducer((count: number) => count + 1, 0)
  React.useEffect(() => {
    if (!url || answers.has(url)) return
    let gone = false
    void ask(url).then(view => { if (view && !gone) redraw() })
    return () => { gone = true }
  }, [url])
  return url ? answers.get(url) : undefined
}
