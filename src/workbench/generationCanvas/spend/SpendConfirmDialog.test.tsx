// @vitest-environment jsdom
import i18n from '../../../i18n'
import { resources } from '../../../i18n/resources'
import React, { act } from 'react'
import { MantineProvider } from '@mantine/core'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { handleCapabilityApply } from '../../capability/capabilityApplyHandler'
import { confirmGenerationGateForAgent } from '../../capability/generationGateConfirm'
import { SpendConfirmDialog, SpendConfirmHost } from './SpendConfirmDialog'
import { confirmGenerationResend, useSpendConfirmStore, type SpendConfirmRequest } from './spendConfirm'
import { useToastStore } from '../../../ui/toast'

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
    await expect(first).resolves.toEqual({ confirmed: false, challengeId: 'first', reason: 'declined' })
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

it('信任兜底列出原报价，只让本人改设置，不提供生成或试拍', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const previous = i18n.language
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    const shots = [1, 2].map(index => ({
      shotId: String(index), index, sceneOneLiner: `Shot ${index}`, providerModelText: 'Model',
      durationSeconds: null, price: { known: true as const, amount: index * 3 }, degradations: [],
    }))
    const payload = {
      purpose: 'trust' as const, challengeId: 'setting', currency: 'CNY', maximumCost: 9,
      shots: { shots, planHash: 'original', planVersion: 3, currency: 'CNY', specs: { shotCount: 2 } },
    }
    for (const locale of ['zh-CN', 'en'] as const) {
      await act(async () => { await i18n.changeLanguage(locale) })
      // 卡片正文用收到这次询问时的语言。两种界面各发出一问并实际点完。
      const result = confirmGenerationGateForAgent(payload)
      await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
      const dialog = container.querySelector('[role="dialog"]')
      const labels = resources[locale].translation.runtime.capability
      expect(dialog?.textContent).toContain(labels.trustGateMessage)
      expect(dialog?.textContent).not.toMatch(/生成|试拍|generat|trial/i)
      expect(dialog?.querySelector('[data-production-action="trial-first"]')).toBeNull()
      for (const value of [3, 6, 9]) expect(dialog?.textContent).toContain(i18n.t('generationCommon.composer.sendCost.amount.credits', { value, lng: locale }))
      const confirm = dialog?.querySelector<HTMLButtonElement>('[data-spend-confirm-action="confirm"]')
      expect(confirm?.textContent).toBe(labels.trustGateConfirm)
      await act(() => confirm!.click())
      await expect(result).resolves.toEqual({ confirmed: true, purpose: 'trust', challengeId: 'setting' })
      await act(() => root.render(null))
    }
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) useSpendConfirmStore.getState().resolvePending(false)
    await i18n.changeLanguage(previous)
    vi.unstubAllGlobals()
  }
})

it.each(['A', 'B'])('同一张表先后两次拆解，停止 %s 只撤本次的报价', async (leaving) => {
  const state = useSpendConfirmStore.getState
  const request = (quoteId: string) => handleCapabilityApply('spend.confirm', {
    projectId: 'film', nodeId: 'table', intent: 'deconstruct', vendor: 'reader', modelKey: 'eyes',
    callCount: 31, shotCount: 31, quote: { quoteId, lines: Array.from({ length: 31 }, () => ({ vendorKey: 'reader', modelKey: 'eyes', price: null })) },
  })
  try {
    const first = request('A')
    const next = request('B')
    await vi.waitFor(() => expect(state().queue).toHaveLength(1))
    const [a, b] = [state().pending!, state().queue[0]!]
    await handleCapabilityApply('generation.gate.withdraw', { challengeId: leaving })
    expect(state().queue).toHaveLength(0)
    const kept = leaving === 'A' ? b : a
    expect(state().pending).toBe(kept)
    await expect(leaving === 'A' ? first : next).resolves.toEqual({ confirmed: false })
    state().resolvePending(true, kept.cardKey)
    await expect(leaving === 'A' ? next : first).resolves.toEqual({ confirmed: true })
  } finally {
    while (state().pending) state().resolvePending(false)
  }
})

