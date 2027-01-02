import { listWorkbenchModelCatalogModels } from '../api/modelCatalogApi'
import { filterUsableAssistantTextModels, pausedAssistantTextModels, reconcileAssistantModelPref } from './assistantModelIdentity'
import { getAssistantModelPref, setAssistantModelPref, type AssistantModelPref } from './assistantModelPref'

/** Reconcile a saved selection with the same usable rows and retirement rules as the Agent panel. */
export async function resolveUsableAssistantModelPref({ persist = true } = {}): Promise<AssistantModelPref> {
  const pref = getAssistantModelPref()
  if (!pref) return null
  let rows
  try {
    rows = await listWorkbenchModelCatalogModels({ kind: 'text', enabled: true })
  } catch {
    // A transient catalog outage should not change the saved selection.
    return null
  }
  const current = getAssistantModelPref()
  if (current?.vendorKey !== pref.vendorKey || current.modelKey !== pref.modelKey) return null
  const resolution = reconcileAssistantModelPref(pref, filterUsableAssistantTextModels(rows), pausedAssistantTextModels(rows))
  if (resolution.kind === 'keep') return pref
  const next = resolution.kind === 'clear' ? null
    : { vendorKey: resolution.model.vendorKey, modelKey: resolution.model.modelKey }
  if (persist) setAssistantModelPref(next)
  return next
}
