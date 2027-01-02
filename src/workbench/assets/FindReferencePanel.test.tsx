// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { tabbable } from 'tabbable'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { toast } from '../../ui/toast'
import { buildSearchResult } from '../../../electron/connectors/referenceSearch'
import douyin from '../../../electron/connectors/__fixtures__/douyin-search.json'
import { formatTikhubErrorMessage } from '../../../electron/shared/contracts/tikhubErrorKinds'
import type { ReferencePlatform, ReferenceSearchQuery } from '../../../electron/shared/contracts/referenceSearch'
import { DEFAULT_REFERENCE_FILTERS, useReferenceFilters } from './referenceFilters'
import type { VendorPricePreview, VendorPriceRequest } from '../../../electron/shared/contracts/vendorPricePreview'
import { setAssistantModelPref } from '../ai/assistantModelPref'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { buildTranslatePrompt } from './promptTranslate'
import { FindReferencePanel } from './FindReferencePanel'

vi.mock('../../ui/toast', () => ({ toast: vi.fn() }))

const search = vi.fn(async ({ platform, keyword, effectiveKeyword }: ReferenceSearchQuery) =>
  buildSearchResult(platform, {}, keyword, effectiveKeyword ?? keyword))
const importReference = vi.fn(async () => ({ asset: {} }))
const share = vi.fn()
const host = document.body.appendChild(document.createElement('div'))
let root: ReturnType<typeof createRoot>
let session: ProjectSessionTestHarness | undefined

afterEach(() => {
  act(() => root.unmount())
  if (session) {
    session.dispose()
    session = undefined
    setAssistantModelPref(null)
  }
  localStorage.removeItem('nomi:reference-filters:v1')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function open(platform: ReferencePlatform, extraBridge: Record<string, unknown> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('nomiDesktop', { ...extraBridge, connector: { tikhub: { searchReferences: search, importReference } } })
  root = createRoot(host)
  act(() => root.render(
    <MantineProvider env="test">
      <FindReferencePanel projectId="reference-1" filters={{ ...DEFAULT_REFERENCE_FILTERS, platform }} onFiltersChange={() => undefined}
        onShareLink={share} onImported={() => undefined} onNeedKey={() => undefined} />
    </MantineProvider>,
  ))
  return host.querySelector('input')!
}

function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const enter = (input: HTMLInputElement, isComposing = false) =>
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true }))

it('按平台在第一次搜索前显示真实基础价，不用便宜平台的价格顶替', () => {
  open('douyin')
  expect(host.textContent).toContain('$0.01')
  expect(search).not.toHaveBeenCalled()
})

it('拼音选字不花钱，确认后只搜索一次；粘贴链接不走关键词检索', async () => {
  const input = open('xhs')
  type(input, '日落')
  await act(async () => { enter(input, true) })
  expect(search).not.toHaveBeenCalled()
  await act(async () => { enter(input); enter(input) })
  expect(search).toHaveBeenCalledTimes(1)
  expect(search.mock.calls[0][0]).toMatchObject({ platform: 'xhs', keyword: '日落' })
  type(input, 'https://v.douyin.com/example/')
  expect(host.querySelector('[data-reference-price]')).toBeNull()
  expect(host.querySelector('[data-reference-link-price]')?.textContent).toMatch(/\$0\.005.*\$0\.001/)
  await act(async () => { enter(input) })
  expect(share).toHaveBeenCalledExactlyOnceWith('https://v.douyin.com/example/')
  expect(search).toHaveBeenCalledTimes(1)
})

it('分享报价与第一条链接同平台，错误链接不计价也不请求', async () => {
  const input = open('douyin')
  type(input, '抖音海外版 https://vm.tiktok.com/t/abc/')
  const price = () => host.querySelector('[data-reference-link-price]')?.textContent
  expect(price()).toContain('$0.001')
  expect(price()).not.toContain('$0.005')
  type(input, 'https://example.org/?ref=tiktok.com')
  expect(price()).toContain('识别不到')
  expect(price()).not.toMatch(/[$¥]/)
  await act(async () => { enter(input) })
  expect(share).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})