it('撤回只移除同一张授权卡，迟到按钮不能替下一张点头', async () => {
  const state = useSpendConfirmStore.getState
  try {
    for (const leaving of ['A', 'B']) {
      const first = confirmGenerationGateForAgent({ challengeId: 'A', model: 'sample' })
      const second = confirmGenerationGateForAgent({ challengeId: 'B', model: 'sample' })
      const original = state().pending!
      await handleCapabilityApply('generation.gate.withdraw', { challengeId: leaving })
      expect(state().queue).toHaveLength(0)
      expect(state().pending?.cardKey === original.cardKey).toBe(leaving === 'B')
      await expect(leaving === 'A' ? first : second).resolves.toMatchObject({
        confirmed: false, challengeId: leaving, reason: 'withdrawn',
      })
      const kept = state().pending!
      if (leaving === 'A') {
        state().resolvePending(true, original.cardKey)
        expect(state().pending).toBe(kept)
      }
      state().resolvePending(true, kept.cardKey)
      await expect(leaving === 'A' ? second : first).resolves.toMatchObject({
        confirmed: true, challengeId: leaving === 'A' ? 'B' : 'A',
      })
    }
  } finally {
    while (state().pending) state().resolvePending(false)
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
  const expected=resources[locale].translation.generationCommon.spend.resend.unretrieved
  expect(i18n.t('generationCommon.spend.resend.unretrieved')).toBe(expected)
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

// 形象确认卡：主按钮写什么，回车就做什么；一张卡上勾过的不带到下一张。
it('形象卡勾了重拍，回车是重拍不是开拍；排在后面那张从没勾开始，回车开拍', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const reworked: string[][] = []
  const ask = (gateId: string) => useSpendConfirmStore.getState().requestConfirm({
    title: gateId, message: '', kind: 'anchorCheckpoint', onRework: (shotIds) => reworked.push(shotIds),
    anchorCheckpoint: { gateId, projectId: 'p', runId: 'r', shotCount: 3, freshCount: 1, reusedCount: 0,
      anchors: [{ shotId: 'hero', name: '阿澈', thumbnailUrl: null, canRework: true, reused: false }] },
  })
  const answers = [ask('第一张'), ask('第二张')]
  const enter = () => act(() => {
    container.querySelector('[data-spend-confirm-dialog]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  const mode = () => container.querySelector('[data-anchor-checkpoint-primary]')!.getAttribute('data-anchor-checkpoint-mode')
  try {
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    await act(() => container.querySelector<HTMLButtonElement>('[data-anchor-rework="hero"]')!.click())
    expect(mode()).toBe('rework')
    await enter()
    await expect(answers[0]).resolves.toBe(false)
    expect(reworked).toEqual([['hero']])
    expect(mode(), '第一张勾过的不带到第二张').toBe('approve')
    await enter()
    await expect(answers[1]).resolves.toBe(true)
    expect(reworked).toHaveLength(1)
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) useSpendConfirmStore.getState().resolvePending(false)
    vi.unstubAllGlobals()
  }
})

// ⌘ 回车把提示词发出去，手没松，确认框就弹出来了：接着到的回车都是同一下的连发，不是点头（协作仓 #456）。
async function withTwoQueuedCards(run: (card: {
  press: (init?: KeyboardEventInit, on?: 'dialog' | 'confirm') => Promise<KeyboardEvent>
  answers: () => Promise<Array<boolean | 'waiting'>>
}) => Promise<void>, extra: Partial<SpendConfirmRequest> = {}): Promise<void> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const cards = ['第一张', '第二张'].map(title => useSpendConfirmStore.getState().requestConfirm({ title, message: '', ...extra }))
  try {
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>))
    await run({
      press: async (init = {}, on = 'dialog') => {
        const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init })
        const target = container.querySelector(on === 'dialog' ? '[data-spend-confirm-dialog]' : '[data-spend-confirm-action="confirm"]')!
        await act(() => { target.dispatchEvent(event) })
        return event
      },
      answers: () => Promise.all(cards.map(card => Promise.race([card, Promise.resolve('waiting' as const)]))),
    })
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) useSpendConfirmStore.getState().resolvePending(false)
    vi.unstubAllGlobals()
  }
}


