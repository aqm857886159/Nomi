import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { ModelSettingsPage } from './modelSettingsNavigation'

export function useIntegrationHandoffs(
  loaded: boolean,
  refresh: () => void,
  openPage: (page: Extract<ModelSettingsPage, { type: 'add' }>) => void,
) {
  const [integrationHandoffs, setIntegrationHandoffs] = React.useState<IntegrationHandoff[]>([])
  const pendingList = React.useRef<symbol | null>(null)
  const openedIntegrationHandoff = React.useRef<string | null>(null)
  const verificationRefreshTimer = React.useRef<number | null>(null)

  const reloadIntegrationHandoffs = React.useCallback(async () => {
    const list = getDesktopBridge()?.onboarding?.integrationHandoffList
    if (!list) return
    const request = Symbol()
    pendingList.current = request
    try {
      const entries = await list()
      // A poll started before acknowledgement must not restore a dismissed request.
      if (pendingList.current === request) setIntegrationHandoffs(entries)
    } catch (error) {
      logRendererWarn('onboarding-handoff-refresh-failed', undefined, error)
    } finally {
      if (pendingList.current === request) pendingList.current = null
    }
  }, [])

  const refreshAfterIntegrationVerification = React.useCallback(() => {
    if (verificationRefreshTimer.current !== null) {
      window.clearTimeout(verificationRefreshTimer.current)
      verificationRefreshTimer.current = null
    }
    refresh()
    let attempts = 0
    const tick = () => {
      refresh()
      attempts += 1
      if (attempts < 60) verificationRefreshTimer.current = window.setTimeout(tick, 500)
      else verificationRefreshTimer.current = null
    }
    verificationRefreshTimer.current = window.setTimeout(tick, 500)
  }, [refresh])
  React.useEffect(() => () => {
    if (verificationRefreshTimer.current !== null) window.clearTimeout(verificationRefreshTimer.current)
  }, [])
  React.useEffect(() => {
    if (!loaded) return
    void reloadIntegrationHandoffs()
    const subscribe = getDesktopBridge()?.onboarding?.integrationHandoffSubscribe
    const unsubscribe = subscribe?.(() => { void reloadIntegrationHandoffs() })
    const timer = window.setInterval(() => {
      if (!pendingList.current) void reloadIntegrationHandoffs()
    }, 1000)
    return () => {
      pendingList.current = null
      unsubscribe?.()
      window.clearInterval(timer)
    }
  }, [loaded, reloadIntegrationHandoffs])
  React.useEffect(() => {
    if (!loaded) return
    const credential = integrationHandoffs.find((item) => item.target === 'credential')
    if (!credential || openedIntegrationHandoff.current === credential.requestId) return
    openedIntegrationHandoff.current = credential.requestId
    openPage({ type: 'add', integrationSessionId: credential.sessionId })
  }, [loaded, integrationHandoffs, openPage])

  return { integrationHandoffs, setIntegrationHandoffs, reloadIntegrationHandoffs, refreshAfterIntegrationVerification }
}
