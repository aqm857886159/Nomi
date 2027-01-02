import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { createReactTestRenderer } from '../../workbench/ai/v4/testReactRenderer'
import { ComfyuiLocalCard } from './ComfyuiLocalCard'

vi.mock('../../design', async () => {
  const { ICON_TIERS } = await vi.importActual<typeof import('../../design/iconTiers')>('../../design/iconTiers')
  return {
    confirmDialog: vi.fn(),
    DecisionBar: 'div',
    DesignButton: 'button',
    DesignTextInput: 'input',
    VendorLogoImage: 'img',
    ICON_TIERS,
  }
})
vi.mock('./FoldableModelCard', () => ({ FoldableModelCard: 'div' }))
vi.mock('./ComfyuiWorkflowImportPanel', () => ({ ComfyuiWorkflowImportPanel: 'div' }))
vi.mock('./ComfyuiPresetSection', () => ({ ComfyuiPresetSection: 'comfyui-preset-section' }))
vi.mock('./ComfyuiTemplateLibrary', () => ({ ComfyuiTemplateLibrary: 'comfyui-template-library' }))
vi.mock('./workflowPage/ComfyuiWorkflowSettingsPage', () => ({ ComfyuiWorkflowSettingsPage: 'div' }))

afterEach(() => vi.unstubAllGlobals())

it('keeps a newly connected LAN instance ready for workflow verification', async () => {
  const baseUrl = 'http://192.168.1.42:8188'
  const vendorKey = 'comfyui-local-studio'
  const probeComfyui = vi.fn(async () => ({ ok: true, summary: 'Studio' }))
  const upsertVendor = vi.fn()
  const onChanged = vi.fn()
  vi.stubGlobal('window', { nomiDesktop: { modelCatalog: { probeComfyui, upsertVendor } } })
  const controls: Array<{ type: string; props: Record<string, unknown> }> = []
  const renderer = createReactTestRenderer<(typeof controls)[number]>({
    createInstance(type, props) {
      const control = { type, props }
      controls.push(control)
      return control
    },
  })
  try {
    renderer.render(<ComfyuiLocalCard vendorKey={vendorKey} instanceName="Studio" enabled={false}
      baseUrl={baseUrl} models={[]} onChanged={onChanged} />)
    renderer.flushPassiveEffects()
    const enable = controls.find(({ type, props }) => type === 'button'
      && props.children === i18n.t('onboardingProviders.comfyLocal.enableButton'))?.props
    expect(enable?.disabled).toBe(false)
    expect(probeComfyui).not.toHaveBeenCalled()
    await (enable?.onClick as () => Promise<void>)()
    renderer.flushPassiveEffects()

    expect(probeComfyui).toHaveBeenCalledExactlyOnceWith(baseUrl)
    expect(upsertVendor).toHaveBeenCalledExactlyOnceWith({ key: vendorKey, enabled: false, baseUrlHint: baseUrl })
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(controls.some(({ props }) => props.role === 'status'
      && props.children === i18n.t('onboardingProviders.comfyLocal.connectedNeedWorkflow', { name: 'Studio' }))).toBe(true)
    expect(controls.some(({ type }) => type === 'comfyui-template-library')).toBe(true)
    expect(controls.some(({ type }) => type === 'comfyui-preset-section')).toBe(true)
  } finally {
    renderer.close()
  }
})

it('reports an honest unreachable notice when LAN ComfyUI probe fails without claiming enabled', async () => {
  const baseUrl = 'http://192.168.1.42:8188'
  const vendorKey = 'comfyui-local-studio'
  const probeComfyui = vi.fn(async () => ({ ok: false as const, error: 'connect ECONNREFUSED' }))
  const upsertVendor = vi.fn()
  const onChanged = vi.fn()
  vi.stubGlobal('window', { nomiDesktop: { modelCatalog: { probeComfyui, upsertVendor } } })
  const controls: Array<{ type: string; props: Record<string, unknown> }> = []
  const renderer = createReactTestRenderer<(typeof controls)[number]>({
    createInstance(type, props) {
      const control = { type, props }
      controls.push(control)
      return control
    },
  })
  try {
    renderer.render(<ComfyuiLocalCard vendorKey={vendorKey} instanceName="Studio" enabled={false}
      baseUrl={baseUrl} models={[]} onChanged={onChanged} />)
    renderer.flushPassiveEffects()
    const enable = controls.find(({ type, props }) => type === 'button'
      && props.children === i18n.t('onboardingProviders.comfyLocal.enableButton'))?.props
    await (enable?.onClick as () => Promise<void>)()
    renderer.flushPassiveEffects()

    expect(upsertVendor).toHaveBeenCalledExactlyOnceWith({ key: vendorKey, enabled: false, baseUrlHint: baseUrl })
    expect(controls.some(({ props }) => props.role === 'alert'
      && props.children === i18n.t('onboardingProviders.comfyLocal.notDetectedAtAddress', { address: baseUrl }))).toBe(true)
  } finally {
    renderer.close()
  }
})
