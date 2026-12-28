// @vitest-environment jsdom
// 失败行主列表只保留原因和可用动作，次数不再和操作并列。
// 运行中 / 已完成行与改前逐格一致——模型名仍在结算行右端，标题行里只有标题和时间。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { TaskRow } from './TaskCenterRow'
import type { TaskCenterRow as TaskCenterProjection } from './taskCenterEntries'

let host: HTMLDivElement
let root: Root
beforeEach(async () => {
  await i18n.changeLanguage('en')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const REASON = String(i18n.t('generationCommon.observability.error.requestRejected.reason'))
const base = { kind: 'generation', id: 'g1', nodeId: 'n1', title: 'Shot 1', modelName: 'doubao-seedance-2.0', timestamp: Date.now() - 1000, cancel: 'free' } as const
async function mount(row: Record<string, unknown>) {
  await act(async () => root.render(
    <MantineProvider env="test">
      <TaskRow row={{ ...base, ...row } as unknown as TaskCenterProjection} onAction={() => undefined} onLead={() => undefined} now={Date.now()} />
    </MantineProvider>,
  ))
  return host.querySelector<HTMLElement>('[data-task-id]')!
}
const titleRow = (row: HTMLElement) => row.querySelector('[data-task-title]')!.parentElement!

describe('任务中心行布局：只改失败行', () => {
  it.each(['error', 'cancelled'])('does not infer a refund or zero cost for %s', async outcome => {
    const row = await mount({ group: 'done', outcome, phaseText: 'Stopped', settledCredits: 0 })
    expect(row.querySelector('[data-task-settled-credits]')).toBeNull()
    expect(row.textContent).not.toMatch(/credits|refund/i)
  })

  it.each(['zh-CN', 'en'] as const)('shows prompt-changed notice only when promptChanged is true (%s)', async (locale) => {
    await i18n.changeLanguage(locale)
    const changed = await mount({ group: 'running', phaseText: 'Generating', promptChanged: true })
    const expected = i18n.t('generationCommon.observability.progress.promptChangedSinceApproval')
    expect(changed.querySelector('[data-task-prompt-changed="true"]')?.textContent).toBe(expected)
    const unchanged = await mount({ group: 'running', phaseText: 'Generating' })
    expect(unchanged.querySelector('[data-task-prompt-changed]')).toBeNull()
    expect(unchanged.textContent).not.toContain(expected)
  })
  it('已完成行：模型名在结算行右端（截断样式不变），标题行里只有标题和时间', async () => {
    const row = await mount({ group: 'done', outcome: 'success', phaseText: 'Done', settledCredits: 1.5 })
    const model = row.querySelector<HTMLElement>('[data-task-model-name]')!
    expect(model.className).toBe('max-w-[120px] shrink-0 truncate text-nomi-ink-40')
    expect(model.closest('[data-task-settlement], .text-micro')).not.toBeNull()
    expect(titleRow(row).querySelector('[data-task-model-name]')).toBeNull()
    expect(row.querySelector('[data-task-title]')!.className).toContain('min-w-0 flex-1 truncate')
  })

  it('运行中行：模型名同样留在结算行，不独占一行', async () => {
    const row = await mount({ group: 'running', outcome: undefined, phaseText: 'Generating', percent: 40 })
    const model = row.querySelector<HTMLElement>('[data-task-model-name]')!
    expect(model.className).toBe('max-w-[120px] shrink-0 truncate text-nomi-ink-40')
    expect(model.previousElementSibling, '和原因同在结算行里').not.toBeNull()
    expect(titleRow(row).querySelector('[data-task-model-name]')).toBeNull()
  })

  it('失败行：模型名独占一行在原因上方，标题行只有标题和时间，原因不截断', async () => {
    const row = await mount({ group: 'needs-attention', outcome: 'error', recoverable: false, phaseText: REASON, attemptCount: 1 })
    const model = row.querySelector<HTMLElement>('[data-task-model-name]')!
    const reason = row.querySelector<HTMLElement>('[data-generation-message]')!
    expect(titleRow(row).contains(model)).toBe(false)
    expect(model.parentElement).toBe(titleRow(row).parentElement)
    expect(model.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(reason.className).not.toMatch(/\btruncate\b/)
    expect(reason.hasAttribute('title')).toBe(false)
  })

  it('失败主行不展示次数，仍保留可用的重试和完整原因', async () => {
    const row = await mount({
      group: 'needs-attention', outcome: 'error', recoverable: false, phaseText: REASON, attemptCount: 2,
      action: { kind: 'retry_generation', nodeId: 'n1', lead: 'switch-model' },
    })
    expect(row.querySelector('[data-task-attempt-count]')).toBeNull()
    expect(row.querySelector('[data-task-action="retry_generation"]')).not.toBeNull()
    expect(row.querySelector('[data-generation-message]')?.textContent).toBe(REASON)
  })

  it('运行中行重试过：次数仍在结算行（不动）', async () => {
    const row = await mount({ group: 'running', phaseText: 'Generating', attemptCount: 2 })
    const attempts = row.querySelector<HTMLElement>('[data-task-attempt-count]')!
    expect(attempts.closest('[data-task-settlement]')).not.toBeNull()
  })
})
