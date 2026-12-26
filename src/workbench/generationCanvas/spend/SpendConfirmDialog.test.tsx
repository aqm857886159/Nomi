// @vitest-environment jsdom
import * as catalog from '../../../config/modelCatalogCache'
import i18n from '../../../i18n'
import React, { act } from 'react'
import { MantineProvider } from '@mantine/core'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { confirmGenerationGateForAgent } from '../../capability/generationGateConfirm'
import { SpendConfirmDialog } from './SpendConfirmDialog'
import { confirmGenerationResend, generationBatchCopy, useSpendConfirmStore } from './spendConfirm'
import { sendCostRoughPrinted } from './sendCostFormat'
import { sumPricesByUnit } from '../../../../electron/shared/contracts/vendorPriceTotals'

it.each([
  ['zh-CN', '取消', 'single'],
  ['en', 'Cancel', 'single'],
  ['zh-CN', '取消', 'batch'],
  ['en', 'Cancel', 'batch'],
] as const)('UX-B4 %s · %s declines the pending %s generation and leaves the next decision open', async (locale, label, kind) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const previous = i18n.language
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    await i18n.changeLanguage(locale)
    const shots = [1, 2].map(index => ({
      shotId: String(index), index, sceneOneLiner: `Shot ${index}`, providerModelText: 'Model',
      durationSeconds: 5, price: { known: false } as const, degradations: [],
    }))
    const payload = kind === 'batch' ? { shots: { shots } } : {}
    const first = confirmGenerationGateForAgent({ ...payload, challengeId: 'first' })
    const next = confirmGenerationGateForAgent({ ...payload, challengeId: 'next' })
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    const cancel = container.querySelector<HTMLButtonElement>(kind === 'batch'
      ? '[data-production-action="ignore"]' : '[data-spend-confirm-action="cancel"]')
    expect(cancel?.textContent).toBe(label)
    await act(() => cancel!.click())
    await expect(first).resolves.toEqual({ confirmed: false, challengeId: 'first' })
    const confirm = container.querySelector<HTMLButtonElement>(kind === 'batch'
      ? '[data-production-action="confirm"]' : '[data-spend-confirm-action="confirm"]')
    await act(() => confirm!.click())
    await expect(next).resolves.toEqual({ confirmed: true, challengeId: 'next' })
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) useSpendConfirmStore.getState().resolvePending(false)
    await i18n.changeLanguage(previous)
    vi.unstubAllGlobals()
  }
})

it('G1: the real spend shell preserves the two risk lines and explicit decision buttons', async () => {
 const decision=confirmGenerationResend({kind:'image',resultUnknown:true})
 const server=useSpendConfirmStore.getInitialState(),saved=server.pending
 server.pending=useSpendConfirmStore.getState().pending
 try {
  const html=renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
  expect(html).toContain('whitespace-pre-line');expect(html).toContain(i18n.t('generationCommon.spend.resend.unknown'))
  expect(html).toContain('data-spend-confirm-action="cancel"');expect(html).toContain('data-spend-confirm-action="confirm"')
 } finally { server.pending=saved;useSpendConfirmStore.getState().resolvePending(false);await decision }
})
it.each(['zh-CN', 'en'] as const)('#189 (%s): unretrieved resend copy tells the creator the old order can still be retrieved', async (locale) => {
 const previous=i18n.language
 await i18n.changeLanguage(locale)
 const decision=confirmGenerationResend({kind:'image',resultUnknown:true,unretrieved:true})
 const server=useSpendConfirmStore.getInitialState(),saved=server.pending
 server.pending=useSpendConfirmStore.getState().pending
 try {
  const expected=i18n.t('generationCommon.spend.resend.unretrieved')
  expect(expected.split('\n')).toHaveLength(2)
  const html=renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
  const text=new DOMParser().parseFromString(html,'text/html').body.textContent??''
  expect(html).toContain('whitespace-pre-line')
  expect(text).toContain(expected)
  expect(text).not.toContain(i18n.t('generationCommon.spend.resend.unknown'))
  expect(html).toContain('data-spend-confirm-action="cancel"')
  expect(html).toContain('data-spend-confirm-action="confirm"')
 } finally {
  server.pending=saved
  useSpendConfirmStore.getState().resolvePending(false)
  await decision
  await i18n.changeLanguage(previous)
 }
})
it('G2: Agent 发起的卡，对话框的名字只是标题（副标不并进名字里），副标看得见、紧跟名字', async () => {
 const title='在画布落一套方案（测试标题）'
 const decision=useSpendConfirmStore.getState().requestConfirm({title,message:'测试正文',source:'agent',kind:'plan'})
 const server=useSpendConfirmStore.getInitialState(),saved=server.pending
 server.pending=useSpendConfirmStore.getState().pending
 try {
  const html=renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
  const notice=i18n.t('generationCommon.spend.agentNoticePlan')
  // 对话框的名字来自外壳给的标题元素（Mantine 的 aria-labelledby 指向 h2）：h2 里只有标题一句，不靠 aria-label 顶替。
  const heading=/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(html)
  expect(heading?.[1]).toBe(title)
  expect(heading?.[0]).not.toContain('aria-label')
  // 副标在标题栏里、名字后面，看得见（不藏给读屏、也不另抄一份 sr-only）
  const after=html.slice(html.indexOf('</h2>'))
  expect(after).toMatch(new RegExp(`<span class="[^"]*text-micro[^"]*">${notice}</span>`))
  expect(html).not.toContain('aria-hidden="true" class="block text-micro')
  expect(html).not.toContain('sr-only')
 } finally { server.pending=saved;useSpendConfirmStore.getState().resolvePending(false);await decision }
})