it('TikTok 没有可用的本地翻译时保留中文原词、不发请求，补英文后才搜', async () => {
  vi.stubGlobal('Translator', undefined)
  const input = open('tiktok')
  type(input, '日落')
  await act(async () => { enter(input) })
  expect(search).not.toHaveBeenCalled()
  expect(input.value).toBe('日落')
  const replacement = host.querySelector<HTMLInputElement>('[data-reference-english]')!
  type(replacement, 'sunset')
  await act(async () => { enter(replacement) })
  expect(search).toHaveBeenCalledTimes(1)
  expect(search.mock.calls[0][0]).toMatchObject({ platform: 'tiktok', keyword: '日落', effectiveKeyword: 'sunset' })
  expect(replacement.value).toBe('sunset')
  expect(host.querySelector('[data-reference-previous]')).toBeNull()
  type(replacement, 'evening')
  expect(host.querySelector('[data-reference-previous]')?.textContent).toContain('sunset')
  expect(host.querySelector('[data-reference-widen]')).toBeNull()
  expect(search).toHaveBeenCalledTimes(1)
})

it('已安装的本机翻译在搜索前只预填，用户修改后才按确认词查一次', async () => {
  vi.useFakeTimers()
  const destroy = vi.fn()
  const translate = vi.fn(async () => 'sunset')
  const create = vi.fn(async () => ({ translate, destroy }))
  vi.stubGlobal('Translator', { availability: async () => 'available', create })
  const input = open('tiktok')
  type(input, '日落')
  await act(async () => { await vi.advanceTimersByTimeAsync(300) })
  const english = host.querySelector<HTMLInputElement>('[data-reference-english]')!
  expect(english.value).toBe('sunset')
  expect(destroy).toHaveBeenCalledOnce()
  expect(search).not.toHaveBeenCalled()
  type(english, 'ocean sunset')
  await act(async () => { enter(english) })
  expect(search).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    keyword: '日落', effectiveKeyword: 'ocean sunset', countryCode: 'US', periodDays: 30,
  }))
  expect(english.value).toBe('ocean sunset')
  expect(host.querySelector('[data-reference-previous]')).toBeNull()
})

const preference = { vendorKey: 'vendor-a', modelKey: 'text-42' }
const estimate = {
  origin: 'snapshot', source: 'fixture', kind: 'rough', mediaKind: 'text', vendorName: 'Vendor A',
  basis: 'official-token', sourceReason: 'token', asOf: '2026-12-25', unit: 'usd', usd: 0.007,
} as const
const translationButton = () => host.querySelector<HTMLButtonElement>('[data-reference-translate]')!
const englishWord = () => host.querySelector<HTMLInputElement>('[data-reference-english]')!
const priceLine = () => host.querySelector('[data-reference-translation-price]')?.textContent
const clickTranslation = async () => {
  const button = translationButton()
  expect(button, '应有独立的翻译操作').not.toBeNull()
  await act(async () => { button.click(); await vi.dynamicImportSettled() })
}

