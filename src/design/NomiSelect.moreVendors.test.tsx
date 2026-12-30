// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import '../i18n'
import { NomiSelect } from './NomiSelect'

it('接了四家供应商：点「+1」露出第四家，点它就换到那一家', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  Element.prototype.scrollIntoView ??= () => undefined
  const onChipChange = vi.fn()
  const chips = ['甲家', '乙家', '丙家', '丁家'].map((label) => ({ value: label, label }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(
    <MantineProvider env="test">
      <NomiSelect value="m" ariaLabel="模型" options={[{ value: 'm', label: '某模型', chips }]} onChange={() => undefined} onChipChange={onChipChange} />
    </MantineProvider>,
  ))
  const button = (text: string) => [...document.querySelectorAll('button')].find((el) => el.textContent?.trim() === text)
  const click = (el: Element | undefined) => act(async () => { el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
  await click(document.querySelector('[aria-label="模型"]') ?? undefined)
  expect(button('丙家')).toBeTruthy()
  expect(button('丁家')).toBeUndefined()
  await click(button('+1'))
  await click(button('丁家'))
  expect(onChipChange).toHaveBeenCalledWith('m', '丁家')
  await act(async () => root.unmount())
})
