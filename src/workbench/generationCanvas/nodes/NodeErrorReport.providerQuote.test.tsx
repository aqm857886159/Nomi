// @vitest-environment jsdom
// 服务商回 400 拒了生成、又没点名参数时，节点卡如实说被拒、把它的原话摆在正文里（2026-12-15 秘塔付费样片：
// 真原因是我们发的 Idempotency-Key 超长，旧卡却说「参数不被接受」、叫创作者去查比例 / 尺寸）。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { encodeStructuredErrorMessage } from '../../../../electron/shared/vendorFailure'
import { NodeErrorReport } from './NodeErrorReport'
import { describeSurfaceFailure } from '../../observability/classifyError'

const SUBMIT_URL = 'https://api.apimart.ai/v1/videos/generations'
const METASO = 'Idempotency-Key 不能超过 128 个字符 (2013)'

/** 节点存的 node.error 的真实形状：IPC 外壳 + 结构化标记 + vendorHttp 的诊断句（字段照 vendorHttp 回话分支）。 */
function vendor400(upstreamMsg: string, extra: Record<string, unknown> = {}): string {
  const structured = { vendorKey: 'apimart', method: 'POST', url: SUBMIT_URL, httpStatus: 400, upstreamMsg, category: 'input', retryable: false, ...extra }
  return `Error invoking remote method 'nomi:tasks:run': Error: ${encodeStructuredErrorMessage(structured, `Provider request failed (HTTP 400) at apimart POST ${SUBMIT_URL}: ${upstreamMsg}`)}`
}

let host: HTMLDivElement
let root: Root

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  Object.assign(host.style, { position: 'relative', width: '320px', height: '240px' })
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function renderCard(message: string) {
  await act(async () => root.render(<MantineProvider env="test">
    <NodeErrorReport message={message} nodeId="failed-shot" onRetry={vi.fn<() => void>()} />
  </MantineProvider>))
  const card = host.querySelector('[role="alert"]') as HTMLElement
  const body = card.querySelector('.nowheel.overflow-y-auto') as HTMLElement
  return { card, body, quote: card.querySelector('[data-provider-quote]') }
}

const quoteLabel = () => i18n.t('generationCommon.error.providerMessage')
const occurrences = (text: string, part: string) => text.split(part).length - 1
const rejectedReason = () => i18n.t('generationCommon.observability.error.requestRejected.reason')
const inputReason = () => i18n.t('generationCommon.observability.error.input.reason')