it.each(['zh-CN', 'en'])('keeps the selected rows, total and action together in %s', async locale => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  catalog.resetCatalogStoreForTests()
  catalog.applyPushedCatalogSnapshot({
    revision: 1,
    vendors: [{ key: 'vendor-a', name: 'Studio A' }, { key: 'vendor-b', name: 'Studio B' }],
    models: [],
  })
  const quote = vi.fn(async () => ({ kind: 'estimate', unit: 'usd', usd: 2, origin: 'catalog', source: 'fixture' }))
  vi.stubGlobal('nomiDesktop', { onboarding: { vendorPricePreview: quote } })
  const previous = i18n.language
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const store = useSpendConfirmStore.getState()
  try {
    await i18n.changeLanguage(locale)
    const ids = ['1', '2', '4', '5']
    const plain = generationBatchCopy([
      { rowId: 'first', request: null, outputCount: 3 },
      { rowId: 'last', request: null },
    ], 'image', { etaStats: [] })
    expect(plain.message).toContain('4')
    expect(plain.confirmLabel).toBe(i18n.t('generationCommon.batchPlan.generateCount', { count: 4 }))
    const excluded = i18n.t('generationCommon.batchPlan.excluded', { count: 2 })
    const skipped = i18n.t('generationCommon.production.batch.skipped', { count: 2 })
    const original = i18n.t('generationCommon.parameters.originalModel')
    const small = store.requestConfirm({
      title: i18n.t('generationCommon.spend.startGeneration'), message: '', skippedCount: 2,
      planRows: ids.map(id => ({ id, label: id, checked: true, groupKey: 'storyboardEditor.batch.groupShots' as const })),
      price: ids.map((rowId, index) => ({
        rowId,
        ...(index === 0 ? { outputCount: 3 } : {}),
        request: { vendorKey: 'live', request: { kind: 'text_to_image' as const, prompt: '' } },
      })),
    })
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    const content = () => container.querySelector('[role="dialog"]')!.textContent!
    const checkSmall = (count: number, outputs: number) => {
      expect(content()).toContain(excluded)
      expect(content()).toContain(i18n.t('storyboardEditor.batch.groupShots', { count }))
      expect(content()).not.toContain(skipped)
      const confirmLabel = outputs > count
        ? i18n.t('storyboardEditor.batch.confirmWithOutputs', { count, outputs })
        : i18n.t('storyboardEditor.batch.confirm', { count })
      const confirmBtn = container.querySelector('[data-spend-confirm-action="confirm"]')?.textContent ?? ''
      expect(confirmBtn).toContain(confirmLabel)
      expect(confirmBtn).toContain(String(count))
      if (outputs > count) expect(confirmBtn).toContain(String(outputs))
      expect(container.querySelector('[data-batch-plan-cost-amount]')?.textContent).toContain((2 * count).toFixed(2))
    }
    checkSmall(4, 6)
    await act(() => container.querySelector('input')!.click())
    checkSmall(3, 3)
    expect(quote).toHaveBeenCalledTimes(4)
    await act(() => store.resolvePending(false))
    await expect(small).resolves.toBe(false)

    const models = [
      { label: 'Shared', vendor: 'vendor-a' },
      { label: 'Shared', vendor: 'deleted-vendor' },
      { label: 'Unique', vendor: 'vendor-b' },
      undefined,
    ]
    const shots = ids.map((shotId, index) => ({
      shotId, index: index + 1, sceneOneLiner: 'Scene', providerModelText: 'zz-shared',
      modelDisplay: models[index],
      durationSeconds: 2, price: { known: true as const, amount: 2 }, degradations: [],
    }))
    await act(() => {
      void confirmGenerationGateForAgent({ shots: { shots, skippedCount: 2, specs: { shotCount: 6 } } })
    })
    expect(content()).not.toContain('zz-shared')
    expect(content()).toContain(original)
    const row = (id: string) => container.querySelector(`[data-production-shot-row="${id}"]`)!
    expect(row('1').textContent).toContain('Shared')
    expect(row('1').querySelector('span > span')?.textContent).toBe('Studio A')
    expect(row('2').textContent).toContain('Shared')
    expect(row('2').querySelector('span > span')).toBeNull()
    expect(content()).not.toContain('deleted-vendor')
    expect(row('4').textContent).toContain('Unique')
    expect(row('4').querySelector('span > span')).toBeNull()
    expect(content()).not.toContain('Studio B')
    expect(content()).not.toContain(excluded)
    expect(content().split(skipped)).toHaveLength(2)
    expect(container.querySelector('[data-production-shots-summary]')?.textContent)
      .toBe(i18n.t('generationCommon.production.batch.shotsSummary', { total: 4 }))
    const total = container.querySelector('[data-production-estimate-total]')?.textContent
    expect(total).toContain('¥8')
    expect(total).toContain(i18n.t('generationCommon.production.batch.estimateTotal', { amount: '¥8' }))
    expect(total).toContain(skipped)
    expect(container.querySelector('[data-production-action="confirm"]')?.textContent)
      .toBe(i18n.t('generationCommon.production.batch.confirm', { count: 4 }))
    expect(content()).toContain(i18n.t('generationCommon.production.batch.retryPromise'))
    expect(content()).toContain(i18n.t('generationCommon.production.batch.frozen.price'))

    await act(() => store.resolvePending(false))
    await act(() => {
      void confirmGenerationGateForAgent({
        shots: {
          currency: 'USD',
          anchorChips: [{ label: 'Lead', price: { known: true, amount: 0.5 } }],
          shots: [
            { shotId: 'u1', index: 1, sceneOneLiner: 'A', providerModelText: 'm', durationSeconds: 2, price: { known: true, amount: 3.5 }, degradations: [] },
            { shotId: 'u2', index: 2, sceneOneLiner: 'B', providerModelText: 'm', durationSeconds: 2, price: { known: true, amount: 4 }, degradations: [] },
            { shotId: 'u3', index: 3, sceneOneLiner: 'C', providerModelText: 'm', durationSeconds: 2, price: { known: false }, degradations: [] },
          ],
        },
      })
    })
    expect(row('u1').querySelector('[data-production-shot-price]')?.textContent).toBe('$3.50')
    expect(row('u2').querySelector('[data-production-shot-price]')?.textContent).toBe('$4')
    expect(container.querySelector('[data-production-anchor-chip]')?.textContent).toContain('$0.50')
    const partialTotal = container.querySelector('[data-production-estimate-total]')?.textContent
    expect(partialTotal).toContain('$7.50')
    expect(partialTotal).toContain(i18n.t('generationCommon.production.batch.estimateTotalWithUnknown', { amount: '$7.50', count: 1 }))
    expect(content()).not.toContain('¥')
  } finally {
    await act(() => root.unmount())
    container.remove()
    catalog.resetCatalogStoreForTests()
    while (useSpendConfirmStore.getState().pending) store.resolvePending(false)
    await i18n.changeLanguage(previous)
    vi.unstubAllGlobals()
  }
})

