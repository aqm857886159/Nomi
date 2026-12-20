// @vitest-environment jsdom
// Agent 错误条上不摆服务商原话，所以说明不能叫人「照原话改」——说的东西界面上要找得到（12-16 协调第 3 点）。
// 秘塔真实回包（我们自己发的 Idempotency-Key 超长被拒）喂进错误条：说明指向「技术详情」，那颗开关就在条上，
// 点开里面真有那句原话；条上别处没有原话；主按钮「换个模型」、次「仍要重试」（与节点卡同一份主次）。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { encodeStructuredErrorMessage } from '../../../../electron/shared/vendorFailure'
import { V4ErrorBar } from './AgentPanelV4Receipt'

const SUBMIT_URL = 'https://api.apimart.ai/v1/videos/generations'
const METASO = 'Idempotency-Key 不能超过 128 个字符 (2013)'
const RAW = `Error invoking remote method 'nomi:tasks:run': Error: ${encodeStructuredErrorMessage(
  { vendorKey: 'apimart', method: 'POST', url: SUBMIT_URL, httpStatus: 400, upstreamMsg: METASO, category: 'input', retryable: false },
  `Provider request failed (HTTP 400) at apimart POST ${SUBMIT_URL}: ${METASO}`,
)}`

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

describe.each(['zh-CN', 'en'])('Agent 错误条，服务商拒了请求（%s）', (locale) => {
  it('说明指向技术详情、开关就在条上、点开有原话；条上别处没有原话；主换个模型、次仍要重试', async () => {
    await i18n.changeLanguage(locale)
    await act(async () => root.render(<MantineProvider env="test"><V4ErrorBar reason={RAW} raw={RAW} onAction={vi.fn()} /></MantineProvider>))
    const bar = host.querySelector('[data-v4-block="errorbar"]') as HTMLElement
    const detailsLabel = i18n.t('generationCommon.error.technicalDetails')
    expect(bar.textContent).toContain(i18n.t('generationCommon.observability.error.requestRejected.hintDetails'))
    expect(i18n.t('generationCommon.observability.error.requestRejected.hintDetails')).toContain(detailsLabel)
    expect(bar.textContent).not.toContain(i18n.t('generationCommon.observability.error.requestRejected.hintBesideQuote'))
    expect(bar.textContent).not.toContain(METASO)

    const buttons = Array.from(bar.querySelectorAll('button'))
    expect(buttons[0].textContent?.trim()).toBe(i18n.t('generationCommon.observability.action.switchModel.main'))
    expect(buttons[1].textContent?.trim()).toBe(i18n.t('generationCommon.observability.action.retry.alt'))
    const toggle = buttons.find((button) => button.textContent?.trim() === detailsLabel)
    expect(toggle).toBeDefined()
    await act(async () => toggle!.click())
    expect(bar.querySelector('pre')?.textContent).toContain(METASO)
  })
})
