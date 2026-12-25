import React, { type JSX } from 'react'
import type { IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import {
  createModelSettingsNavigation,
  pruneStaleIntegrationPages,
  resolveSelfCheckBackNavigation,
  type ModelSettingsNavigation,
  type ModelSettingsPage,
  type SelfCheckReturnOrigin,
} from './modelSettingsNavigation'
import type { SelfCheckBackPayload } from './IntegrationSelfCheckPanel'
import type { ChipModel } from './ModelChipGroups'
import type { OnboardingVendorMeta } from './useOnboardingDrawerCatalog'

export function useIntegrationHandoffNavigation({
  page,
  integrationHandoffs,
  models,
  vendorMeta,
  setNavigation,
  setIntegrationHandoffs,
  reloadIntegrationHandoffs,
  refresh,
}: {
  page: ModelSettingsPage
  integrationHandoffs: readonly IntegrationHandoff[]
  models: readonly ChipModel[]
  vendorMeta: ReadonlyMap<string, OnboardingVendorMeta>
  setNavigation: React.Dispatch<React.SetStateAction<ModelSettingsNavigation>>
  setIntegrationHandoffs: React.Dispatch<React.SetStateAction<IntegrationHandoff[]>>
  reloadIntegrationHandoffs: () => Promise<void>
  refresh: () => void
}) {
  const selfCheckReturnOriginRef = React.useRef<SelfCheckReturnOrigin | null>(null)
  const workflowOpenRequestRef = React.useRef(0)
  // Keep focus on the credential session that just exited until the user leaves
  // home or explicitly opens a queued verification, regardless of list timing.
  const [focusedCredentialSessionId, setFocusedCredentialSessionId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (page.type === 'home') return
    if (page.type === 'add' && page.integrationSessionId) {
      setFocusedCredentialSessionId(page.integrationSessionId)
      return
    }
    setFocusedCredentialSessionId(null)
  }, [page])

  React.useEffect(() => {
    const active = new Set(integrationHandoffs.filter((item) => item.target === 'credential').map((item) => item.sessionId))
    setNavigation((current) => pruneStaleIntegrationPages(current, active))
  }, [integrationHandoffs, setNavigation])

  const openVerificationHandoff = React.useCallback(
    (origin?: SelfCheckReturnOrigin) => {
      selfCheckReturnOriginRef.current = origin ?? null
      setFocusedCredentialSessionId(null)
      setNavigation(createModelSettingsNavigation())
      void reloadIntegrationHandoffs()
    },
    [reloadIntegrationHandoffs, setNavigation],
  )

  const leaveIntegrationSelfCheck = React.useCallback(
    ({ modelKey, baseUrl, requestId }: SelfCheckBackPayload) => {
      setIntegrationHandoffs((cur) => cur.filter((item) => item.requestId !== requestId))
      const origin = selfCheckReturnOriginRef.current
      const workflowRequestId = ++workflowOpenRequestRef.current
      const vendors = [...vendorMeta.entries()].map(([vendorKey, meta]) => ({ vendorKey, baseUrl: meta.baseUrl }))
      setNavigation((cur) =>
        resolveSelfCheckBackNavigation(cur, {
          origin,
          sessionModelKey: modelKey,
          sessionBaseUrl: baseUrl,
          models,
          vendors,
          requestId: workflowRequestId,
        }),
      )
      selfCheckReturnOriginRef.current = null
      void reloadIntegrationHandoffs()
      refresh()
    },
    [models, vendorMeta, setIntegrationHandoffs, reloadIntegrationHandoffs, refresh, setNavigation],
  )

  const clearReturnOrigin = React.useCallback(() => {
    selfCheckReturnOriginRef.current = null
  }, [])

  const verificationHandoff = integrationHandoffs.find(
    (item) => item.target === 'verification' && (!focusedCredentialSessionId || item.sessionId === focusedCredentialSessionId),
  )

  return {
    verificationHandoff,
    openVerificationHandoff,
    leaveIntegrationSelfCheck,
    clearReturnOrigin,
  }
}

export function InterruptedHandoffSlots({
  handoff,
  interrupted,
  renderWizard,
  renderConnectionWorkspace,
}: {
  handoff: Extract<ModelSettingsPage, { type: 'add' }> | null
  interrupted: ModelSettingsPage | undefined
  renderWizard: (page: Extract<ModelSettingsPage, { type: 'add' }>) => JSX.Element
  renderConnectionWorkspace: (
    vendorKey: string,
    focus?: Extract<ModelSettingsPage, { type: 'connection' }>['focus'],
  ) => JSX.Element
}): JSX.Element {
  // Keep the interrupted form (manual add, picker state, or saved connection)
  // in its own React slot. The active page comes first for Back/Escape dispatch.
  return (
    <>
      {handoff && renderWizard(handoff)}
      {interrupted?.type === 'add' && (
        <div hidden={!!handoff} inert={!!handoff} className={handoff ? undefined : 'contents'}>
          {renderWizard(interrupted)}
        </div>
      )}
      {interrupted?.type === 'connection' && (
        <div hidden={!!handoff} inert={!!handoff} className={handoff ? undefined : 'contents'}>
          {renderConnectionWorkspace(interrupted.vendorKey, interrupted.focus)}
        </div>
      )}
    </>
  )
}
