// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../i18n'
import { CatalogStatusNotices } from './ModelCatalogNotices'

let container: HTMLDivElement
let root: Root

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  await i18n.changeLanguage('zh-CN')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => { root?.unmount() })
  container?.remove()
})

describe('CatalogStatusNotices invalid_schema copy honesty', () => {
  it('renders dedicated zh-CN and en structure-error notices instead of file-locked copy', async () => {
    await act(async () => {
      root.render(
        <CatalogStatusNotices
          readOnly={{ reason: 'invalid_schema', detail: 'catalog version must be a positive integer (got 0)' }}
          loadError={null}
          onRetry={() => {}}
        />,
      )
    })

    const zhBanner = container.querySelector('[data-catalog-notice="read-only-invalid-schema"]')
    expect(zhBanner).not.toBeNull()
    expect(zhBanner?.textContent).toContain('catalog version must be a positive integer (got 0)')
    expect(zhBanner?.textContent).toContain(i18n.t('onboardingProviders.drawer.invalidSchemaTitle'))
    expect(zhBanner?.textContent).not.toContain(i18n.t('onboardingProviders.drawer.unreadableTitle'))

    await act(async () => {
      await i18n.changeLanguage('en')
      root.render(
        <CatalogStatusNotices
          readOnly={{ reason: 'invalid_schema', detail: 'vendors must be an array' }}
          loadError={null}
          onRetry={() => {}}
        />,
      )
    })

    const enBanner = container.querySelector('[data-catalog-notice="read-only-invalid-schema"]')
    expect(enBanner).not.toBeNull()
    expect(enBanner?.textContent).toContain('vendors must be an array')
    expect(enBanner?.textContent).toContain(i18n.t('onboardingProviders.drawer.invalidSchemaTitle'))
    expect(enBanner?.textContent).not.toContain(i18n.t('onboardingProviders.drawer.unreadableTitle'))
  })
})
