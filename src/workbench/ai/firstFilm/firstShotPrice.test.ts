// 开户那张卡上的价：一把钥匙都没填的新装机也问得到，和发送键、花钱确认是同一个报价函数。
import { expect, it } from 'vitest'
import { quoteFinalRequest } from '../../../../electron/ai/onboarding/vendorPricePreview'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import { createGenerationNode } from '../../generationCanvas/model/graphOps'
import { canvasConnectShot } from '../../../ui/onboarding/apimartCanvasConnectShot'
import { printableQuote, publicEstimateCny } from '../../generationCanvas/spend/sendCostFormat'
import { FIRST_SHOT_PRICE, FIRST_SHOT_SECONDS } from './firstShotPrice'

// The default-before/after-connect regression spans the real catalog write in catalogSnapshotProjection.test.ts.
const freshInstall = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-27T00:00:00Z').state

it('没填过钥匙：便宜那档 480p、5 秒，报得出一个数，写出来是 ¥0.61', () => {
  const quote = quoteFinalRequest(FIRST_SHOT_PRICE[0].request!, freshInstall)
  expect(quote).toMatchObject({ kind: 'estimate', unit: 'usd' })
  expect(quote).toHaveProperty('usd', expect.closeTo(0.0181512 * FIRST_SHOT_SECONDS, 6))
  expect(publicEstimateCny(printableQuote(quote)!, 'zh-CN')).toBe('¥0.61')
})

it.each([{}, { duration: 5 }, { modelVendor: 'apimart--mini', duration: 5 }])('固定时长的画布卡用模型产出，不沿用旧草稿 %j', (previous) => {
  const node = createGenerationNode({ id: 'fixed', kind: 'video', prompt: '海边' })
  node.meta = { modelVendor: 'apimart', modelKey: 'veo3.1-fast', ...previous }
  const shot = canvasConnectShot(node, { nodes: [node], edges: [] })!
  expect(shot.seconds).toBe(8)
  expect(shot.price.request).not.toBeNull()
  const payload = shot.price.request!
  if (payload.vendorKey === 'apimart--mini') {
    // 已删掉的副连接不能借主连接报数。登记后才按它自己的映射询价。
    expect(quoteFinalRequest(payload, freshInstall)).toBeNull()
    const catalog = structuredClone(freshInstall)
    const seed = catalog.vendors.find(v => v.key === 'apimart')!
    const row = catalog.models.find(m => m.vendorKey === seed.key && m.modelKey === 'veo3.1-fast')!
    const mapping = catalog.mappings.find(m => m.vendorKey === seed.key && m.modelKey === row.modelKey && m.taskKind === payload.request.kind)!
    catalog.vendors.push({ ...seed, key: payload.vendorKey })
    catalog.models.push({ ...row, vendorKey: payload.vendorKey })
    catalog.mappings.push({ ...mapping, vendorKey: payload.vendorKey, id: 'second-veo' })
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'estimate' })
  } else expect(quoteFinalRequest(payload, freshInstall)).toMatchObject({ kind: 'estimate' })
})

it.each([
  ['image', 'gpt-image-2', { archetype: { id: 'gpt-image-2', modeId: 't2i' }, resolution: '4K', aspect_ratio: '16:9' }, 0.022],
  ['video', 'doubao-seedance-2.0', { archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'mini' }, resolution: '480p', duration: 8 }, 0.0181512 * 8],
] as const)('未连 Key：%s 按原卡模型与参数读本地价，原话不进报价请求', (kind, modelKey, params, usd) => {
  const node = createGenerationNode({ id: 'card', kind, prompt: '留在本机的这句话' })
  node.meta = { modelVendor: 'apimart', modelKey, ...params }
  const shot = canvasConnectShot(node, { nodes: [node], edges: [] })!
  expect(shot).toMatchObject({ kind, prompt: node.prompt })
  if (kind === 'video') expect(shot.seconds).toBe(8)
  const request = shot.price.request!
  expect(request.request.prompt).toBe('')
  expect(JSON.stringify(request)).not.toContain(node.prompt)
  expect(quoteFinalRequest(request, freshInstall)).toMatchObject({ kind: 'estimate', unit: 'usd', usd: expect.closeTo(usd, 6) })
})

it('没选模型、选的是别家或只有旧成片时长：不借用样片或成片的数字', () => {
  const node = createGenerationNode({ id: 'blank', kind: 'video', prompt: '  ' })
  for (const meta of [{ videoDuration: 20 }, { modelVendor: 'fal', modelKey: 'other', duration: 10 }]) {
    node.meta = meta
    const shot = canvasConnectShot(node, { nodes: [node], edges: [] })!
    expect(shot.seconds).toBe(meta.duration)
    expect(shot.price.request).toBeNull()
    expect(shot.prompt).toBe('')
  }
})