describe('服务商 400、没点名参数：如实说被拒，原话进正文', () => {
  it('秘塔真实回包：不说「参数不被接受」、不叫人查比例 / 尺寸，原话标明出处摆在正文', async () => {
    const { card, body, quote } = await renderCard(vendor400(METASO))
    expect(card.getAttribute('aria-label')).toContain(rejectedReason())
    expect(card.textContent).not.toContain(inputReason())
    expect(card.textContent).not.toMatch(/比例|尺寸/)
    expect(quote?.textContent).toBe(`${quoteLabel()}${METASO}`)
    expect(body.contains(quote)).toBe(true)
    // 收起态的正文里没有 IPC 外壳和诊断句（那些只在技术详情）
    expect(body.textContent).not.toMatch(/Error invoking remote method|Provider request failed|HTTP 400|apimart\.ai/)
    // 原话就在旁边，说明才可以叫人照原话改；而且不预设一定改得了（秘塔那次是我们自己的请求头，创作者改不了）。
    expect(body.textContent).toContain(i18n.t('generationCommon.observability.error.requestRejected.hintBesideQuote'))
  })

  it('原话只在技术详情里的界面（describeSurfaceFailure 的调用方）：说明指向技术详情，不叫人照一句看不到的原话改', async () => {
    const surface = describeSurfaceFailure(vendor400(METASO))
    expect(surface.hint).toBe(i18n.t('generationCommon.observability.error.requestRejected.hintDetails'))
    expect(surface.hint).toContain(i18n.t('generationCommon.error.technicalDetails'))
    // 与节点卡同一份主次：主换个模型、次重试（Agent 条照这份摆按钮）
    expect([surface.primary, surface.secondary]).toEqual(['switch-model', 'retry'])
  })

  it('主按钮不是「重试」（原样重发多半还被拒）：主 = 换个模型，重试留作次动作', async () => {
    const { card } = await renderCard(vendor400(METASO))
    const buttons = Array.from(card.querySelectorAll('button')).map((button) => button.textContent?.trim())
    expect(buttons.at(-1)).toBe(i18n.t('generationCommon.observability.action.switchModel.main'))
    expect(buttons).not.toContain(i18n.t('generationCommon.observability.action.retry.main'))
    expect(buttons).toContain(i18n.t('generationCommon.observability.action.retry.alt'))
  })

  it('原话只出现一处：展开技术详情后，详情里只有原始报错，不再挂第二份「服务商原话」', async () => {
    const { card } = await renderCard(vendor400(METASO))
    const toggle = Array.from(card.querySelectorAll('button')).find((button) => button.textContent?.trim() === i18n.t('generationCommon.error.technicalDetails'))!
    await act(async () => toggle.click())
    const details = card.querySelector('pre')!
    expect(details.textContent).toContain('Provider request failed (HTTP 400)')
    expect(details.textContent).not.toContain(quoteLabel())
    expect(occurrences(card.textContent ?? '', quoteLabel())).toBe(1)
  })

  it('上游码点名了参数：仍说「参数不被接受」，原话同样在正文', async () => {
    const said = "Invalid value: '4096x4096'. Supported values are: '1024x1024', '1024x1536', '1536x1024', and 'auto'."
    const { card, quote } = await renderCard(vendor400(said, { upstreamCode: 'invalid_value' }))
    expect(card.getAttribute('aria-label')).toContain(inputReason())
    expect(quote?.textContent).toBe(`${quoteLabel()}${said}`)
  })

  it.each([
    ['整页 HTML', '<html><head><title>400 Bad Request</title></head><body><h1>400 Bad Request</h1></body></html>'],
    ['堆栈', 'TypeError: Cannot read properties of undefined (reading \'size\')\n    at handler (/srv/app/index.js:12:5)'],
    ['我们自己的占位', '(no detail from provider)'],
  ])('技术文本不进正文（%s）：不摆原话，说明也不指向一句不存在的原话', async (_label, upstreamMsg) => {
    const { card, quote } = await renderCard(vendor400(upstreamMsg))
    expect(card.getAttribute('aria-label')).toContain(rejectedReason())
    expect(quote).toBeNull()
    expect(card.textContent).toContain(i18n.t('generationCommon.observability.error.requestRejected.hintNoDetail'))
    expect(card.textContent).not.toContain(i18n.t('generationCommon.observability.error.requestRejected.hint'))
  })

  it('别的类不在正文摆原话（限流的原话仍只在技术详情）', async () => {
    const quota = encodeStructuredErrorMessage(
      { vendorKey: 'apimart', method: 'POST', url: SUBMIT_URL, httpStatus: 429, upstreamMsg: '官方算力限制，请等待一段时间后再进行使用', category: 'quota', retryable: true },
      `Provider request failed (HTTP 429) at apimart POST ${SUBMIT_URL}: 官方算力限制，请等待一段时间后再进行使用`,
    )
    const { quote } = await renderCard(quota)
    expect(quote).toBeNull()
  })
})

describe('长原话：默认收两行，放不下才给「展开」，点开看全文', () => {
  const LONG = 'We could not parse the JSON body of your request. (HINT: This likely means you aren\'t using your HTTP library correctly. '
    + 'The OpenAI API expects a JSON payload, but what was sent was not valid JSON. If you have trouble figuring out how to fix this, '
    + 'please contact us through our help center at help.openai.com.)'

  function measureAs(overflowing: boolean) {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return overflowing && this.classList.contains('line-clamp-2') ? 80 : 32
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(32)
  }

  it('放不下：收两行 + 「展开」；点开去掉收行、全文都在；再点收回', async () => {
    measureAs(true)
    const { quote } = await renderCard(vendor400(LONG))
    const text = quote!.querySelector('p')!
    expect(text.className).toContain('line-clamp-2')
    expect(text.textContent).toBe(`${quoteLabel()}${LONG}`)
    const toggle = quote!.querySelector('button')!
    expect(toggle.textContent).toBe(i18n.t('generationCommon.error.quoteExpand'))
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await act(async () => toggle.click())
    expect(text.className).not.toContain('line-clamp-2')
    expect(toggle.textContent).toBe(i18n.t('generationCommon.error.quoteCollapse'))
    // 展开不撑破卡：原话在自己的框里滚，「收起」是框里最后一行、不收缩（真窗几何见 ★9 截图）。
    expect(text.className).toContain('overflow-y-auto')
    expect(quote!.lastElementChild).toBe(toggle)
    expect(toggle.className).toContain('shrink-0')
    await act(async () => toggle.click())
    expect(text.className).toContain('line-clamp-2')
  })

  it('放得下：不给「展开」（不摆一颗点了没变化的钮）', async () => {
    measureAs(false)
    const { quote } = await renderCard(vendor400(METASO))
    expect(quote!.querySelector('button')).toBeNull()
  })
})
