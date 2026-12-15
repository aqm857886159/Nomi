// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { ComposerSendButton } from '../../src/workbench/generationCanvas/nodes/ComposerSendButton'
import i18next from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { zhAssetLibrary, enAssetLibrary } from '../../src/i18n/locales/assetLibrary'
import { zhGenerationCommon, enGenerationCommon } from '../../src/i18n/locales/generationCommon'
import { sendTooltipLines } from './_sendTooltip.mjs'

let root
afterEach(async () => {
  await act(() => root?.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each(['zh-CN', 'en'])('reads the painted lines on the disabled H3-Max send button (%s)', async locale => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const i18n = i18next.createInstance()
  const assetLibrary = locale === 'en' ? enAssetLibrary : zhAssetLibrary
  const generationCommon = locale === 'en' ? enGenerationCommon : zhGenerationCommon
  await i18n.init({ lng: locale, resources: { [locale]: { translation: { generationCommon } } } })
  const reason = i18n.t('generationCommon.composer.referenceCompanionRequired', {
    slot: assetLibrary.referenceAudio,
    companions: [assetLibrary.referenceImage, assetLibrary.referenceVideo].join(generationCommon.composer.companionOr),
  })
  const cost = generationCommon.composer.sendCost.unknownShort.notListed
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const send = React.createElement(ComposerSendButton, {
    disabled: true, title: reason, cost: { description: cost }, ariaLabel: 'Send', onClick: () => {},
  })
  await act(() => root.render(React.createElement(I18nextProvider, { i18n }, send)))
  const button = document.querySelector('button[data-bar-segment="generate"]')
  expect(button.disabled).toBe(true)
  await act(() => button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })))
  await act(() => vi.runOnlyPendingTimersAsync())
  const boxes = document.querySelectorAll('[data-send-cost-hover]')
  expect(boxes).toHaveLength(1)
  const tooltip = boxes[0]
  const accessible = tooltip.querySelector('[role="tooltip"]')
  expect(accessible.style.clip).toContain('rect')
  expect(accessible.textContent).toEqual(reason + '\n' + cost)
  expect(sendTooltipLines(tooltip)).toEqual([reason, cost])

  // A real second copy in the painted content must reach the walk's exact comparison.
  accessible.style.clip = 'auto'
  expect(sendTooltipLines(tooltip)).toEqual([reason, cost, reason, cost])
  accessible.remove()
  tooltip.prepend(tooltip.firstElementChild.cloneNode(true))
  expect(sendTooltipLines(tooltip)).toEqual([reason, reason, cost])
})
