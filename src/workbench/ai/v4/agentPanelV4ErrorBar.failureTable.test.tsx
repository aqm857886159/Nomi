// @vitest-environment jsdom
// 「失败动作只读一张表」对照表 #22–#28（Agent 错误条）：断言照 Nomi-coord/tmp/failure-actions/mapping.md 抄。
// 生成类失败（问题身份 generation.*）照动作表摆主次，和节点卡同一份；lane.* 这类面板级失败维持今天的按钮。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { LANE_ERROR_CODES, projectDomainProblem } from '../../../../electron/shared/observability/errorTaxonomy'
import { creatorSentenceOf, type LaneToolPublicFailure } from '../../../../electron/shared/agentLane/laneToolFailureEnvelope'
import { desktopT } from '../../../../electron/desktopStrings'
import { laneToolFailureSummary } from '../lane/laneToolFailureText'
import { describeSurfaceFailure } from '../../observability/classifyError'
import { generationFailureActions } from '../../observability/generationFailureActions'
import { FIVE_FAILURE_CASES, fiveFailureRaws, type FiveFailureCase } from '../../observability/testSupport/fiveFailures'
import { V4FlowRow } from './AgentPanelV4Panel'
import { V4ErrorBar, V4ToolFailureRow } from './AgentPanelV4Receipt'

let raws: Record<FiveFailureCase, string>
beforeAll(async () => { raws = await fiveFailureRaws() })

/** pi 那边模型请求抛出来的英文原文（没编码，分类器判不出是什么）。 */
const SDK_UNKNOWN = 'Cannot convert argument to a ByteString because the character at index 7 has a value of 26631 which is greater than 255.'

const tx = (key: string, options?: Record<string, unknown>) => String(i18n.t(key, options))
const label = {
  switchModel: () => tx('generationCommon.observability.action.switchModel.main'),
  retryAnyway: () => tx('generationCommon.observability.action.retry.alt'),
  modelAccess: () => tx('generationCommon.observability.action.modelAccess.main'),
  agentRetry: () => tx('agentPanelV4.retry'),
  openSettings: () => tx('agentPanelV4.errorOpenSettings'),
  copy: () => tx('generationCommon.error.copyDetails'),
  feedback: () => tx('generationCommon.error.feedback'),
  details: () => tx('generationCommon.error.technicalDetails'),
}
const T1 = () => tx('generationCommon.observability.error.submissionNotSent.reason')
const T3 = () => tx('generationCommon.observability.error.submissionNotSent.hint')

let host: HTMLDivElement
let root: Root
let modelTriggerClicks: number
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  Element.prototype.scrollIntoView = function scrollIntoView() {}
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  modelTriggerClicks = 0
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

/** 错误条摆在真面板的样子里：同一块 [data-v4-panel] 里有输入框旁那颗模型选择器。 */
async function renderBar(props: React.ComponentProps<typeof V4ErrorBar>) {
  await act(async () => root.render(
    <MantineProvider env="test">
      <div data-v4-panel="true">
        <V4ErrorBar {...props} />
        <button type="button" data-v4-control="model" aria-expanded="false" onClick={() => { modelTriggerClicks += 1 }}>model</button>
      </div>
    </MantineProvider>,
  ))
  const bar = host.querySelector<HTMLElement>('[data-v4-block="errorbar"]')!
  const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>('button'))
  return { bar, buttons, names: buttons.map((button) => button.textContent?.trim() ?? '') }
}

