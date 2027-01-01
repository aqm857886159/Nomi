import React from 'react'
import { useCatalogStoreState } from '../../config/useModelOptions'
import { getDesktopBridge } from '../../desktop/bridge'
import { filterUsableAssistantTextModels } from '../ai/assistantModelIdentity'

/** Canvas nodes read the app’s existing answer. */
export const TextModelAvailability = React.createContext<boolean | null>(null)

/** The library and Agent recovery surfaces share the Agent picker’s usable text rows. */
export function useHasTextModel(): { hasTextModel: boolean | null } {
  const desktop = getDesktopBridge()
  const catalog = useCatalogStoreState(Boolean(desktop?.modelCatalog))
  const hasTextModel = React.useMemo(() => {
    if (!desktop) return true // The web preview has no desktop setup flow.
    if (catalog.status !== 'ready' || !catalog.data.fullModelsLoaded) return null
    return filterUsableAssistantTextModels(catalog.data.models).length > 0
  }, [desktop, catalog])
  return { hasTextModel }
}
