// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { toast } from '../../ui/toast'
import { buildSearchResult } from '../../../electron/connectors/referenceSearch'
import douyin from '../../../electron/connectors/__fixtures__/douyin-search.json'
import { formatTikhubErrorMessage } from '../../../electron/shared/contracts/tikhubErrorKinds'
import type { ReferencePlatform, ReferenceSearchQuery } from '../../../electron/shared/contracts/referenceSearch'
import { DEFAULT_REFERENCE_FILTERS, useReferenceFilters } from './referenceFilters'
import { FindReferencePanel } from './FindReferencePanel'

vi.mock('../../ui/toast', () => ({ toast: vi.fn() }))

const search = vi.fn(async ({ platform, keyword, effectiveKeyword }: ReferenceSearchQuery) =>
  buildSearchResult(platform, {}, keyword, effectiveKeyword ?? keyword))
const importReference = vi.fn(async () => ({ asset: {} }))
const share = vi.fn()
const host = document.body.appendChild(document.createElement('div'))
let root: ReturnType<typeof createRoot>

afterEach(() => {
  act(() => root.unmount())
  localStorage.removeItem('nomi:reference-filters:v1')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function open(platform: ReferencePlatform) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('nomiDesktop', { connector: { tikhub: { searchReferences: search, importReference } } })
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