it('shows the same rough estimate as the canvas button and renders attached reference thumbnails on the confirm card', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const rough = {
    kind: 'rough' as const,
    mediaKind: 'image' as const,
    basis: 'official-token' as const,
    sourceReason: 'token' as const,
    origin: 'snapshot' as const,
    source: 'fixture',
    unit: 'usd' as const,
    usd: 0.02688,
    credits: 0.2688,
    creditsConversionAsOf: '2026-11-23',
    asOf: '2026-12-14',
  }
  expect(sumPricesByUnit([{ vendorKey: 'apimart', price: rough }])).toEqual({
    subtotals: [], unknownCount: 1, includesLowerBound: false, itemCount: 1,
  })
  const quote = vi.fn(async () => rough)
  vi.stubGlobal('nomiDesktop', { onboarding: { vendorPricePreview: quote } })
  const previous = i18n.language
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const store = useSpendConfirmStore.getState()
  try {
    await i18n.changeLanguage('zh-CN')
    const decision = store.requestConfirm({
      title: i18n.t('generationCommon.spend.startGeneration'),
      message: '',
      planRows: [{
        id: 'shot:1',
        label: '镜 1 · 护手霜大理石台面',
        detail: i18n.t('storyboardEditor.batch.refCount', { count: 1 }),
        thumbnails: ['nomi-local://asset/hand-cream.png'],
        aside: 'Nano Banana 2.1',
        checked: true,
        groupKey: 'storyboardEditor.batch.groupShots',
      }],
      price: [{ rowId: 'shot:1', request: { vendorKey: 'apimart', request: { kind: 'image_edit', prompt: '' } } }],
    })
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const dialog = container.querySelector('[role="dialog"]')!
    const expected = sendCostRoughPrinted(rough, 'zh-CN', 'credits').text
    expect(dialog.querySelector('[data-batch-plan-cost-amount]')?.textContent).toBe(expected)
    expect(dialog.textContent).not.toContain(i18n.t('generationCommon.composer.sendCost.unknownPill'))
    expect(dialog.textContent).toContain('Nano Banana 2.1')
    expect(dialog.textContent).not.toContain('gemini-nano-banana-2.1')
    expect(dialog.querySelector('[data-v4-block="plan-refs"] img')?.getAttribute('src')).toBe('nomi-local://asset/hand-cream.png')
    expect(dialog.querySelector('[data-v4-block="plan-refs"]')?.textContent).toContain(i18n.t('storyboardEditor.batch.refCount', { count: 1 }))
    expect(dialog.querySelector('[data-batch-plan-cost]')?.getAttribute('title')).toBeTruthy()
    await act(() => store.resolvePending(false))
    await expect(decision).resolves.toBe(false)
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) store.resolvePending(false)
    await i18n.changeLanguage(previous)
    vi.unstubAllGlobals()
  }
})