describe.each(['zh-CN', 'en'] as const)('Agent 错误条 · 守卫拦下（%s）', (locale) => {
  it('#22/#23 标题中性；#24 说明 = T3 全文；#25 主「换个模型」打开输入框旁模型选择器；#26 次「仍要重试」走 onAction；按钮共 5 颗', async () => {
    await i18n.changeLanguage(locale)
    const onAction = vi.fn()
    const { bar, buttons, names } = await renderBar({ reason: raws.guard, raw: raws.guard, onAction })
    const title = bar.querySelector('p')?.textContent ?? ''
    expect(title).toBe(tx('agentPanelV4.errorTurnFailed', { reason: T1() }))
    expect(title).toBe(locale === 'zh-CN' ? '这一轮没跑完：这次请求没有发出去，停在了这台电脑上' : 'This turn stopped: This request never left this computer')
    for (const stale of [tx('shotTable.status.failed'), '这次生成没有发出去', 'generation was never sent']) expect(bar.textContent).not.toContain(stale)

    const hint = bar.querySelectorAll('p')[1]?.textContent ?? ''
    expect(hint).toBe(T3())
    for (const banned of ['处理好之后可以换个模型，或直接重试', '扣费', '收费', 'charge', label.details()]) expect(hint).not.toContain(banned)

    expect(names).toEqual([label.switchModel(), label.retryAnyway(), label.copy(), label.feedback(), label.details()])
    expect(buttons[0].className).toMatch(/\bbg-nomi-danger\b/)
    for (const stale of [label.agentRetry(), label.openSettings()]) expect(names).not.toContain(stale)

    await act(async () => buttons[0].click())
    expect(modelTriggerClicks, '换个模型 = 打开输入框旁的模型选择器').toBe(1)
    expect(onAction, '换个模型不重来').not.toHaveBeenCalled()
    await act(async () => buttons[1].click())
    expect(onAction).toHaveBeenCalledTimes(1)
  })
})

