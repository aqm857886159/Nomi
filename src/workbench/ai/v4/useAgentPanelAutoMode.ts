import { useCallback } from 'react'
import type { PermissionTier } from './agentPanelV4Types'

/** 只有切进直接生成时，才把卡上选中的清晰度用于之后的生成。当前等答复的批次仍须单独确认。 */
export function useAgentPanelAutoMode(
  permission: PermissionTier,
  setPermission: (tier: PermissionTier) => void,
  settleTier: () => void,
) {
  return useCallback((tier: PermissionTier) => {
    if (tier === 'direct' && permission !== 'direct') settleTier()
    setPermission(tier)
  }, [permission, setPermission, settleTier])
}
