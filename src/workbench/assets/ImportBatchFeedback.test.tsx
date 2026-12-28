// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, it, vi } from 'vitest'
import { resources } from '../../i18n/resources'
import { ImportBatchFeedback, type ImportBatchFeedbackProps } from './ImportBatchFeedback'

it.each(['zh-CN', 'en'])('keeps one stoppable batch and exposes every skipped path in %s', async lng => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const locale = createInstance()
  await locale.init({ lng, resources, fallbackLng: false })
  const stop = locale.t('assetLibrary.batchStop')
  const show = locale.t('assetLibrary.batchShow')
  const summary = locale.t('assetLibrary.batchSkipped', { count: 3 })
  const broken = locale.t('assetLibrary.importUnreadable')
  const unsupported = locale.t('assetLibrary.importNotSupported')
  expect(summary).toContain('3')
  expect(broken).not.toBe(unsupported)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const onCancel = vi.fn()
  const onDismiss = vi.fn()
  const skipped = [
    { name: 'A/01.png', reason: broken },
    { name: 'B/01.png', reason: broken },
    { name: 'B/02.xyz', reason: unsupported },
  ]
  const render = (props: ImportBatchFeedbackProps) => act(() => {
    root.render(
      <I18nextProvider i18n={locale}>
        <MantineProvider><ImportBatchFeedback {...props} /></MantineProvider>
      </I18nextProvider>,
    )
  })
  const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  const status = () => host.querySelector('[role="status"]')?.textContent
  try {
    const batch = { onCancel, onDismiss, total: 30, done: 0, skipped: [] }
    await render({ ...batch, total: 0 })
    expect(status()).not.toContain('0 / 0')
    await act(() => button(stop)!.click())
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onDismiss).not.toHaveBeenCalled()

    await render({ ...batch, done: 7, skipped })
    expect(status()).toContain('7 / 30')
    expect(host.textContent).not.toContain(broken)

    const batchStatus = status()
    const file = { name: 'A/01.mp4', durationSeconds: 64.25 }
    const previewUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwMCAO+jRZkAAAAASUVORK5CYII='
    const progress = { ...batch, done: 7, skipped }
    await render({ ...progress, activeFile: { name: file.name, phase: 'preparing' } })
    expect(host.textContent).toContain(file.name)
    expect(host.textContent).toContain(locale.t('assetLibrary.filePreparing'))
    expect(host.querySelector('time, img')).toBeNull()
    const stopActive = vi.fn()
    await render({ ...progress, onCancel: stopActive, activeFile: { ...file, phase: 'copying', ratio: 0.375 } })
    expect(host.querySelector('time')?.textContent).toBe('1:04')
    expect(host.querySelector('img')).toBeNull()
    expect(host.textContent).toContain(locale.t('assetLibrary.fileCopying') + ' · 37%')
    expect(status()).toBe(batchStatus)
    await act(() => button(stop)!.click())
    expect(stopActive).toHaveBeenCalledOnce()
    await render({ ...progress, activeFile: { ...file, previewUrl, phase: 'converting', ratio: 0 } })
    expect(host.querySelector('img')?.getAttribute('src')).toBe(previewUrl)
    expect(host.textContent).toContain(locale.t('assetLibrary.fileConverting'))
    expect(host.textContent).not.toContain('0%')
    await render({ ...progress, activeFile: { ...file, previewUrl, phase: 'converting', ratio: 0.625 } })
    expect(host.textContent).toContain(locale.t('assetLibrary.fileConverting') + ' · 62%')
    await render({ ...progress, activeFile: { ...file, previewUrl, phase: 'finalizing', ratio: 1 } })
    expect(status()).toBe(batchStatus)
    expect(host.textContent).toContain(locale.t('assetLibrary.fileFinishing'))
    expect(host.textContent).not.toContain('100%')
    await render({ ...progress, activeFile: {
      name: 'B/02.wav', durationSeconds: NaN, previewUrl: 'nomi-local://asset/film/original.mov', phase: 'copying', ratio: Infinity,
    } })
    expect(host.querySelector('time, img')).toBeNull()
    expect(host.textContent).not.toContain('Infinity')
    await render({ ...batch, done: 30, skipped, activeFile: { ...file, previewUrl } })
    expect(host.textContent).not.toContain(file.name)
    expect(host.querySelector('time, img')).toBeNull()
    expect(button(stop)).toBeNull()
    expect(status()).toContain(summary)
    expect(status()).toContain(broken)
    expect(status()).toContain(unsupported)
    expect(host.textContent).not.toContain('A/01.png')
    await act(() => button(show)!.click())
    const rows = [...host.querySelectorAll('li')]
    expect(rows).toHaveLength(3)
    skipped.forEach(({ name, reason }, index) => {
      expect(rows[index]?.textContent).toContain(name)
      expect(rows[index]?.textContent).toContain(reason)
    })
    await act(() => button(locale.t('common.close'))!.click())
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
    await render({ ...batch, done: 30 })
    expect(host.querySelector('[role="status"]')).toBeNull()
  } finally {
    await act(() => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