it.each(['zh-CN', 'en'] as const)('%s omits image output count when mixed with video, and shows it when all ticked rows are images', async (locale) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const quote = vi.fn(async () => ({ kind: 'estimate', unit: 'usd', usd: 1, origin: 'catalog', source: 'fixture' }))
  vi.stubGlobal('nomiDesktop', { onboarding: { vendorPricePreview: quote } })
  const previous = i18n.language
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const store = useSpendConfirmStore.getState()
  const confirmText = () => container.querySelector('[data-spend-confirm-action="confirm"]')?.textContent ?? ''
  try {
    await i18n.changeLanguage(locale)
    const mixed = store.requestConfirm({
      title: i18n.t('generationCommon.spend.startGeneration'),
      message: '',
      planRows: [
        { id: 'img', label: 'img', checked: true },
        { id: 'vid', label: 'vid', checked: true },
      ],
      price: [
        { rowId: 'img', outputCount: 3, request: { vendorKey: 'live', request: { kind: 'text_to_image', prompt: '' } } },
        { rowId: 'vid', request: { vendorKey: 'live', request: { kind: 'text_to_video', prompt: '' } } },
      ],
    })
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    expect(confirmText()).toContain(i18n.t('storyboardEditor.batch.confirm', { count: 2 }))
    expect(confirmText()).not.toContain(i18n.t('storyboardEditor.batch.confirmWithOutputs', { count: 2, outputs: 4 }))
    expect(confirmText()).not.toMatch(/4\s*(?:张|images)/i)

    // Unticking the video row leaves only the 3-image row, so image output count surfaces.
    await act(() => container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click())
    expect(confirmText()).toContain(i18n.t('storyboardEditor.batch.confirmWithOutputs', { count: 1, outputs: 3 }))
    await act(() => store.resolvePending(false))
    await expect(mixed).resolves.toBe(false)

    const allImages = store.requestConfirm({
      title: i18n.t('generationCommon.spend.startGeneration'),
      message: '',
      planRows: [
        { id: 'img1', label: 'img1', checked: true },
        { id: 'img2', label: 'img2', checked: true },
      ],
      price: [
        { rowId: 'img1', outputCount: 3, request: { vendorKey: 'live', request: { kind: 'text_to_image', prompt: '' } } },
        { rowId: 'img2', request: { vendorKey: 'live', request: { kind: 'image_edit', prompt: '' } } },
      ],
    })
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    expect(confirmText()).toContain(i18n.t('storyboardEditor.batch.confirmWithOutputs', { count: 2, outputs: 4 }))
    await act(() => store.resolvePending(false))
    await expect(allImages).resolves.toBe(false)
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) store.resolvePending(false)
    await i18n.changeLanguage(previous)
    vi.unstubAllGlobals()
  }
})