async function translationPanel() {
  const price = vi.fn(async (_input: VendorPriceRequest): Promise<VendorPricePreview | null> => estimate)
  const textBrain = vi.fn(async (_input?: typeof preference & { strict?: boolean }) => ({
    ok: true, brain: { vendor: preference.vendorKey, modelKey: preference.modelKey },
  }))
  const runTextStream = vi.fn(async (_input: { streamId: string; vendor: string; request: VendorPriceRequest['request'] }) => undefined)
  const cancelTextStream = vi.fn(async (_id: string) => undefined)
  let receive: (value: unknown) => void = () => undefined
  const onTextEvent = (_id: string, listener: typeof receive) => {
    receive = listener
    return () => { receive = () => undefined }
  }
  const input = open('tiktok', {
    modelCatalog: { listModels: async () => [{ ...preference, kind: 'text', availability: { usable: true } }] },
    promptLibrary: { textBrain },
    onboarding: { vendorPricePreview: price },
    tasks: { runTextStream, cancelTextStream, onTextEvent },
  })
  setAssistantModelPref(preference)
  const project = createProjectSessionTestHarness()
  session = project
  await project.open('reference-1')
  const done = async (text: string, finishReason = 'stop') => {
    const result = { status: 'succeeded', finishReason, raw: { choices: [{ message: { content: text } }] } }
    await act(async () => { receive({ type: 'done', result }) })
  }
  return { input, project, price, textBrain, runTextStream, cancelTextStream, done }
}

it('中英混输只按确认的模型译成英文，本机晚回、连击和回车都不能替用户发单', async () => {
  let release!: (text: string) => void
  const late = new Promise<string>((resolve) => { release = resolve })
  const destroy = vi.fn()
  const create = vi.fn(async () => ({ translate: () => late, destroy }))
  vi.stubGlobal('Translator', { availability: async () => 'available', create })
  const { input, price, textBrain, runTextStream, done } = await translationPanel()
  vi.useFakeTimers()
  const term = 'AI 视频 ad'
  type(input, term)
  await act(async () => { await vi.advanceTimersByTimeAsync(300); enter(input, true); enter(input) })
  vi.useRealTimers()
  expect(create).toHaveBeenCalledOnce()
  expect(textBrain).not.toHaveBeenCalled()
  await clickTranslation()
  expect(textBrain).toHaveBeenCalledExactlyOnceWith({ ...preference, strict: true })
  expect(priceLine()).toMatch(/Vendor A.*text-42.*\$0\.007/)
  await act(async () => {
    release('late answer')
    enter(englishWord())
    translationButton().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
  })
  expect(destroy).toHaveBeenCalledOnce()
  expect(englishWord().value).toBe('')
  expect(runTextStream).not.toHaveBeenCalled()
  const confirm = translationButton()
  await act(async () => { confirm.click(); confirm.click() })
  const request = { kind: 'prompt_refine', prompt: buildTranslatePrompt(term, 'zh-to-en', 0), extras: { modelKey: 'text-42' } }
  expect(price.mock.calls.map(([item]) => item)).toEqual(Array(2).fill({ vendorKey: 'vendor-a', request }))
  expect(runTextStream).toHaveBeenCalledExactlyOnceWith({
    vendor: 'vendor-a', streamId: expect.any(String),
    request: { ...request, extras: { ...request.extras, projectId: 'reference-1' } },
  })
  expect(priceLine()).toContain('text-42')
  await done('AI video ad')
  expect(englishWord().value).toBe('AI video ad')
  expect(input.value).toBe(term)
  expect(search).not.toHaveBeenCalled()
  type(englishWord(), 'edited video ad')
  await act(async () => { enter(englishWord()) })
  expect(search).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ keyword: term, effectiveKeyword: 'edited video ad' }))
})

it('切换语言只重排报价，保留金额，不重新询价或发起翻译', async () => {
  const { input, price, runTextStream } = await translationPanel()
  const original = i18n.language
  type(input, '场景灯光')
  await clickTranslation()
  expect(priceLine()).toMatch(/约.*\$0\.007/)
  try {
    await act(async () => { await i18n.changeLanguage('en') })
    expect(priceLine()).toMatch(/about.*\$0\.007/i)
    expect(price).toHaveBeenCalledTimes(1)
    expect(runTextStream).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
  } finally {
    await act(async () => { await i18n.changeLanguage(original) })
  }
})

