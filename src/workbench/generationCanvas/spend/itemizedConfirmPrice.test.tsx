// @vitest-environment jsdom
/**
 * 「开始生成」逐项勾选卡上的价（0.26 体检 M2）：创作者点画布组框「生成整组」/ 列表分区头「生成全部」，
 * 弹出的卡上要看得到这次大约花多少，勾掉一项当场变小，有估不出的写明几项、不当成 0，全勾掉不能点「生成」。
 *
 * 走真入口（`runGroupGenerate` → `confirmAndRunPlan` 带 itemized → `confirmGenerationSpend` → 真的确认卡挂在 jsdom 上），
 * 只替换边界：窗口上的桌面桥（问价按节点回定好的价）、请求体装配（价目只认节点身份）、开出价 / 派发。
 * 金额的期望值由批量条、发送键用的同一套函数算（`sumPricesByUnit` + `priceTotalsText`），不在测试里写字面量。
 *
 * 反例：旧代码在逐项分支把整句覆盖成空、卡上没有任何价——这里第一条在旧代码上必红。
 */
import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'
import { sumPricesByUnit, type PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'

const bridge = vi.hoisted(() => ({ prices: new Map<string, unknown>() }))

// 请求体装配换成只带节点身份的那一份（价目主人在桥那头，按节点回价）。
vi.mock('../runner/approvedCanvasRequest', async importOriginal => ({
  ...await importOriginal<typeof import('../runner/approvedCanvasRequest')>(),
  ...(await import('../runner/approvedCanvasRequestTestUtils')).approvalsForTest,
}))
vi.mock('../runner/catalogTaskActions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runner/catalogTaskActions')>()),
  buildCatalogTaskRequest: (node: { id: string; kind: string }) => ({
    vendor: 'apimart',
    request: { kind: node.kind === 'video' ? 'text_to_video' : 'text_to_image', prompt: '', extras: { nodeId: node.id, modelKey: 'm' } },
  }),
}))
vi.mock('../../api/taskApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/taskApi')>()),
  canvasOpenRuns: vi.fn(async () => []),
  consentCanvasShots: vi.fn(async (input: { shots: Array<{ runRecordId: string }> }) => input.shots.map((shot) => `canvas-${shot.runRecordId}`)),
  withdrawCanvasShots: vi.fn(),
}))
vi.mock('../runner/generationRunWaves', () => ({
  runGenerationNodesByPlan: vi.fn(async () => ({ totalCount: 0, skipped: [], successes: [], failures: [] })),
}))

import i18n from '../../../i18n'
import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { runGenerationNodesByPlan } from '../runner/generationRunWaves'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { runGroupGenerate } from '../components/groupGenerate'
import { batchPlacement } from '../components/batchPlacement'
import { confirmAndRunPlan } from '../components/batchPlanPreview'
import { planCanvasGenerationScope } from '../runner/generationScopeFacts'
import { handleCapabilityApply } from '../../capability/capabilityApplyHandler'
import { SpendConfirmHost } from './SpendConfirmDialog'
import { useSpendConfirmStore } from './spendConfirm'
import { priceTotalsForDisplay, priceTotalsText, sendCostUnknownPill } from './sendCostFormat'
import { getSendCostUnit } from './sendCostUnitStore'

const quote = (credits: number): VendorPricePreview => ({
  kind: 'estimate', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', usd: credits / 10, credits, creditsConversionAsOf: '2026-11-23', source: 'fake',
})

let harness: ProjectSessionTestHarness
let projectIndex = 0
const unmounts: Array<() => void> = []

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  harness = createProjectSessionTestHarness()
  projectIndex += 1
  await harness.open(`itemized-price-${projectIndex}`)
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  useSpendConfirmStore.setState({ pending: null, queue: [] })
  bridge.prices.clear()
  // 桥是主人模块、不许 mock：装一个只会问价 / 读耗时的窗口桥（产品经 getDesktopBridge 读到它）。
  vi.stubGlobal('nomiDesktop', {
    onboarding: {
      vendorPricePreview: async (input: { request: { extras?: Record<string, unknown> } }) => bridge.prices.get(String(input.request.extras?.nodeId)) ?? null,
    },
    events: { generationEtaStats: async () => ({ stats: [] }) },
  })
  // Mantine 的弹窗外壳要读系统配色偏好、量尺寸（jsdom 没有 matchMedia / ResizeObserver）。
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  useSpendConfirmStore.getState().pending?.resolve(false)
  useSpendConfirmStore.setState({ pending: null, queue: [] })
  for (const unmount of unmounts.splice(0)) unmount()
  vi.unstubAllGlobals()
  harness.dispose()
})

