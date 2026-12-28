import { useCallback, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import type { PermissionTier } from './agentPanelV4Types'
import type { AgentPanelSpendCard } from './useAgentPanelSpendCard'
import type { StarterVideoResolution } from '../../generationCanvas/model/generationModelDefaults'

/** 直接生成只影响下一批。即使菜单已经收起，也要等到清晰度确认写入再授权。 */
export function useAgentPanelAutoMode(
  permission: PermissionTier,
  setPermission: (tier: PermissionTier, expectedResolution?: StarterVideoResolution | null) => void,
  settleTier: AgentPanelSpendCard['settleTier'],
) {
  const { t } = useTranslation()
  const intent = useRef(0)
  useLayoutEffect(() => () => { intent.current++ }, [permission])
  return useCallback((tier: PermissionTier) => {
    const current = ++intent.current
    if (tier !== 'direct') return setPermission(tier)
    if (permission === 'direct') return
    void settleTier().then(resolution => {
      if (intent.current !== current || resolution === undefined) return
      if (resolution === false) return toast(t('agentPanelV4.directTierNotSaved'), 'error')
      setPermission(tier, resolution)
    })
  }, [permission, setPermission, settleTier, t])
}