it('只有同项目空闲的助手接管本轮长片报价，换卡或收起时决定仍只归当前那一笔', async () => {
  const element = document.body.appendChild(document.createElement('div'))
  const show = async (projectId?: string) => act(() => {
    useSpendConfirmStore.setState({ agentOutlet: projectId ? { projectId, element } : undefined })
  })
  const primary = () => element.querySelector<HTMLButtonElement>('[data-v4-control="confirm"]')!
  try {
    await withTwoQueuedCards(async ({ answers }) => {
      const key = () => useSpendConfirmStore.getState().pending?.cardKey
      const first = key()
      await show('other-project')
      expect(document.querySelector('[data-spend-confirm-dialog]')).toBeTruthy()
      expect(element.childElementCount).toBe(0)
      await show('film')
      expect(document.querySelector('[data-spend-confirm-dialog]')).toBeNull()
      expect(primary().textContent).toContain('30')
      expect(element.textContent).toContain('31')
      expect(element.querySelector('[data-batch-plan-cost]')).toBeTruthy()
      await show()
      expect(element.childElementCount).toBe(0)
      expect(document.querySelector('[data-spend-confirm-dialog]')).toBeTruthy()
      expect(key()).toBe(first)
      await show('film')
      const held = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat: true })
      await act(() => { primary().dispatchEvent(held) })
      expect(held.defaultPrevented).toBe(true)
      expect(await answers()).toEqual(['waiting', 'waiting'])
      await act(() => element.querySelector<HTMLButtonElement>('[data-v4-control="slot-dismiss"]')!.click())
      await act(() => useSpendConfirmStore.getState().resolvePending(true, first))
      expect(await answers()).toEqual([false, 'waiting'])
      await act(() => primary().click())
      expect(await answers()).toEqual([false, true])
    }, {
      agentDeconstruction: { projectId: 'film', shots: 30 },
      details: [{ label: 'Calls', value: '31' }],
      quoted: Array.from({ length: 31 }, () => ({ vendorKey: 'fixture', modelKey: 'unknown', price: null })),
    })
  } finally {
    element.remove()
    await show()
  }
})

it('按住不放的回车不算点头：焦点在卡上不确认，在「确认」键上也不许连着点', () => withTwoQueuedCards(async ({ press, answers }) => {
  for (let i = 0; i < 3; i++) await press({ repeat: true })
  expect(await answers()).toEqual(['waiting', 'waiting'])
  expect((await press({ repeat: true }, 'confirm')).defaultPrevented, '浏览器会把按住的回车变成一连串点击').toBe(true)
  await press()
  await press({ repeat: true })
  expect(await answers(), '没松手的连发不会把排着的下一张也点掉').toEqual([true, 'waiting'])
}))

it.each([
  ['⌘', { metaKey: true }], ['Ctrl', { ctrlKey: true }], ['Shift', { shiftKey: true }], ['Alt', { altKey: true }],
  ['输入法选字', { isComposing: true }],
] as const)('%s 回车不算点头', (_name, init) => withTwoQueuedCards(async ({ press, answers }) => {
  await press(init)
  expect(await answers()).toEqual(['waiting', 'waiting'])
}))

it('新按下的一下单独的回车 = 确认这一张', () => withTwoQueuedCards(async ({ press, answers }) => {
  expect((await press({}, 'confirm')).defaultPrevented, '焦点在「确认」键上，正常按一下归那个键').toBe(false)
  await press()
  expect(await answers()).toEqual([true, 'waiting'])
}))

it('焦点在确认键或助手付费条确认键上时，组合键/连按/输入法空格都被拦下，单按空格照旧放行', async () => {
  await withTwoQueuedCards(async ({ press, answers }) => {
    for (const extra of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }]) {
      expect((await press({ key: ' ', ...extra }, 'confirm')).defaultPrevented, JSON.stringify(extra)).toBe(true)
    }
    expect((await press({ key: ' ' }, 'confirm')).defaultPrevented).toBe(false)
    expect(await answers()).toEqual(['waiting', 'waiting'])
  })

  const outlet = document.body.appendChild(document.createElement('div'))
  try {
    await withTwoQueuedCards(async ({ answers }) => {
      await act(() => { useSpendConfirmStore.setState({ agentOutlet: { projectId: 'film', element: outlet } }) })
      const confirm = outlet.querySelector<HTMLButtonElement>('[data-v4-control="confirm"]')!
      for (const extra of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }, { isComposing: true }]) {
        const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, ...extra })
        await act(() => { confirm.dispatchEvent(event) })
        expect(event.defaultPrevented, `V4SpendBar ${JSON.stringify(extra)}`).toBe(true)
      }
      const plain = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
      await act(() => { confirm.dispatchEvent(plain) })
      expect(plain.defaultPrevented).toBe(false)
      expect(await answers()).toEqual(['waiting', 'waiting'])
    }, {
      agentDeconstruction: { projectId: 'film', shots: 12 },
      quoted: [{ vendorKey: 'fixture', modelKey: 'unknown', price: null }],
    })
  } finally {
    await act(() => { useSpendConfirmStore.setState({ agentOutlet: undefined }) })
    outlet.remove()
  }
})

