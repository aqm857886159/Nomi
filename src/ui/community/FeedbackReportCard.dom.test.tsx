// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { FeedbackReportCard } from './FeedbackReportCard'

function requireNoteField(container: HTMLElement): HTMLTextAreaElement {
  const field = container.querySelector('[data-feedback-note]')
  if (!(field instanceof HTMLTextAreaElement) || field.disabled || field.readOnly) {
    throw new Error('Expected an editable feedback textarea')
  }
  expect(field.tagName).toBe('TEXTAREA')
  expect(field.maxLength).toBe(1000)
  expect(container.querySelector('input[data-feedback-note]')).toBeNull()
  return field
}

it('rejects a single-line or non-editable note field', () => {
  const container = document.createElement('div')
  container.innerHTML = '<input data-feedback-note type="text" maxlength="1000">'
  expect(() => requireNoteField(container)).toThrow('editable feedback textarea')
  container.innerHTML = '<textarea data-feedback-note disabled maxlength="1000"></textarea>'
  expect(() => requireNoteField(container)).toThrow('editable feedback textarea')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it.each(['zh-CN', 'en'])('%s preserves multiline notes through autosizing and send', async (locale) => {
  await i18n.changeLanguage(locale)
  const send = vi.fn().mockResolvedValue({ ok: true, id: 'NF-1234', queued: false, trimmed: false })
  vi.stubGlobal('nomiDesktop', { feedback: { send } })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))

  // Mantine 8 skips autosizing under NODE_ENV=test. Supply only the layout metrics jsdom lacks.
  vi.stubEnv('NODE_ENV', 'development')
  const rowHeight = 20
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return this instanceof HTMLTextAreaElement ? this.value.split('\n').length * rowHeight : 0
  })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  try {
    act(() => root.render(
      <MantineProvider env="test">
        <FeedbackReportCard />
      </MantineProvider>,
    ))
    const field = requireNoteField(container)
    expect(field.placeholder).toBe(i18n.t('feedbackReport.notePlaceholder'))
    field.style.boxSizing = 'content-box'
    field.style.padding = '0'
    const fill = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    fill('步骤 / Step 1')
    expect(field.style.height).toBe(`${3 * rowHeight}px`)
    const note = Array.from({ length: 10 }, (_, index) => `步骤 / Step ${index + 1}`).join('\n')
    fill(note)
    expect(field.value).toBe(note)
    expect(field.style.height).toBe(`${8 * rowHeight}px`)
    const edited = note.split('\n').slice(0, 5).join('\n')
    fill(edited)
    expect(field.style.height).toBe(`${5 * rowHeight}px`)
    await act(async () => container.querySelector<HTMLButtonElement>('[data-feedback-send]')!.click())
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ note: edited }))
  } finally {
    act(() => root.unmount())
  }
})
