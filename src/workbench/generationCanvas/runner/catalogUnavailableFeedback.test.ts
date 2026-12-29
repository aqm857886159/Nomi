import { describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import { resolveExecutableNodeFromCatalog } from './catalogTaskResolve'
import { classifyGenerationError } from '../../observability/classifyError'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

describe('unavailable catalog model feedback', () => {
  it.each(['供应商已断开', 'Provider disconnected', 'Fournisseur déconnecté'])('machine code survives translated wording: %s', message => {
    expect(classifyGenerationError(`NOMI_ERR::model-config:: ${message}`).kind).toBe('model-config')
  })
  it('does not classify an arbitrary message quoting a fragment of an old error', () => {
    expect(classifyGenerationError('日志引用：已断开，且该节点未记录模型。不是原始错误').kind).not.toBe('model-config')
  })
  it.each(['image', 'video'] as const)('%s unavailable source directs to model settings', async kind => {
    const node: GenerationCanvasNode = { id: 'test', title: 'Test', position: { x: 0, y: 0 }, kind, meta: { modelVendor: 'disconnected', modelKey: 'unavailable' } }
    const error = await resolveExecutableNodeFromCatalog(node, { listCatalogVendors: async () => [], listCatalogModels: async () => [] }).catch(e => e)
    expect(error).toBeInstanceOf(Error)
    expect(classifyGenerationError(error.message).kind).toBe('model-disabled')
  })
  it.each([
    ['供应商那一行还在', [{ key: 'vendor-zz-9', name: 'Alpha Relay', enabled: false }]],
    ['供应商那一行删掉了', []],
  ])('停下那句话里没有供应商编号和模型 id：%s', async (_, vendors) => {
    const node: GenerationCanvasNode = { id: 'test', title: 'Test', position: { x: 0, y: 0 }, kind: 'image', meta: { modelVendor: 'vendor-zz-9', modelKey: 'model-zz-9' } }
    const error = await resolveExecutableNodeFromCatalog(node, { listCatalogVendors: async () => vendors as never, listCatalogModels: async () => [] }).catch(e => e)
    expect(decodeURIComponent(error.message)).not.toMatch(/vendor-zz-9|model-zz-9/)
  })
  const relay = { key: 'relay', name: 'Alpha Relay', enabled: true, authType: 'bearer', hasApiKey: true }
  const film = { vendorKey: 'relay', modelKey: 'film', labelZh: '动影', kind: 'video', enabled: true, availability: { usable: false, reason: 'credential_missing' } }
  it.each([
    ['家停用了', [{ ...relay, enabled: false }], [film], 'modelDisabled', 'Alpha Relay', undefined],
    ['没连上', [{ ...relay, hasApiKey: false }], [film], 'apiKeyMissing', 'Alpha Relay', undefined],
    ['型号停用了', [relay], [{ ...film, enabled: false }], 'modelDisabled', '动影', undefined],
    ['型号被名单停住', [relay], [{ ...film, availability: { usable: false, reason: 'model_paused' } }], 'modelPaused', '动影', undefined],
    ['家删掉了，节点没存过名字', [], [film], 'modelDisabled', '', 'removedProvider'],
    ['家删掉了，节点存过名字', [], [film], 'modelDisabled', '动影', 'removed', '动影'],
  ])('停下的卡片说清是谁怎么了：%s', async (_, vendors, models, key, subject, context, saved?) => {
    const node: GenerationCanvasNode = { id: 'test', title: 'Test', position: { x: 0, y: 0 }, kind: 'video', meta: { modelVendor: 'relay', modelKey: 'film', ...(saved && { modelLabel: saved }) } }
    const card = async (locale: string) => {
      await i18n.changeLanguage(locale)
      const error = await resolveExecutableNodeFromCatalog(node, { listCatalogVendors: async () => vendors as never, listCatalogModels: async () => models as never }).catch(e => e)
      return classifyGenerationError(error.message).reason
    }
    try {
      for (const locale of ['zh-CN', 'en']) {
        const shown = await card(locale)
        expect(shown).toBe(i18n.t(`generationCommon.observability.error.${key as 'modelDisabled'}.reason`, { subject, context }))
        expect(shown).toContain(subject)
        expect(shown).not.toMatch(/relay|\bfilm\b/)
      }
    } finally { await i18n.changeLanguage('zh-CN') }
  })
  it('停住的模型给「换个模型」，不给原样重试；同名的别家还能用时不拦', async () => {
    const node: GenerationCanvasNode = { id: 'test', title: 'Test', position: { x: 0, y: 0 }, kind: 'video', meta: { modelVendor: 'relay', modelKey: 'film' } }
    const run = (vendorKey: string) => resolveExecutableNodeFromCatalog({ ...node, meta: { modelVendor: vendorKey, modelKey: 'film' } }, {
      listCatalogVendors: async () => [relay, { ...relay, key: 'other' }] as never,
      listCatalogModels: async () => [
        { ...film, availability: { usable: false, reason: 'model_paused' } },
        { ...film, vendorKey: 'other', availability: { usable: true } },
      ] as never,
    })
    const report = classifyGenerationError((await run('relay').catch((e: unknown) => e) as Error).message)
    expect({ kind: report.kind, primary: report.primary, secondary: report.secondary }).toEqual({ kind: 'model-paused', primary: 'switch-model', secondary: null })
    expect((await run('other')).meta).toMatchObject({ modelVendor: 'other', modelKey: 'film' })
  })
  it('missing recorded model directs to settings too', async () => {
    const node: GenerationCanvasNode = { id: 'test', title: 'Test', position: { x: 0, y: 0 }, kind: 'image', meta: { modelVendor: 'disconnected' } }
    const error = await resolveExecutableNodeFromCatalog(node, { listCatalogVendors: async () => [] }).catch(e => e)
    expect(classifyGenerationError(error.message).kind).toBe('model-disabled')
  })
  it.each([
    '当前没有已连接的供应商提供「Example」模型。请重新连接原供应商，或在该节点上改选一个已连接供应商的模型。',
    '供应商「example」已断开，且该节点未记录模型。请重新连接，或在该节点上改选已连接供应商的模型。',
  ])('persisted pre-signature failure keeps the same recovery: %s', message => {
    expect(classifyGenerationError(message).kind).toBe('model-config')
  })
})