/** 三个没生成过的图片节点（默认都勾上），各自的价由 `prices` 定（null = 价目主人说估不出）。 */
function threeNodes(prices: ReadonlyArray<VendorPricePreview | null>): string[] {
  const ids = ['A', 'B', 'C'].map((title) => useGenerationCanvasStore.getState().addNode({ kind: 'image', title, prompt: `镜头 ${title}`, meta: { modelVendor: 'apimart', modelKey: 'm' } }).id)
  ids.forEach((id, index) => bridge.prices.set(id, prices[index]))
  return ids
}

/** 真的确认卡挂到 DOM 上（Mantine 的测试模式：不经 portal、不放动画）。 */
function mountCard(): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  flushSync(() => root.render(<MantineProvider env="test"><SpendConfirmHost /></MantineProvider>))
  unmounts.push(() => { flushSync(() => root.unmount()); host.remove() })
  return host
}

/** 和批量条、发送键同一套印法算出的合计字（只算勾上的那几项）。 */
function expectedAmount(items: readonly PricedItem[]): string | null {
  return priceTotalsText(sumPricesByUnit(items), i18n.language, getSendCostUnit(), i18n.t.bind(i18n)).amount
}

async function openCard(prices: ReadonlyArray<VendorPricePreview | null>): Promise<{ host: HTMLElement; ids: string[] }> {
  const host = mountCard()
  const ids = threeNodes(prices)
  expect(runGroupGenerate(ids, batchPlacement({ kind: 'frame', groupId: 'group' }))).toBe('started')
  await cardShows(host, () => host.querySelector('[data-spend-confirm-dialog]') !== null)
  return { host, ids }
}

/**
 * 等卡上的字到位：卡里的 DOM 每变一次就重查（问价回来 → 费用块重渲、勾选 → 按钮置灰），不设墙钟上限；
 * 永远不到位由 testTimeout 兜底。条件只读 DOM，所以「到位」一定伴随一次 DOM 变动，不会漏醒。
 */
function cardShows(host: HTMLElement, check: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (!check()) return
      observer.disconnect()
      resolve()
    })
    observer.observe(host, { subtree: true, childList: true, characterData: true, attributes: true })
    if (check()) {
      observer.disconnect()
      resolve()
    }
  })
}

/** 卡本身的字（不含 Mantine 注入的样式文本——那里面有 @media 数字，会让「含 20」假绿）。 */
function dialogText(host: HTMLElement): string {
  return host.querySelector('[data-spend-confirm-dialog]')?.textContent ?? ''
}

/** 拍板图 ModelSurfaces/cost.batch-card 的锚点：一张卡上只有这一格。 */
function boardCells(host: HTMLElement): number {
  return host.querySelectorAll('[data-spend-confirm-dialog] [data-board="cost.batch-card"]').length
}

/** 卡上费用那一格的字（批量条、确认卡共用的同一个费用块，锚点同名）。 */
function costText(host: HTMLElement): string {
  return host.querySelector('[data-spend-confirm-dialog] [data-batch-plan-cost]')?.textContent ?? ''
}

