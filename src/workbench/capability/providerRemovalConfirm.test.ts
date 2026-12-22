import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bindConfirmDialogHost, type DialogRequest } from '../../design/confirmDialogStore'
import i18n from '../../i18n'
import { confirmProviderRemovalForAgent } from './providerRemovalConfirm'

const provider = { vendorKey: 'acme', vendorName: 'Acme Studio' }
const connection = { ...provider, target: 'connection', modelCount: 3, hasSavedKey: true, builtinBackWithKey: true }
const models = { ...provider, target: 'models', modelKeys: ['m1'], modelLabels: ['Dream 1'] }
const cards: DialogRequest[] = []
const originalLanguage = i18n.language

beforeEach(() => {
  expect(bindConfirmDialogHost(card => cards.push(card))).toEqual([])
})

afterEach(async () => {
  bindConfirmDialogHost(null)
  for (const card of cards.splice(0)) card.resolve(false)
  await i18n.changeLanguage(originalLanguage)
})

function show(payload: unknown) {
  const reply = confirmProviderRemovalForAgent(payload)
  expect(cards).toHaveLength(1)
  const card = cards.shift()!
  expect(card).toMatchObject({ kind: 'confirm', danger: true, tone: 'danger' })
  expect(card.message).toContain(provider.vendorName)
  return { card, reply }
}

describe.each(['zh-CN', 'en'])('provider removal in %s', locale => {
  const zh = locale === 'zh-CN'
  beforeEach(async () => { await i18n.changeLanguage(locale) })

  it.each([
    { hasSavedKey: true, builtinBackWithKey: true }, { hasSavedKey: true, builtinBackWithKey: false },
    { hasSavedKey: false, builtinBackWithKey: true }, { hasSavedKey: false, builtinBackWithKey: false },
  ])('distinguishes saved key $hasSavedKey and reconnect $builtinBackWithKey', async flags => {
    const { card, reply } = show({ ...connection, ...flags })
    expect(card.title).toMatch(zh ? /AI 助手.*删除整个连接/ : /AI assistant.*delete the entire connection/)
    expect(card.message).toContain(zh ? '全部 3 个模型' : 'all 3 models')
    if (flags.hasSavedKey) {
      expect(card.message).toMatch(zh ? /永久删除.*API 密钥.*无法恢复/ : /saved API key.*permanently deleted.*cannot be recovered/)
      expect(card.confirmLabel).toBe(i18n.t('runtime.capability.deleteConnectionAndKey', { lng: locale }))
    } else {
      expect(card.message).toContain(zh ? '没有保存 API 密钥' : 'No API key is saved')
      expect(card.message).not.toMatch(/无法恢复|cannot be recovered/)
      expect(card.confirmLabel).toBe(i18n.t('runtime.capability.deleteEntireConnection', { lng: locale }))
    }
    expect(card.message?.includes(zh ? '重新保存' : 'Saving a new API key')).toBe(flags.builtinBackWithKey)
    card.resolve(false)
    expect(await reply).toEqual({ confirmed: false })
  })

  it.each([0, 1])('describes a connection with %i models', async count => {
    const { card, reply } = show({ ...connection, modelCount: count })
    const description = count === 0 ? (zh ? '没有模型' : 'no models') : (zh ? '1 个模型' : 'its 1 model.')
    expect(card.message).toContain(description)
    card.resolve(false)
    expect(await reply).toEqual({ confirmed: false })
  })

  it.each([1, 3, 5, 7])('names up to five of the %i requested models and protects the connection and key', async count => {
    const modelKeys = Array.from({ length: count }, (_, i) => 'm' + (i + 1))
    const modelLabels = modelKeys.map((_, i) => 'Dream ' + (i + 1))
    const { card, reply } = show({ ...models, modelKeys, modelLabels })
    expect(card.title).toMatch(zh ? /AI 助手.*删除.*模型/ : /AI assistant.*delete.*model/)
    if (!zh) expect(card.message).toContain(count === 1 ? 'following model from' : 'following models from')
    expect(card.message).toContain(zh ? '连接和已保存的 API 密钥都不会改动' : 'connection and its saved API key will stay untouched')
    for (const label of modelLabels.slice(0, 5)) expect(card.message).toContain(label)
    expect(card.message).not.toContain('Dream 6')
    expect(card.message?.includes('…')).toBe(count > 5)
    expect(card.confirmLabel).toBe(i18n.t('runtime.capability.deleteModels', { lng: locale, count }))
    card.resolve(true)
    expect(await reply).toEqual({ confirmed: true })
  })
})

it('fails closed without opening a dialog for incomplete, ambiguous or unsafe payloads', async () => {
  for (const payload of [
    null, false, {}, [], provider, { ...connection, target: undefined }, { ...connection, target: 'provider' },
    { ...connection, vendorKey: ' ' }, { ...models, vendorName: '' }, { ...models, vendorName: 'A\u202eB' },
    { ...connection, modelCount: -1 }, { ...connection, modelCount: 1.5 }, { ...connection, modelCount: '3' },
    { ...connection, hasSavedKey: undefined }, { ...connection, builtinBackWithKey: 1 }, { ...connection, modelKeys: ['a'] },
    { ...models, modelKeys: [] }, { ...models, modelKeys: ['m1', 'm1'], modelLabels: ['One', 'One'] },
    { ...models, modelKeys: ['a\n'] }, { ...models, modelLabels: [] }, { ...models, modelLabels: [' '] },
    { ...models, modelLabels: ['one', 'two'] }, { ...models, confirmed: true }, { ...models, apiKey: 'secret' },
  ]) {
    const reply = confirmProviderRemovalForAgent(payload)
    expect(cards).toHaveLength(0)
    expect(await reply).toEqual({ confirmed: false })
  }
})
