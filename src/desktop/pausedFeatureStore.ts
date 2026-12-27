// 这样功能此刻是不是暂时停用。名单由主进程取、主进程执行（electron/update/pausedFeatures.ts），
// 界面只读：把那颗按钮压灰、原地说 `common.featurePaused`。读不到就当没停。
import { useEffect } from 'react'
import { create } from 'zustand'
import type { PausableFeature } from '../../electron/shared/contracts/pausedFeatures'
import { declareStoreLifetime } from '../workbench/project/storeLifetime'
import { getDesktopBridge, type DesktopBridge } from './bridge'

const usePausedFeatureStore = create<{ paused: readonly PausableFeature[] }>(() => ({ paused: [] }))

// 整个软件的事，换项目不清。真相在主进程，这里只是订阅。
declareStoreLifetime({ store: 'usePausedFeatureStore', fields: { paused: 'process' } })

let synced: DesktopBridge['pausedFeatures']

/** 整个窗口只订阅一次：画布上几十张拆解表都在问，不能一张挂一个监听。 */
function sync(): void {
  const bridge = getDesktopBridge()?.pausedFeatures
  if (!bridge || bridge === synced) return
  synced = bridge
  const refresh = () => {
    void bridge.snapshot().then((paused) => usePausedFeatureStore.setState({ paused })).catch(() => undefined)
  }
  bridge.onChanged(refresh)
  refresh()
}

export function usePausedFeature(feature: PausableFeature): boolean {
  useEffect(sync, [])
  return usePausedFeatureStore((state) => state.paused.includes(feature))
}
