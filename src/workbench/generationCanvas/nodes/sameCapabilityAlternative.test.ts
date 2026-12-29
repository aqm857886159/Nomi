// 「这个模型此刻上游用不了」→ 失败卡「换成〈同能力的另一个〉」挑谁（用户 10-06 拍板：不自动换，点一下才换）。
import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { pickRetiredSuccessor, pickSameCapabilityAlternative } from './sameCapabilityAlternative'

const option = (modelKey: string, vendor: string): ModelOption => ({ value: modelKey, label: `${vendor}/${modelKey}`, modelKey, vendor })
const editA = option('gpt-image-2', 'apimart')
const editB = option('nano-banana-2', 'kie')
const editSameKeyOtherVendor = option('gpt-image-2', 'kie')
const topaz = option('topaz/image-upscale', 'kie')
const recraft = option('recraft/crisp-upscale', 'kie')

describe('pickSameCapabilityAlternative', () => {
  it('取清单里第一个不是当前模型的（清单本来按偏好 / 健康排好）', () => {
    expect(pickSameCapabilityAlternative([editA, editB], { modelKey: 'gpt-image-2', vendorKey: 'apimart' })).toBe(editB)
  })

  it('同名模型换一家也算另一个（上游不可用是按供应商的）', () => {
    expect(pickSameCapabilityAlternative([editA, editSameKeyOtherVendor], { modelKey: 'gpt-image-2', vendorKey: 'apimart' })).toBe(editSameKeyOtherVendor)
  })

  it('普通改图不拿放大模型顶；放大只换放大', () => {
    expect(pickSameCapabilityAlternative([editA, topaz, editB], { modelKey: 'gpt-image-2', vendorKey: 'apimart' })).toBe(editB)
    expect(pickSameCapabilityAlternative([topaz, editA, recraft], { modelKey: 'topaz/image-upscale', vendorKey: 'kie' })).toBe(recraft)
  })

  it('同能力里没有另一个：返回 null（失败卡退回「换个模型」打开下拉）', () => {
    expect(pickSameCapabilityAlternative([editA, topaz], { modelKey: 'gpt-image-2', vendorKey: 'apimart' })).toBeNull()
    expect(pickSameCapabilityAlternative([], { modelKey: 'gpt-image-2', vendorKey: 'apimart' })).toBeNull()
  })
})

describe('pickRetiredSuccessor（「已下线」失败卡「换成 〈后继〉」换成谁）', () => {
  const nanoBanana21Ext = option('gemini-nano-banana-2.1-ext', 'apimart')
  const retiredNanoBanana = { modelKey: 'gemini-2.5-flash-image-preview', vendorKey: 'apimart' }

  it('正例：下架表写了后继、后继在清单里 → 就是它（不管清单排序）', () => {
    expect(pickRetiredSuccessor([editA, nanoBanana21Ext], retiredNanoBanana)).toBe(nanoBanana21Ext)
  })

  it('反例：后继不在清单里 → null（不拿同能力第一个去顶）', () => {
    expect(pickRetiredSuccessor([editA, editB], retiredNanoBanana)).toBeNull()
  })

  it('反例：同名后继但换了一家 → null（后继按供应商 + key 认）', () => {
    expect(pickRetiredSuccessor([option('gemini-nano-banana-2.1-ext', 'kie')], retiredNanoBanana)).toBeNull()
  })

  it('反例：下架了但没写后继（Imagen 4）/ 根本没下架 → null', () => {
    expect(pickRetiredSuccessor([editA, nanoBanana21Ext], { modelKey: 'imagen-4.0-apimart', vendorKey: 'apimart' })).toBeNull()
    expect(pickRetiredSuccessor([editA, nanoBanana21Ext], { modelKey: 'gpt-image-2', vendorKey: 'apimart' })).toBeNull()
  })
})
