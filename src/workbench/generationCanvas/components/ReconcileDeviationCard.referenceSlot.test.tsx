// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { ARRAY_REFERENCE_SLOT_FIELD_PREFIX } from '../agent/reconcile'
import ReconcileDeviationCard from './ReconcileDeviationCard'

// referenceSlots 产出的偏差 field 是稳定中文源串，卡片在显示边界翻译：英文界面不能把前缀原样露出来。
describe.each(['zh-CN', 'en'])('参考槽偏差字段标签 (%s)', (locale) => {
  it('按界面语言显示，英文无汉字', async () => {
    await i18n.changeLanguage(locale)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const rootEl = document.body.appendChild(document.createElement('div'))
    const root = createRoot(rootEl)
    try {
      await act(async () => root.render(
        <MantineProvider env="test">
          <ReconcileDeviationCard
            deviations={[{ where: 'Shot 1', field: `${ARRAY_REFERENCE_SLOT_FIELD_PREFIX}Frame`, expected: 'a', actual: 'b' }]}
            onDismiss={() => {}}
          />
        </MantineProvider>,
      ))
      const expected = i18n.t('generationCommon.reconcile.fields.arrayReferenceSlot', { name: 'Frame' })
      expect(rootEl.textContent).toContain(expected)
      if (locale === 'en') expect(rootEl.textContent).not.toMatch(/[一-鿿]/)
    } finally {
      await act(async () => root.unmount())
      rootEl.remove()
      vi.unstubAllGlobals()
      await i18n.changeLanguage('zh-CN')
    }
  })
})