it('确认沿用报价时的原请求，切语言不能换指令或触发额外搜索', async () => {
  const { input, price, runTextStream, done } = await translationPanel()
  const previous = i18n.language
  type(input, '雨后的街景')
  await clickTranslation()
  const original = price.mock.calls[0]![0]
  try {
    await act(async () => { await i18n.changeLanguage('en') })
    await clickTranslation()
    expect(price.mock.calls.map(([row]) => row)).toEqual([original, original])
    expect(runTextStream).toHaveBeenCalledOnce()
    expect(runTextStream.mock.calls[0]![0].request).toMatchObject(original.request)
    await done('wet street')
    expect(englishWord().value).toBe('wet street')
    expect(search).not.toHaveBeenCalled()
  } finally {
    await act(async () => { await i18n.changeLanguage(previous) })
  }
})

it('组合键回车既不确认翻译也不替用户搜索', async () => {
  const { input, runTextStream } = await translationPanel()
  type(input, '冬天的街道')
  await clickTranslation()
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
    const init = { key: 'Enter', bubbles: true, cancelable: true, [modifier]: true }
    expect(translationButton().dispatchEvent(new KeyboardEvent('keydown', init))).toBe(false)
  }
  expect(runTextStream).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})

it('组合键空格在翻译确认与付费检索键上都被拦下，单按空格和回车仍可确认', async () => {
  const { input, runTextStream } = await translationPanel()
  type(input, '冬天的街道')
  await clickTranslation()
  const confirm = translationButton()
  confirm.focus()
  for (const modifier of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey'] as const) {
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, [modifier]: true })
    expect(confirm.dispatchEvent(event), `modifier ${modifier} + Space should be prevented`).toBe(false)
  }
  expect(confirm.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))).toBe(true)
  expect(confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))).toBe(true)
  type(englishWord(), 'winter street')
  const searchButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === i18n.t('assetLibrary.findReference.search'),
  )!
  expect(searchButton.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', shiftKey: true, bubbles: true, cancelable: true }))).toBe(false)
  expect(searchButton.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))).toBe(true)
  expect(runTextStream).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})

it('无模型、无价、换供应商、同显示价下原值变动或项目重开都不能沿用旧确认', async () => {
  const { input, project, price, textBrain, runTextStream } = await translationPanel()
  type(input, '素材 @[asset:private]')
  await clickTranslation()
  expect(textBrain).not.toHaveBeenCalled()
  type(input, '夜景')
  setAssistantModelPref(null)
  await clickTranslation()
  expect(textBrain).not.toHaveBeenCalled()
  setAssistantModelPref(preference)
  price.mockResolvedValueOnce(null)
  await clickTranslation()
  expect(priceLine()).toBeUndefined()
  expect(host.textContent).toContain(i18n.t('assetLibrary.findReference.translateReason.price'))
  await clickTranslation()
  textBrain.mockResolvedValueOnce({ ok: true, brain: { vendor: 'vendor-b', modelKey: 'text-42' } })
  await clickTranslation()
  expect(priceLine()).toBeUndefined()
  await clickTranslation()
  price.mockResolvedValueOnce({ ...estimate, usd: 0.007001 })
  await clickTranslation()
  expect(priceLine()).toBeUndefined()
  expect(host.textContent).toContain(i18n.t('assetLibrary.findReference.translateReason.changed'))
  await clickTranslation()
  act(() => { setAssistantModelPref({ ...preference, modelKey: 'text-43' }); setAssistantModelPref(preference) })
  expect(priceLine()).toBeUndefined()

  const holdPrice = async () => {
    let release!: (quote: VendorPricePreview) => void
    price.mockImplementationOnce(() => new Promise<VendorPricePreview>((resolve) => { release = resolve }))
    await clickTranslation()
    return () => release(estimate)
  }
  const oldTerm = await holdPrice()
  type(input, '清晨')
  type(input, '夜景')
  await act(async () => { oldTerm() })
  expect(priceLine()).toBeUndefined()
  await clickTranslation()
  const oldProject = await holdPrice()
  await act(async () => { await project.open('other'); await project.open('reference-1'); oldProject() })
  expect(priceLine()).toBeUndefined()
  expect(runTextStream).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})