function untick(host: HTMLElement, label: string): void {
  const box = host.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="${label}"]`)
  expect(box, `卡上有「${label}」那一行`).not.toBeNull()
  flushSync(() => box!.click())
}
const tick = untick

describe('逐项勾选的「开始生成」卡上有价，跟着勾选变', () => {
  it('卡上印着勾上那几项的合计（和批量条同一个算法），勾掉一项当场变小', async () => {
    const { host } = await openCard([quote(4), quote(6), quote(10)])
    const all = expectedAmount([4, 6, 10].map((credits) => ({ vendorKey: 'apimart', price: quote(credits) })))
    const withoutC = expectedAmount([4, 6].map((credits) => ({ vendorKey: 'apimart', price: quote(credits) })))
    expect(all).not.toBeNull()
    expect(withoutC).not.toBe(all)
    await cardShows(host, () => costText(host).includes(all!)) // 卡上印着三项的合计
    expect(boardCells(host), '逐项卡（画布「生成整组」/ 列表「生成全部」）上 cost.batch-card 只有一格').toBe(1)

    untick(host, 'C')
    await cardShows(host, () => costText(host).includes(withoutC!)) // 勾掉 C 之后合计只剩 A + B
    expect(costText(host)).not.toContain(all!)
  })

  it('有一项估不出：写明几项估不出，不当成 0；全估不出：只说估不出，不印任何数', async () => {
    const { host } = await openCard([quote(4), null, quote(10)])
    const known = expectedAmount([4, 10].map((credits) => ({ vendorKey: 'apimart', price: quote(credits) })))
    await cardShows(host, () => costText(host).includes(i18n.t('generationCommon.batchPlan.estCostUnknownCount', { count: 1 })))
    // 有估不出的那一项时，合计前面写「至少」（下限口径）——数还是那两项的和，没把未知算成 0 混进去。
    const atLeast = priceTotalsText(sumPricesByUnit([{ vendorKey: 'apimart', price: quote(4) }, { vendorKey: 'apimart', price: null }, { vendorKey: 'apimart', price: quote(10) }]), i18n.language, getSendCostUnit(), i18n.t.bind(i18n)).amount
    expect(atLeast).not.toBe(known)
    expect(costText(host)).toContain(atLeast!)
  })

  it('全估不出：卡上写「价未知」，不写 0', async () => {
    const { host } = await openCard([null, null, null])
    await cardShows(host, () => costText(host).includes(sendCostUnknownPill(i18n.t.bind(i18n))))
    expect(dialogText(host)).not.toMatch(/(^|[^\d])0([^\d.]|$)/)
  })

  it('勾上默认没勾的那一项（出过图的），合计当场变大——卡开时连它一起问过价', async () => {
    const host = mountCard()
    const ids = threeNodes([quote(4), quote(6), quote(10)])
    const store = useGenerationCanvasStore.getState()
    const done = store.addNode({ kind: 'image', title: 'D', prompt: '镜头 D', meta: { modelVendor: 'apimart', modelKey: 'm' } }).id
    store.updateNode(done, { status: 'success', result: { id: 'r-D', type: 'image', url: 'https://fixture.invalid/D.png', createdAt: 1 } })
    bridge.prices.set(done, quote(20))
    expect(runGroupGenerate([...ids, done], batchPlacement({ kind: 'frame', groupId: 'group' }))).toBe('started')
    await cardShows(host, () => host.querySelector('[data-spend-confirm-dialog]') !== null)
    const three = expectedAmount([4, 6, 10].map((credits) => ({ vendorKey: 'apimart', price: quote(credits) })))
    const four = expectedAmount([4, 6, 10, 20].map((credits) => ({ vendorKey: 'apimart', price: quote(credits) })))
    expect(four).not.toBe(three)
    await cardShows(host, () => costText(host).includes(three!)) // 出过图的 D 默认没勾，不算进去
    tick(host, 'D')
    await cardShows(host, () => costText(host).includes(four!)) // 勾上 D 之后四项合计
  })

  it('拆一条长片先问他的那张卡：印主进程逐单问好的价，读图的粗估也算进去', async () => {
    const host = mountCard()
    const lines = Array.from({ length: 66 }, () => ({ vendorKey: 'apimart', modelKey: 'eyes', price: { ...quote(0.04), kind: 'rough', mediaKind: 'image', basis: 'official-token', sourceReason: 'token' } as VendorPricePreview }))
    void handleCapabilityApply('spend.confirm', { intent: 'deconstruct', vendor: 'apimart', modelKey: 'eyes', callCount: 66, legs: [{ role: 'vision', vendor: 'apimart', modelKey: 'eyes' }], quote: { lines } })
    await cardShows(host, () => host.querySelector('[data-spend-confirm-dialog]') !== null)
    const { amount } = priceTotalsText(priceTotalsForDisplay(lines), i18n.language, getSendCostUnit(), i18n.t.bind(i18n))
    expect(amount).not.toBeNull()
    expect(costText(host)).toContain(amount!)
  })

  it('不逐项的卡（Agent 发起整批）也印同一份合计', async () => {
    const host = mountCard()
    const ids = threeNodes([quote(4), quote(6), quote(10)])
    void confirmAndRunPlan(planCanvasGenerationScope('group', ids, useGenerationCanvasStore.getState()), { placement: batchPlacement({ kind: 'selection', nodeIds: ids }), initiator: 'agent' })
    await cardShows(host, () => host.querySelector('[data-spend-confirm-dialog]') !== null)
    const all = expectedAmount([4, 6, 10].map((credits) => ({ vendorKey: 'apimart', price: quote(credits) })))
    await cardShows(host, () => costText(host).includes(all!))
    expect(host.querySelector('[data-spend-confirm-dialog] input[type="checkbox"]'), '这张卡没有勾选清单').toBeNull()
    expect(boardCells(host), '不逐项的卡上 cost.batch-card 也只有一格').toBe(1)
  })

  it('全勾掉：「生成」键不可点，回车也不放行', async () => {
    const { host } = await openCard([quote(4), quote(6), quote(10)])
    for (const label of ['A', 'B', 'C']) untick(host, label)
    const confirm = host.querySelector<HTMLButtonElement>('[data-spend-confirm-action="confirm"]')
    await cardShows(host, () => confirm?.disabled === true) // 一项都没勾，「生成」键置灰
    const dialog = host.querySelector<HTMLElement>('[data-spend-confirm-dialog]')!
    flushSync(() => dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(useSpendConfirmStore.getState().pending, '回车没把卡确认掉').not.toBeNull()
    tick(host, 'B')
    await cardShows(host, () => confirm?.disabled === false) // 勾回一项，「生成」键又能点
    const onlyB = expectedAmount([{ vendorKey: 'apimart', price: quote(6) }])
    await cardShows(host, () => costText(host).includes(onlyB!)) // 合计只剩 B
  })

  it('勾掉 C 再点「生成」：只发 A、B——卡上的合计就是这次真发的那几项', async () => {
    vi.mocked(runGenerationNodesByPlan).mockClear()
    const { host, ids } = await openCard([quote(4), quote(6), quote(10)])
    untick(host, 'C')
    const confirm = host.querySelector<HTMLButtonElement>('[data-spend-confirm-action="confirm"]')!
    // 派发那一下就是信号：替身被调到时放行，不按墙钟等。
    const dispatched = new Promise<void>((resolve) => {
      vi.mocked(runGenerationNodesByPlan).mockImplementationOnce(async () => {
        resolve()
        return { totalCount: 0, skipped: [], successes: [], failures: [] } as unknown as Awaited<ReturnType<typeof runGenerationNodesByPlan>>
      })
    })
    flushSync(() => confirm.click())
    await dispatched
    const sent = vi.mocked(runGenerationNodesByPlan).mock.calls.flatMap(([plan]) => plan.waves.flat())
    expect(sent.slice().sort()).toEqual([ids[0], ids[1]].sort())
  })

  it('勾着的行没有问价单、或问价单是空的：各计一项价未知，不丢、不当 0', async () => {
    const host = mountCard()
    bridge.prices.set('a', quote(4))
    const request = (nodeId: string) => ({ vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: '', extras: { nodeId, modelKey: 'm' } } }) as unknown as VendorPriceRequest
    void useSpendConfirmStore.getState().requestConfirm({
      title: 'batch', message: '', kind: 'generation',
      planRows: ['a', 'b', 'c'].map((id) => ({ id, label: id, checked: true })),
      price: [{ rowId: 'a', request: request('a') }, { rowId: 'b', request: null }],
    })
    await cardShows(host, () => costText(host).includes(i18n.t('generationCommon.batchPlan.estCostUnknownCount', { count: 2 })))
    const atLeast = priceTotalsText(sumPricesByUnit([{ vendorKey: 'apimart', price: quote(4) }, { vendorKey: '', price: null }, { vendorKey: '', price: null }]), i18n.language, getSendCostUnit(), i18n.t.bind(i18n)).amount
    expect(costText(host)).toContain(atLeast!)
    expect(boardCells(host), '直接带问价单的卡（任务中心重试走这条）上 cost.batch-card 只有一格').toBe(1)
  })

  it('#81: 一镜含首帧+视频两份请求时，按钮行数与「其中 K 项有一步价未知」数同一样东西，勾选变动同步更新', async () => {
    const host = mountCard()
    const rows = [1, 2, 3, 4, 5].map((i) => ({ id: `shot:${i}`, label: `镜 ${i}`, checked: true }))
    const req = (id: string) => ({ vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: '', extras: { nodeId: id, modelKey: 'm' } } }) as unknown as VendorPriceRequest
    for (const i of [1, 2, 3, 4, 5]) {
      bridge.prices.set(`kf-${i}`, quote(0.06))
      bridge.prices.set(`vid-${i}`, null)
    }
    const price = [1, 2, 3, 4, 5].flatMap((i) => [
      { rowId: `shot:${i}`, request: req(`kf-${i}`) },
      { rowId: `shot:${i}`, request: req(`vid-${i}`) },
    ])
    const labelsFor = (count: number) => ({
      title: i18n.t('storyboardEditor.batch.title', { count }),
      confirmLabel: i18n.t('storyboardEditor.batch.confirm', { count }),
    })
    void useSpendConfirmStore.getState().requestConfirm({
      ...labelsFor(5),
      labelsFor,
      message: '',
      kind: 'generation',
      planRows: rows,
      price,
    } as never)
    const confirmBtn = () => host.querySelector<HTMLButtonElement>('[data-spend-confirm-action="confirm"]')?.textContent ?? ''
    await cardShows(host, () => costText(host).includes(i18n.t('generationCommon.batchPlan.estCostPartUnknownCount', { count: 5 })))
    // 5 个镜头 × (首帧有价 + 视频价未知)：按钮按勾选行数说 5 项，费用块说其中 5 项有一步价未知（不把整行说成无价，也不把 5 行写成 10 项）。
    expect(confirmBtn()).toBe(i18n.t('storyboardEditor.batch.confirm', { count: 5 }))
    const expected5 = priceTotalsText(sumPricesByUnit([
      ...Array.from({ length: 5 }, (_, idx) => ({ vendorKey: 'apimart', price: quote(0.06), rowId: `shot:${idx + 1}` })),
      ...Array.from({ length: 5 }, (_, idx) => ({ vendorKey: 'apimart', price: null, rowId: `shot:${idx + 1}` })),
    ]), i18n.language, getSendCostUnit(), i18n.t.bind(i18n)).amount
    expect(costText(host)).toContain(expected5!)

    // 勾掉 1 镜：按钮当场变 4 项，有一步价未知也同步变 4 项。
    untick(host, '镜 5')
    await cardShows(host, () => confirmBtn() === i18n.t('storyboardEditor.batch.confirm', { count: 4 }))
    await cardShows(host, () => costText(host).includes(i18n.t('generationCommon.batchPlan.estCostPartUnknownCount', { count: 4 })))
  })
})

it('一行要发两份（先出首帧再出视频）、视频估不出：按行数，和「生成 2 项」数同一样东西，也不说整行都没价', async () => {
  const host = mountCard()
  bridge.prices.set('a1', quote(4)).set('b1', quote(4))
  const request = (nodeId: string) => ({ vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: '', extras: { nodeId, modelKey: 'm' } } }) as unknown as VendorPriceRequest
  void useSpendConfirmStore.getState().requestConfirm({
    title: 'batch', message: '', kind: 'generation',
    planRows: ['a', 'b'].map((id) => ({ id, label: id, checked: true })),
    price: [{ rowId: 'a', request: request('a1') }, { rowId: 'a', request: null }, { rowId: 'a', request: null }, { rowId: 'b', request: request('b1') }, { rowId: 'b', request: null }],
  })
  await cardShows(host, () => costText(host).includes(i18n.t('generationCommon.batchPlan.estCostPartUnknownCount', { count: 2 })))
})

describe('同一张卡的英文', () => {
  it('en: the itemized card prints the same total as the batch bar', async () => {
    await i18n.changeLanguage('en')
    const { host } = await openCard([quote(4), quote(6), null])
    const total = priceTotalsText(sumPricesByUnit([{ vendorKey: 'apimart', price: quote(4) }, { vendorKey: 'apimart', price: quote(6) }, { vendorKey: 'apimart', price: null }]), 'en', getSendCostUnit(), i18n.t.bind(i18n)).amount
    await cardShows(host, () => costText(host).includes(total!))
    expect(costText(host)).toContain(i18n.t('generationCommon.batchPlan.estCostUnknownCount', { count: 1 }))
  })
})
