import type { ModelSetupOpenResult } from '../../../electron/shared/agentCapabilities/modelSetup'
import type { ModelSetupRequest } from '../../ui/onboarding/useModelPageRequest'

// 回执和这次打开绑定。等页面挂载，不把“已派发”当作“已选中”。
function openModelProvider(provider: unknown): Promise<ModelSetupOpenResult> {
  return new Promise(resolve => {
    const timer = setTimeout(() => setup.finish({ opened: false, reason: 'timeout' }), 25_000)
    const setup: ModelSetupRequest = {
      provider: typeof provider === 'string' ? provider.trim() : '',
      pending: true,
      finish(result) {
        if (!setup.pending) return
        setup.pending = false
        clearTimeout(timer)
        resolve(result)
      },
    }
    const event = new CustomEvent('nomi-open-settings', { cancelable: true, detail: { tab: 'models', setup } })
    if (window.dispatchEvent(event)) setup.finish({ opened: false, reason: 'window_hidden' })
  })
}

/** 未处理返回 null，让 capabilityApplyHandler 继续走它自己的 switch。 */
export function handleMcpHostSurfaceOp(op: string, data: Record<string, unknown>) {
  if (op === 'settings.open-model-provider') return openModelProvider(data.provider)
  // 外部 MCP 宿主的供应商和预填仍由持久 handoff 驱动。
  if (op === 'integration.open-credentials') {
    window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'models' } }))
    return {
      opened: true,
      ...(typeof data.provider === 'string' && data.provider.trim() ? { provider: data.provider.trim() } : {}),
    }
  }
  return null
}