it('停止后说明结果不明，不重发，截断和手填后的迟到结果都不能覆盖输入', async () => {
  const { input, runTextStream, cancelTextStream, done } = await translationPanel()
  type(input, '日出')
  const cancel = async () => act(async () => { host.querySelector<HTMLButtonElement>('[data-reference-translate-cancel]')!.click() })
  await clickTranslation()
  await cancel()
  expect(runTextStream).not.toHaveBeenCalled()
  await clickTranslation()
  await clickTranslation()
  await cancel()
  expect(cancelTextStream).toHaveBeenCalledExactlyOnceWith(runTextStream.mock.calls[0][0].streamId)
  expect(runTextStream).toHaveBeenCalledOnce()
  const uncertain = i18n.t('assetLibrary.findReference.translateReason.uncertain')
  expect(host.textContent).toContain(uncertain)
  await clickTranslation()
  expect(runTextStream).toHaveBeenCalledOnce()
  await clickTranslation()
  await done('sunri', 'length')
  expect(englishWord().value).toBe('')
  expect(host.textContent).toContain(i18n.t('assetLibrary.findReference.translateReason.failed'))
  runTextStream.mockRejectedValueOnce(new Error('private transport detail'))
  await clickTranslation()
  await clickTranslation()
  expect(host.textContent).toContain(uncertain)
  expect(host.textContent).not.toContain('private transport detail')
  await clickTranslation()
  await clickTranslation()
  type(englishWord(), 'manual')
  await done('late')
  expect(cancelTextStream).toHaveBeenCalledTimes(2)
  expect(host.textContent).not.toContain(uncertain)
  expect(englishWord().value).toBe('manual')
  expect(search).not.toHaveBeenCalled()
})

it('翻译询价、取消和停止都回到英文，下一次 Tab 先到取消，选字和连按不确认', async () => {
  const { input, runTextStream, done } = await translationPanel()
  type(input, '海边小屋')
  const english = englishWord()
  const cancel = () => host.querySelector<HTMLButtonElement>('[data-reference-translate-cancel]')!
  const click = async (button: HTMLButtonElement) => act(async () => {
    button.focus()
    button.click()
    await vi.dynamicImportSettled()
  })
  await click(translationButton())
  expect(document.activeElement).toBe(english)
  // jsdom 27 groups compound selector matches by tag. Use tabbable's DOM traversal for real order.
  const order = tabbable(host, { displayCheck: 'none', getShadowRoot: true })
  const next = order.indexOf(english) + 1
  expect(next).toBeGreaterThan(0)
  expect(order[next]).toBe(cancel())
  expect(order[next + 1]).toBe(translationButton())
  await act(async () => { enter(english, true); enter(english) })
  const confirm = translationButton()
  for (const key of ['Enter', ' ']) {
    for (const extra of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }]) {
      expect(confirm.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }))).toBe(false)
    }
    expect(confirm.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))).toBe(true)
  }
  await click(cancel())
  expect(document.activeElement).toBe(english)
  expect(priceLine()).toBeUndefined()
  expect(runTextStream).not.toHaveBeenCalled()
  await click(translationButton())
  await click(translationButton())
  expect(document.activeElement).toBe(english)
  await click(cancel())
  expect(document.activeElement).toBe(english)
  await done('seaside home')
  expect(english.value).toBe('')
  expect(runTextStream).toHaveBeenCalledOnce()
  expect(search).not.toHaveBeenCalled()
})

