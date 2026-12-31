// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { CatalogPackageActions, CatalogStatusNotices } from './ModelCatalogNotices'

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

const dialogs = vi.hoisted(() => ({ alert: vi.fn(), choose: vi.fn(), receive: vi.fn() }))
vi.mock('../../api/desktopClient', async (original) => ({
  ...await original<typeof import('../../api/desktopClient')>(),
  importModelCatalogPackage: dialogs.receive,
}))
vi.mock('../../design/confirmDialogStore', async (original) => ({
  ...await original<typeof import('../../design/confirmDialogStore')>(),
  alertDialog: dialogs.alert,
  confirmDialogWithToggle: dialogs.choose,
}))

describe('导入配置包的桌面回执', () => {
  const progress = { vendors: 0, models: 1, mappings: 0 }
  const none = { vendors: 0, models: 0, mappings: 0 }
  const first = { imported: progress, kept: progress, conflicts: [{ kind: 'model', vendorKey: 'demo', modelKey: 'a' }], errors: [] }

  async function selectFile(content = '{}') {
    const refresh = vi.fn()
    await act(async () => root.render(<CatalogPackageActions onImported={refresh} />))
    const input = container.querySelector<HTMLInputElement>('[data-catalog-package-input]')!
    Object.defineProperty(input, 'files', { value: [{ text: async () => content }] })
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
    return refresh
  }

  beforeEach(() => {
    dialogs.alert.mockReset()
    dialogs.choose.mockReset()
    dialogs.receive.mockReset()
  })

  it('取消替换只保留第一步已写入的模型，刷新一次', async () => {
    dialogs.receive.mockResolvedValueOnce(first)
    dialogs.choose.mockResolvedValueOnce({ confirmed: false, toggled: true })
    const refresh = await selectFile()
    expect(dialogs.receive).toHaveBeenCalledExactlyOnceWith({}, { conflictPolicy: 'keep' })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(dialogs.alert).not.toHaveBeenCalled()
  })

  it.each(['receipt', 'throw', 'unchanged'])('替换没完成（%s）时，保留新增内容，不误报已完成或原样未动', async (mode) => {
    dialogs.receive.mockResolvedValueOnce(first)
    dialogs.choose.mockResolvedValueOnce({ confirmed: true, toggled: true })
    if (mode === 'throw') dialogs.receive.mockRejectedValueOnce(new Error('PRIVATE_DETAIL'))
    else if (mode === 'unchanged') dialogs.receive.mockResolvedValueOnce({ ...first, imported: none })
    else dialogs.receive.mockResolvedValueOnce({ ...first, imported: none, errors: ['PRIVATE_DETAIL'] })
    const refresh = await selectFile()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(dialogs.receive).toHaveBeenLastCalledWith({}, { conflictPolicy: 'replace' })
    expect(dialogs.alert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: i18n.t('onboardingProviders.drawer.replaceFailedTitle'),
    }))
    expect(JSON.stringify(dialogs.alert.mock.calls)).not.toContain('PRIVATE_DETAIL')
  })

  it('未能读取格式时不给出文件的原始内容，也不刷新或调用写入', async () => {
    const refresh = await selectFile('PRIVATE_DETAIL')
    expect(refresh).not.toHaveBeenCalled()
    expect(dialogs.receive).not.toHaveBeenCalled()
    expect(JSON.stringify(dialogs.alert.mock.calls)).not.toContain('PRIVATE_DETAIL')
  })

  it('收到第一步的拒绝，保留版本升级引导，去掉内部原话', async () => {
    dialogs.receive.mockResolvedValueOnce({ ...first, imported: none, kept: none, errors: ['PRIVATE_DETAIL'] })
    const refresh = await selectFile()
    expect(refresh).not.toHaveBeenCalled()
    expect(dialogs.choose).not.toHaveBeenCalled()
    expect(dialogs.alert).toHaveBeenCalledExactlyOnceWith({
      title: i18n.t('onboardingProviders.drawer.importFailedTitle'),
      message: i18n.t('onboardingProviders.drawer.importCheckFile'),
    })
  })

  it.each([0, 1, 3])('只列真实新增的类别，按语言处理数量 %i', async (models) => {
    await act(async () => { await i18n.changeLanguage('en') })
    dialogs.receive.mockResolvedValueOnce({ ...first, imported: { ...none, models } })
    dialogs.choose.mockResolvedValueOnce({ confirmed: false, toggled: false })
    const refresh = await selectFile()
    const message = dialogs.choose.mock.calls[0][0].message
    const count = i18n.t('onboardingProviders.drawer.importedModel', { count: models })
    if (models) {
      expect(message).toContain(count)
      expect(message).toContain(i18n.t('onboardingProviders.drawer.importAdditionsStay'))
    } else {
      expect(message).not.toContain(count)
      expect(message).not.toContain(i18n.t('onboardingProviders.drawer.importAdditionsStay'))
    }
    expect(message).not.toContain(i18n.t('onboardingProviders.drawer.importedVendor', { count: 0 }))
    expect(refresh).toHaveBeenCalledTimes(models ? 1 : 0)
  })

  it('替换确实成功只刷新一次', async () => {
    dialogs.receive.mockResolvedValueOnce(first).mockResolvedValueOnce({ ...first, kept: none })
    dialogs.choose.mockResolvedValueOnce({ confirmed: true, toggled: true })
    const refresh = await selectFile()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(dialogs.alert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: i18n.t('onboardingProviders.drawer.importDoneTitle'),
    }))
  })
})
