// 「哪一张参考图认不回原件」只有这一份说法：报错带的是这张图的指纹和文件名兜底，不是「第几项」、也不是地址。
// 参考栏上的号和名字在显示时按指纹现算（删过、换过顺序也不过期）；「去掉这张」按同一个指纹认人。
import { withoutCanvasView } from './canvas/canvasReferenceUrl'
import { matchNomiErrorCode, nomiErrorParams, tagNomiError } from './nomiErrorCodes'

/** 文件名当名字：取地址最后一段，解码、去扩展名。内联字节没有名字。 */
export function nameFromUrl(url: string): string {
  if (url.startsWith('data:')) return ''
  try {
    const last = decodeURIComponent(new URL(url, 'http://x').pathname.split('/').filter(Boolean).pop() ?? '')
    // 画布小图叫「X.preview.jpg」：人认得的名字是 X，参考栏和两道门的那句话用同一个。
    return last.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/\.preview$/i, '')
  } catch {
    return ''
  }
}

/** 这张图的指纹：同一张图的原地址和画布缩小视图地址是同一个。 */
export function referencePictureRef(address: string): string {
  const value = withoutCanvasView(address.trim())
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function referenceFailure(input: {
  address: string
  message: (name: string) => string
  /** 抛错那一刻认得出的名字（不带号）；认不出用文件名。 */
  name?: string
  /** 哪张卡要发：显示时按这张卡的参考栏现算号和名字。 */
  nodeId?: string
  ambiguous?: boolean
}): Error {
  // 小图自己的文件名尾巴（.preview）不是名字的一部分。
  const name = input.name || nameFromUrl(input.address)
  return new Error(tagNomiError('asset-invalid', input.message(name), {
    ref: referencePictureRef(input.address),
    name,
    ...(input.nodeId ? { node: input.nodeId } : {}),
    ...(input.ambiguous ? { ambiguous: 'true' } : {}),
  }))
}

/** 这句失败点名了哪一张（有指纹才给得出「去掉这张」）。 */
export function failedReferenceRef(message: string): string | null {
  return matchNomiErrorCode(message) === 'asset-invalid' ? nomiErrorParams(message).ref || null : null
}
