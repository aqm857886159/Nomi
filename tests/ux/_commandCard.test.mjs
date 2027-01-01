// @vitest-environment jsdom
// 走查里命令卡的闸，接在真的审批卡组件上：卡的 DOM 改了、闸认不出来了，这里要红。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { V4Intervention } from '../../src/workbench/ai/v4/AgentPanelV4Cards.tsx'
import { commandCardGuardInPage, REFUSED_MARK } from './_commandCard.mjs'

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal(),
  useTranslation: () => ({ t: (key) => key }),
}))

const labels = { confirm: '运行', reject: '取消', escalate: '', cancel: '', confirmReject: '', collapsePlan: '', expandPlan: '', ask: {} }
let host
let root

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  // 闸挂在 window 上、跨用例留着（真页面里也只装一次）：这里只清账。
  commandCardGuardInPage(REFUSED_MARK)
  window.__nomiWalkCommandGuard.allowed.length = 0
  window.__nomiWalkCommandGuard.refused.length = 0
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function card(data) {
  const onConfirm = vi.fn()
  const onReject = vi.fn()
  act(() => root.render(React.createElement(MantineProvider, null, React.createElement(V4Intervention, {
    data, labels, onConfirm, onReject, onPlanToggle: () => undefined, onCollapsePlan: () => undefined,
  }))))
  const press = () => act(() => { host.querySelector('[data-v4-control="confirm"]').click() })
  return { onConfirm, onReject, press }
}
const command = 'find /Users/someone -iname "product-1.png"'

describe('走查里的命令卡', () => {
  test('没写明是哪一条就按「运行」：拦下、改成取消、记一笔', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { onConfirm, onReject, press } = card({ kind: 'approval-irreversible', title: '测试卡', command })
    press()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onReject).toHaveBeenCalledTimes(1)
    expect(window.__nomiWalkCommandGuard.refused).toEqual([command])
    expect(warned).toHaveBeenCalledWith(`${REFUSED_MARK} ${command}`)
    warned.mockRestore()
  })

  test('写明的那一条按得下去，用一次作废；别的命令照拦', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    commandCardGuardInPage(REFUSED_MARK)
    window.__nomiWalkCommandGuard.allowed.push(command)
    const { onConfirm, press } = card({ kind: 'approval-irreversible', title: '测试卡', command })
    press()
    expect(onConfirm).toHaveBeenCalledTimes(1)
    press()
    expect(onConfirm).toHaveBeenCalledTimes(1)
    warned.mockRestore()
  })

  test('不是命令卡的确认照常按得下去', () => {
    const { onConfirm, press } = card({ kind: 'approval-irreversible', title: '测试卡' })
    press()
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
