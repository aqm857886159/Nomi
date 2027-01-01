import { listWorkbenchModelCatalogModels } from '../api/modelCatalogApi'
import { filterUsableAssistantTextModels, retainedAssistantTextModels, reconcileAssistantModelPref } from './assistantModelIdentity'
import { getAssistantModelPref, setAssistantModelPref, type AssistantModelPref } from './assistantModelPref'

/** Reconcile a saved selection with the same usable rows and retirement rules as the Agent panel. */
export async function resolveUsableAssistantModelPref(): Promise<AssistantModelPref> {
  const pref = getAssistantModelPref()
  if (!pref) return null
  let rows
  try {
    rows = await listWorkbenchModelCatalogModels({ kind: 'text', enabled: true })
  } catch {
    // Main can validate the original identity. Omitting it would fall back to automatic selection.
    return pref
  }
  const current = getAssistantModelPref()
  if (current?.vendorKey !== pref.vendorKey || current.modelKey !== pref.modelKey) return pref
  const resolution = reconcileAssistantModelPref(pref, filterUsableAssistantTextModels(rows), retainedAssistantTextModels(rows))
  if (resolution.kind === 'keep') return pref
  const next = resolution.kind === 'clear' ? null
    : { vendorKey: resolution.model.vendorKey, modelKey: resolution.model.modelKey }
  setAssistantModelPref(next)
  return next
}
