// @vitest-environment jsdom
// 任务中心行布局合同：只有失败行换了骨架（模型名独占一行、原因整行、次数跟在「仍要重试」后）；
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

  it('失败行试过多次：次数跟在「仍要重试」同一行，原因行里没有次数', async () => {
    const row = await mount({
      group: 'needs-attention', outcome: 'error', recoverable: false, phaseText: REASON, attemptCount: 2,
      action: { kind: 'retry_generation', lead: { kind: 'switch-model', nodeId: 'n1' } },
    })
    const attempts = row.querySelector<HTMLElement>('[data-task-attempt-count]')!
    const retry = row.querySelector<HTMLElement>('[data-task-action="retry_generation"]')!
    expect(attempts.textContent).toBe(i18n.t('taskCenter.row.attempts', { count: 2 }))
    expect(attempts.parentElement).toBe(retry.parentElement)
    expect(retry.compareDocumentPosition(attempts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const reason = row.querySelector<HTMLElement>('[data-generation-message]')!
    expect(reason.textContent).toBe(REASON)
    expect(reason.parentElement!.contains(attempts)).toBe(false)
  })

  it('运行中行重试过：次数仍在结算行（不动）', async () => {
    const row = await mount({ group: 'running', phaseText: 'Generating', attemptCount: 2 })
    const attempts = row.querySelector<HTMLElement>('[data-task-attempt-count]')!
    expect(attempts.closest('[data-task-settlement]')).not.toBeNull()
  })
})
