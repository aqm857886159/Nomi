import React from 'react'

import { useOpenProjectId } from '../project/useOpenProjectId'
import { useProductionRunStore } from './productionRunStore'

/** 只在打开面板时选取整卡，后续由面板按推送的修订号读取详情。 */
export function useActiveProductionRun(projectId?: string | null, options: { enabled?: boolean } = {}) {
  const openProjectId = useOpenProjectId()
  const enabled = options.enabled ?? true
  const state = useProductionRunStore()
  const resolvedProjectId = enabled ? (projectId ?? openProjectId) : null

  React.useEffect(() => {
    if (!resolvedProjectId) {
      useProductionRunStore.getState().reset()
      return
    }
    void useProductionRunStore.getState().load(resolvedProjectId)
  }, [resolvedProjectId])

  return state
}
