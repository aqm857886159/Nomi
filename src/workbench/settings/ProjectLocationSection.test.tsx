// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import type { DesktopSettingsBridge } from '../../desktop/settingsBridge'
import i18n from '../../i18n'
import { ProjectLocationSection } from './ProjectLocationSection'

it('目录检查和换位置被拒时只报错，取消保留反馈，重查成功后恢复', async () => {
  const location = { path: '/fixture/Projects', source: 'custom' } as const
  const ready = { ok: true, location } as const
  const check = vi.fn<DesktopSettingsBridge['projectLocation']['check']>()
    .mockResolvedValueOnce(ready)
    .mockResolvedValueOnce({ ok: false, error: 'missing' })
    .mockResolvedValueOnce(ready)
  const pick = vi.fn<DesktopSettingsBridge['projectLocation']['pick']>()
    .mockResolvedValueOnce({ ...ready, canceled: true })
    .mockResolvedValueOnce({ ok: false, error: 'inside-app' })
  vi.stubGlobal('nomiDesktop', { settings: { projectLocation: { get: async () => ready, check, pick } } })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  try {
    await act(async () => root.render(<MantineProvider><ProjectLocationSection /></MantineProvider>))
    const group = host.querySelector<HTMLElement>('[data-settings-project-sync]')!
    const feedback = group.querySelector<HTMLElement>('[data-project-location-check-feedback][role="status"]')!
    const click = async (label: string) => {
      const action = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.trim() === label)
      expect(action?.disabled).toBe(false)
      await act(async () => action!.click())
    }
    const checkAgain = () => click(i18n.t('settings.file.projectLocationCheck'))
    const choose = () => click(i18n.t('settings.file.projectLocationChange'))
    const configured = i18n.t('settings.file.projectLocationConfigured')
    const expectProblem = (message: string) => {
      expect(feedback.dataset.feedbackState).toBe('error')
      expect(feedback.textContent).toBe(message)
      expect(group.textContent).not.toContain(configured)
      expect(group.querySelector('.bg-workbench-success-soft, .text-workbench-success-ink')).toBeNull()
      expect(host.querySelector('[data-project-location-path]')?.textContent).toBe(location.path)
    }

    await checkAgain()
    expect(group.textContent).toContain(configured)
    await checkAgain()
    expectProblem(i18n.t('settings.file.projectLocationErrorMissing'))
    await choose()
    expectProblem(i18n.t('settings.file.projectLocationErrorMissing'))
    await choose()
    expectProblem(i18n.t('settings.file.projectLocationErrorInsideApp'))
    await checkAgain()
    expect(feedback.dataset.feedbackState).toBe('success')
    expect(feedback.textContent).toBe(i18n.t('settings.file.projectLocationCheckSuccess'))
    expect(group.textContent).toContain(configured)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
