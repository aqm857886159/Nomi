import React from 'react'
import { consumePendingModelNetworkScroll } from './apimartConnectRoute'

import type { ModelSettingsPage } from './modelSettingsNavigation'
import type { ModelSetupOpenResult } from '../../../electron/shared/agentCapabilities/modelSetup'
import type { OnboardingVendorMeta } from './useOnboardingDrawerCatalog'
import type { projectOnboardingConnections } from './onboardingDrawerConnections'

export type ModelSetupRequest = {
  provider: string
  pending: boolean
  finish: (result: ModelSetupOpenResult) => void
}

type Destinations = Pick<ReturnType<typeof projectOnboardingConnections>, 'groups' | 'moreBuiltinPlatforms'> & {
  page: ModelSettingsPage
  vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>
  loaded: boolean
  unavailable: boolean
  isEditingModel?: () => boolean
}

/** 沿用设置首页和「更多内置平台」真实存在的行及其跳转，不能把助手给的名称当作连接键。 */
function findDestination(provider: string, { groups, moreBuiltinPlatforms }: Destinations) {
  const hint = provider.toLowerCase()
  const rows = [...moreBuiltinPlatforms, ...Object.values(groups).flat()]
  const matching = rows.filter(row => row.vendorKey.toLowerCase() === hint || row.name.trim().toLowerCase() === hint)
  const unique = new Map(matching.map(row => [row.vendorKey, row]))
  return unique.size === 1 ? unique.values().next().value : undefined
}

/**
 * 设置深链提供已知键，助手只给提示，需由当前目录认出连接。
 *
 * 带 `token` 而不是只带 vendorKey：模型工作区首次访问后**保持挂载**（见 SettingsDialog 的
 * modelsMounted），若只看 vendorKey，用户返回首页后再点一次「去配置」就什么都不会发生——
 * 请求值没变，effect 不再跑。token 每次点击都换，于是连点也每次都重新打开。
 */
export type ModelPageRequest = ({ vendorKey: string; setup?: never } | { setup: ModelSetupRequest }) & { token: number } | null

export function useModelPageRequest(
  request: ModelPageRequest,
  openPage: (next: Exclude<ModelSettingsPage, { type: 'home' }>) => void,
  dataSourceRequested: boolean,
  destinations: Destinations,
): void {
  React.useEffect(() => {
    if (consumePendingModelNetworkScroll()) openPage({ type: 'otherWays', section: 'network' })
    else if (dataSourceRequested) openPage({ type: 'tikhub' })
  }, [dataSourceRequested, openPage])
  const handledToken = React.useRef<number | null>(null)
  const target = React.useRef<{ token: number; key: string; meta: OnboardingVendorMeta; from: ModelSettingsPage } | null>(null)
  React.useEffect(() => {
    if (!request) return
    const { setup, token } = request
    if (!setup) {
      if (handledToken.current !== token) openPage({ type: 'platformConnect', vendorKey: request.vendorKey })
      handledToken.current = token
      return
    }
    if (!setup.pending) return
    // 目录加载或页面切换时可能又打开了编辑器。跳转前和确认落点前都要让出。
    if (destinations.isEditingModel?.()) return setup.finish({ opened: false, reason: 'request_replaced' })
    if (document.hidden) return setup.finish({ opened: false, reason: 'window_hidden' })
    if (!setup.provider) return setup.finish({ opened: true })
    const { page, vendorMeta, loaded, unavailable } = destinations
    if (unavailable) return setup.finish({ opened: true, reason: 'catalog_unavailable' })
    if (!loaded) return
    const row = findDestination(setup.provider, destinations)
    const meta = row && vendorMeta.get(row.vendorKey)
    const selected = target.current?.token === token ? target.current : null
    if (!row || !meta) return setup.finish({ opened: true, reason: selected ? 'vendor_changed' : 'vendor_not_found' })
    if (selected && (selected.key !== row.vendorKey || selected.meta !== meta)) {
      return setup.finish({ opened: true, reason: 'vendor_changed' })
    }
    if ((page.type === 'platformConnect' || page.type === 'connection') && page.vendorKey === row.vendorKey) {
      return setup.finish({ opened: true, focusedVendorKey: page.vendorKey })
    }
    if (selected) {
      if (page !== selected.from) setup.finish({ opened: false, reason: 'request_replaced' })
      return
    }
    // 用目录主人给出的同一份快照跨过路由切换。若中途换了连接，不能用同名新行替它作证。
    target.current = { token, key: row.vendorKey, meta, from: page }
    row.onOpen()
  }, [request, openPage, destinations])
}