it('取价时可以取消，原词改写后迟到的报价不抢焦点', async () => {
  const { input, price, runTextStream } = await translationPanel()
  type(input, '海边日落')
  let release!: (quote: VendorPricePreview) => void
  price.mockImplementation(() => new Promise<VendorPricePreview>((resolve) => { release = resolve }))
  await clickTranslation()
  const cancel = host.querySelector<HTMLButtonElement>('[data-reference-translate-cancel]')
  expect(cancel?.disabled).toBe(false)
  await act(async () => { cancel!.focus(); cancel!.click(); release(estimate) })
  expect(document.activeElement).toBe(englishWord())
  expect(priceLine()).toBeUndefined()
  await clickTranslation()
  input.focus()
  type(input, '沙漠星空')
  await act(async () => { release(estimate) })
  expect(document.activeElement).toBe(input)
  expect(priceLine()).toBeUndefined()
  expect(runTextStream).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})

it('广告筛选跟随项目，重新挂载仍恢复，搜索词不落存储', async () => {
  function Project({ id }: { id: string }) {
    const [filters, update] = useReferenceFilters(id)
    return (
      <MantineProvider env="test">
        <button data-set-ad type="button" onClick={() => update({ platform: 'tiktok', countryCode: 'GB', objective: 4, periodDays: 7 })} />
        <FindReferencePanel key={id} projectId={id} filters={filters} onFiltersChange={update}
          onShareLink={share} onImported={() => undefined} onNeedKey={() => undefined} />
      </MantineProvider>
    )
  }
  open('douyin')
  const show = async (id: string) => {
    await act(async () => { root.render(<Project id={id} />) })
    return host.querySelector<HTMLInputElement>('input[type="search"]')!
  }
  await show('A')
  await act(async () => { host.querySelector<HTMLButtonElement>('[data-set-ad]')!.click() })
  const b = await show('B')
  expect(host.querySelector('[data-reference-country]')).toBeNull()
  await act(async () => { host.querySelector<HTMLButtonElement>('[data-platform="xhs"]')!.click() })
  type(b, '日落')
  await act(async () => { enter(b) })
  expect(search.mock.calls[0][0]).toEqual({ platform: 'xhs', keyword: '日落' })

  act(() => root.unmount())
  root = createRoot(host)
  const a = await show('A')
  expect(a.value).toBe('')
  expect(host.querySelector<HTMLInputElement>('[data-reference-country]')?.value).toBe('GB')
  type(a, 'sunset')
  await act(async () => { enter(a) })
  expect(search.mock.calls[1][0]).toEqual({ platform: 'tiktok', keyword: 'sunset', countryCode: 'GB', objective: 4, periodDays: 7 })
  await show('B')
  expect(host.querySelector('[data-platform="xhs"]')?.getAttribute('aria-pressed')).toBe('true')
  expect(localStorage.getItem('nomi:reference-filters:v1')).not.toMatch(/sunset|日落/)
})

it('断线不会自动重发或假装零结果，手动恢复后双击只导入一份', async () => {
  const input = open('douyin')
  type(input, '日落')
  search.mockRejectedValueOnce(new Error(formatTikhubErrorMessage('no-route', 'offline')))
  await act(async () => { enter(input) })
  expect(search).toHaveBeenCalledTimes(1)
  expect(toast).toHaveBeenCalledWith(i18n.t('assetLibrary.pasteLink.errNoRoute'), 'error')
  expect(host.textContent).not.toContain(i18n.t('assetLibrary.findReference.noResultTitle'))

  const real = buildSearchResult('douyin', douyin, '日落', '日落')
  const item = { ...real.items[0], coverUrl: '', pageUrl: '' }
  search.mockResolvedValueOnce({ ...real, items: [item] })
  await act(async () => { enter(input) })
  const add = host.querySelector<HTMLButtonElement>('[data-added="false"]')!
  await act(async () => { add.click(); add.click() })
  expect(search).toHaveBeenCalledTimes(2)
  expect(importReference).toHaveBeenCalledExactlyOnceWith({ projectId: 'reference-1', platform: 'douyin', itemId: item.id })
  expect(add.disabled).toBe(true)
})