describe('Agent 错误条 · 其余失败（#27/#28）：生成类与节点卡同一份主次', () => {
  /** Agent 条接得上的动作（换个模型 / 重试 / 去模型接入）照节点卡同一份主次；重试当主钮时仍读「重来」（今天的 onAction 文字）。 */
  const expected: Record<Exclude<FiveFailureCase, 'guard'>, () => string[]> = {
    rejected: () => [label.switchModel(), label.retryAnyway()],
    ratelimit: () => [label.agentRetry(), label.switchModel()],
    'insufficient-balance': () => [label.modelAccess(), label.retryAnyway()],
    // 结果不明（nomi.submission-unknown）不是生成类身份：维持今天的「重来」，不加次动作
    'unknown-result': () => [label.agentRetry()],
  }
  for (const kind of FIVE_FAILURE_CASES.filter((candidate) => candidate !== 'guard') as Exclude<FiveFailureCase, 'guard'>[]) {
    it(kind, async () => {
      const onAction = vi.fn()
      const { names } = await renderBar({ reason: raws[kind], raw: raws[kind], onAction })
      expect(names.slice(0, expected[kind]().length)).toEqual(expected[kind]())
      expect(names[expected[kind]().length], '主次之后紧跟复制详情').toBe(label.copy())
    })
  }

  it('主次的动作名与节点卡对同一条错误读回的一致（限 / 拒 / 余）', async () => {
    for (const kind of ['rejected', 'ratelimit', 'insufficient-balance'] as const) {
      const { bar } = await renderBar({ reason: raws[kind], raw: raws[kind], onAction: vi.fn() })
      const node = generationFailureActions(raws[kind])
      const agentAction = (attr: string) => bar.querySelector(`[${attr}]`)?.getAttribute(attr)
      const asAgent = (action: string | null) => action === 'open-model-access' ? 'open-settings' : action
      expect([agentAction('data-v4-failure-primary'), agentAction('data-v4-failure-secondary')]).toEqual([asAgent(node.primary), asAgent(node.secondary)])
    }
  })

  it('余额不足主「检查模型」= 原地开设置 › 模型', async () => {
    const opened: unknown[] = []
    const listener = (event: Event) => opened.push((event as CustomEvent).detail)
    window.addEventListener('nomi-open-settings', listener)
    try {
      const { buttons } = await renderBar({ reason: raws['insufficient-balance'], raw: raws['insufficient-balance'], onAction: vi.fn() })
      await act(async () => buttons[0].click())
      expect(opened).toEqual([{ tab: 'models' }])
    } finally {
      window.removeEventListener('nomi-open-settings', listener)
    }
  })

  it('#27 SDK 英文原文（没编码）仍判未知：主重试（「重来」）、次「换个模型」；不读回守卫文案', async () => {
    const onAction = vi.fn()
    const { bar, names } = await renderBar({ reason: SDK_UNKNOWN, raw: SDK_UNKNOWN, onAction })
    expect(names.slice(0, 2)).toEqual([label.agentRetry(), label.switchModel()])
    expect(bar.textContent).not.toContain(T1())
  })

  it('面板级 lane.* 失败（起不来 / 连不上）不进表：按钮维持今天的样子，没有次动作', async () => {
    const identity = projectDomainProblem('lane', LANE_ERROR_CODES[0])
    const { names, bar } = await renderBar({ reason: raws.guard, raw: raws.guard, localizedReason: 'x', identity, action: tx('agentPanelV4.reconnect'), onAction: vi.fn() })
    expect(names[0]).toBe(tx('agentPanelV4.reconnect'))
    expect(bar.querySelectorAll('[data-v4-failure-secondary]')).toHaveLength(0)
  })

  it('过程明细里的工具失败行不套这张表：工具调的是生成模型，不摆指向对话模型选择器的「换个模型」', async () => {
    for (const kind of ['guard', 'rejected'] as const) {
      await act(async () => root.render(<MantineProvider env="test"><V4ToolFailureRow reason={raws[kind]} raw={raws[kind]} onAction={vi.fn()} /></MantineProvider>))
      const row = host.querySelector<HTMLElement>('[data-v4-block="tool-error"]')!
      const rowNames = Array.from(row.querySelectorAll('button')).map((button) => button.textContent?.trim() ?? '')
      expect(rowNames, kind).not.toContain(label.switchModel())
      expect(row.querySelectorAll('[data-v4-failure-secondary]'), kind).toHaveLength(0)
    }
  })

  it.each(['zh-CN', 'en'] as const)('没做成的那一步带着写给创作者的整句：行上就是它，点开也只有它，不垫通用提示、不露内部码（%s）', async (locale) => {
    await i18n.changeLanguage(locale)
    const sentence = desktopT('export.assetUnreadable', { clips: tx('runtime.export.media.clip', { time: '0:03', name: '雨夜' }), formats: '' }, locale)
    const failure: LaneToolPublicFailure = { code: 'export_not_started', ...creatorSentenceOf(sentence) }
    await act(async () => root.render(<MantineProvider env="test"><V4ToolFailureRow reason={laneToolFailureSummary(tx, failure)} failure={failure} onAction={vi.fn()} /></MantineProvider>))
    const row = host.querySelector<HTMLElement>('[data-v4-block="tool-error"]')!
    expect(row.textContent).toContain(sentence)
    await act(async () => Array.from(row.querySelectorAll('button')).find((button) => button.textContent === tx('agentPanelV4.expand'))!.click())
    expect(row.querySelector('pre')!.textContent).toBe(sentence)
    expect(row.textContent).not.toContain(tx('agentPanelV4.errorCheckStatus'))
    expect(row.textContent).not.toContain(failure.code)
  })

  it('面板里找不到模型选择器时，「换个模型」去设置 › 模型，不留一颗点了没反应的按钮', async () => {
    await act(async () => root.render(<MantineProvider env="test"><V4ErrorBar reason={raws.guard} raw={raws.guard} onAction={vi.fn()} /></MantineProvider>))
    const opened: unknown[] = []
    const listener = (event: Event) => opened.push((event as CustomEvent).detail)
    window.addEventListener('nomi-open-settings', listener)
    try {
      await act(async () => host.querySelector<HTMLButtonElement>('[data-v4-failure-primary="switch-model"]')!.click())
      expect(opened).toEqual([{ tab: 'models' }])
    } finally {
      window.removeEventListener('nomi-open-settings', listener)
    }
  })
})