it.each(['zh-CN', 'en'] as const)('#81 (%s): MCP multi-shot card shows batch total (with anchor), batch max spend, every amount in points, and never 0 on all-unknown', async (locale) => {
  const previous = i18n.language
  await i18n.changeLanguage(locale)
  const server = useSpendConfirmStore.getInitialState(), saved = server.pending
  const renderBatch = async (payload: Parameters<typeof confirmGenerationGateForAgent>[0]) => {
    const decision = confirmGenerationGateForAgent(payload)
    server.pending = useSpendConfirmStore.getState().pending
    try {
      const html = renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
      return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''
    } finally {
      server.pending = saved
      useSpendConfirmStore.getState().resolvePending(false)
      await decision
    }
  }
  try {
    const partial = await renderBatch({
      challengeId: 'mcp-partial',
      projectName: 'Demo',
      shots: {
        hardLimit: 30,
        anchorChips: [{ label: 'Lead', price: { known: true, amount: 2 } }],
        shots: [
          { shotId: 's1', index: 1, sceneOneLiner: 'A', providerModelText: 'APIMart · M', durationSeconds: 5, price: { known: true, amount: 4 }, degradations: [] },
          { shotId: 's2', index: 2, sceneOneLiner: 'B', providerModelText: 'APIMart · M', durationSeconds: 5, price: { known: true, amount: 6 }, degradations: [] },
          { shotId: 's3', index: 3, sceneOneLiner: 'C', providerModelText: 'APIMart · M', durationSeconds: null, price: { known: false }, degradations: [] },
        ],
      },
    })
    // 定妆照 2、两镜 4 和 6、合计 12、上限 30 都是目录里填的点数，同一个单位，不冒充人民币；
    // 不再写「单镜处理上限 / Per-shot processing limit」。
    const credits = (value: number) => i18n.t('generationCommon.composer.sendCost.amount.credits', { value, lng: locale })
    for (const points of [2, 4, 6, 12, 30]) expect(partial).toContain(credits(points))
    expect(partial).not.toMatch(/[¥$]|CNY/)
    expect(partial).not.toContain('单镜处理上限')
    expect(partial).not.toMatch(/Per-shot processing limit/i)

    const allUnknown = await renderBatch({
      challengeId: 'mcp-unknown',
      projectName: 'Demo',
      shots: {
        hardLimit: null,
        shots: [
          { shotId: 's1', index: 1, sceneOneLiner: 'A', providerModelText: 'APIMart · M', durationSeconds: 5, price: { known: false }, degradations: [] },
          { shotId: 's2', index: 2, sceneOneLiner: 'B', providerModelText: 'APIMart · M', durationSeconds: 5, price: { known: false }, degradations: [] },
        ],
      },
    })
    expect(allUnknown).not.toMatch(/[¥$]|CNY/)
    expect(allUnknown).not.toMatch(new RegExp(`(?<!\\d)${credits(0)}`))
    expect(allUnknown).not.toContain('单镜处理上限')
    expect(allUnknown).not.toMatch(/Per-shot processing limit/i)
  } finally {
    await i18n.changeLanguage(previous)
  }
})

it('这张卡画不出来：算没点头，说一声，排在后面那张照常出来', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const said = vi.spyOn(useToastStore.getState(), 'push')
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const { requestConfirm } = useSpendConfirmStore.getState()
  try {
    // 真机上是一段坏数据：清单里的一行不是对象，卡一画就抛。
    const broken = requestConfirm({ title: '坏的一张', message: '', planRows: [null as never] })
    const next = requestConfirm({ title: '下一张', message: '' })
    await act(() => root.render(<MantineProvider env="test"><SpendConfirmHost /></MantineProvider>))
    await expect(broken).resolves.toBe(false)
    expect(container.textContent).toContain('下一张')
    expect(said).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: i18n.t('generationCommon.spend.cardFailed'), type: 'error' }))
    await act(() => container.querySelector<HTMLButtonElement>('[data-spend-confirm-action="confirm"]')!.click())
    await expect(next).resolves.toBe(true)
  } finally {
    await act(() => root.unmount())
    container.remove()
    while (useSpendConfirmStore.getState().pending) useSpendConfirmStore.getState().resolvePending(false)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
