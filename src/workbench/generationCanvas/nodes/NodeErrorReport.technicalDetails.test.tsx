// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { NodeErrorReport } from './NodeErrorReport'
import { NodeRecoverableReport } from './NodeRecoverableReport'

it.each(['error', 'recoverable'])('keeps expanded %s details in the compact card body', async kind => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const host = document.body.appendChild(document.createElement('div'))
  Object.assign(host.style, { position: 'relative', width: '240px', height: '180px' })
  const root = createRoot(host)
  const message = 'opaque_response_78f'
  try {
    await act(async () => root.render(<MantineProvider env="test">
      {kind === 'error' ? <NodeErrorReport message={message} onRetry={vi.fn()} />
        : <NodeRecoverableReport node={{ id: 'recover', error: message }} onRecover={vi.fn()} />}
    </MantineProvider>))
    const card = host.querySelector(kind === 'error' ? '[role="alert"]' : '[role="status"]')!
    const body = card.querySelector('.nowheel.overflow-y-auto.flex-1')!
    const label = i18n.t('generationCommon.error.technicalDetails')
    if (kind === 'error') expect(body.querySelector('p')?.textContent).toContain(label)
    const toggle = Array.from(card.querySelectorAll('button')).find(button => button.textContent?.trim() === label)!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(card.querySelector('pre')).toBeNull()
    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(body.querySelector('pre')?.textContent).toContain(message)
    const footer = kind === 'error' ? card.querySelector('[data-board="retired.fail-footer-overflow"]') : card.lastElementChild
    expect(footer?.parentElement).toBe(card)
    expect(body.contains(footer)).toBe(false)
    await act(async () => toggle.click())
    expect(card.querySelector('pre')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('shows readable detail title on unknown error cards instead of generic failure', async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const host = document.body.appendChild(document.createElement('div'))
  Object.assign(host.style, { position: 'relative', width: '240px', height: '180px' })
  const root = createRoot(host)
  const message = '模型返回了不支持的输出格式'
  try {
    await act(async () => root.render(<MantineProvider env="test">
      <NodeErrorReport message={message} onRetry={vi.fn()} />
    </MantineProvider>))
    const card = host.querySelector('[role="alert"]')!
    expect(card.getAttribute('aria-label')).toContain(message)
    expect(card.textContent).toContain(message)
    expect(card.textContent).not.toContain(i18n.t('generationCommon.observability.error.unknown.reason'))
    expect(card.querySelector('pre')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