describe.each(['zh-CN', 'en'] as const)('Agent 错误条 · 上一环已经说清原因，下面不再写「没认出来」（%s）', (locale) => {
  it('附件不在项目里：只有点名那一句', async () => {
    await i18n.changeLanguage(locale)
    const sentence = tx('agentPanelV4.attachmentsGone', { names: '海边.png' })
    const { bar, names } = await renderBar({
      reason: sentence, raw: 'agent_lane_attachment_gone', localizedReason: sentence,
      identity: projectDomainProblem('lane', 'agent_lane_attachment_gone'), onAction: vi.fn(),
    })
    expect(Array.from(bar.querySelectorAll('p')).map((line) => line.textContent)).toEqual([sentence])
    expect(names[0]).toBe(label.agentRetry())
  })

  it('对话命令的每一个码都一样；只有兜底码的原因还没认出来，提示照留', async () => {
    await i18n.changeLanguage(locale)
    for (const code of LANE_ERROR_CODES) {
      const { bar } = await renderBar({ reason: 'x', raw: `${code}: internal`, localizedReason: 'x', identity: projectDomainProblem('lane', code), onAction: vi.fn() })
      const lines = Array.from(bar.querySelectorAll('p')).map((line) => line.textContent)
      expect(lines, code).toEqual(code === 'agent_lane_execute_failed' ? ['x', describeSurfaceFailure(`${code}: internal`).hint] : ['x'])
    }
    expect(describeSurfaceFailure('agent_lane_execute_failed').hint).toBe(tx('generationCommon.observability.error.unknown.hint'))
  })

  it('认得出的生成失败：原来那句提示照留', async () => {
    await i18n.changeLanguage(locale)
    const plain = await renderBar({ reason: raws.ratelimit, raw: raws.ratelimit, onAction: vi.fn() })
    const hint = plain.bar.querySelectorAll('p')[1]?.textContent
    expect(hint).toBeTruthy()
    const { bar } = await renderBar({ reason: 'x', raw: raws.ratelimit, localizedReason: 'x', identity: describeSurfaceFailure(raws.ratelimit).identity, onAction: vi.fn() })
    expect(bar.querySelectorAll('p')[1]?.textContent).toBe(hint)
  })
})

describe('Agent 错误条 · 模型超时用投影事实的码，不拿报文重判', () => {
  const RAW = 'Nomi model first-token timeout after 300000ms'
  const identity = projectDomainProblem('trace', 'model-timeout:first-token')

  it('反馈带 trace.model-timeout:first-token；主次按钮照原样；不再显示「请求没发到服务商」', async () => {
    const onFeedback = vi.fn()
    const sentence = tx('agentResident.faultFirstToken', { seconds: 300 })
    const before = await renderBar({ reason: RAW, raw: RAW, localizedReason: sentence, onAction: vi.fn() })
    const networkHint = tx('generationCommon.observability.error.network.hint')
    const namesBefore = before.names
    const { bar, buttons, names } = await renderBar({ reason: sentence, raw: RAW, localizedReason: sentence, identity, onAction: vi.fn(), onFeedback })
    expect(names).toEqual(namesBefore)
    expect(names).toContain(label.switchModel())
    expect(names).toContain(label.agentRetry())
    expect(bar.textContent).not.toContain(networkHint)
    await act(async () => buttons.find((button) => button.textContent?.trim() === label.feedback())!.click())
    expect(onFeedback).toHaveBeenCalledWith(identity, sentence)
  })
})

describe.each(['zh-CN', 'en'] as const)('对话太长、模型装不下（%s）', (locale) => {
  const row = async (fault: React.ComponentProps<typeof V4FlowRow>['item'], handlers: React.ComponentProps<typeof V4FlowRow>['handlers']) => {
    await act(async () => root.render(<MantineProvider env="test"><V4FlowRow item={fault} index={4} darkMode={false} handlers={handlers} /></MantineProvider>))
    const bar = host.querySelector<HTMLElement>('[data-v4-block="errorbar"]')!
    return { bar, buttons: Array.from(bar.querySelectorAll<HTMLButtonElement>('button')) }
  }

  it('说清先开新对话、这段还在，主钮就是「新对话」；别的错误没有这颗钮', async () => {
    await i18n.changeLanguage(locale)
    const onNewThread = vi.fn()
    const onErrorAction = vi.fn()
    const said = tx('agentResident.faultContextOverflow')
    const { bar, buttons } = await row({ kind: 'error', reason: said, raw: 'Your input exceeds the context window of this model', fault: { kind: 'context-overflow' } }, { onNewThread, onErrorAction })
    expect(bar.textContent).toContain(said)
    expect(buttons[0].textContent?.trim()).toBe(tx('agentResident.newThread'))
    await act(async () => buttons[0].click())
    expect(onNewThread).toHaveBeenCalledExactlyOnceWith(4)
    expect(onErrorAction).not.toHaveBeenCalled()

    const other = await row({ kind: 'error', reason: tx('agentResident.faultStreamCut'), raw: 'terminated', fault: { kind: 'stream-cut' } }, { onNewThread, onErrorAction })
    expect(other.bar.textContent).not.toContain(tx('agentResident.newThread'))
  })
})
