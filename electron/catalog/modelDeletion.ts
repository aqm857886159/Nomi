import { isJsonRecord } from "../jsonUtils";
import type { CatalogState } from "./types";

/** Remove the selected rows and their routes from the draft, keeping deleted built-ins out of future seeds. */
export function applyModelDeletion(state: CatalogState, list: Array<{ vendorKey: string; modelKey: string }>): void {
  const keySet = new Set(list.map((t) => `${String(t?.vendorKey ?? "")}\0${String(t?.modelKey ?? "")}`));
  const suppressed = [...(state.suppressedBuiltinModels || [])];
  for (const model of state.models) {
    if (keySet.has(`${model.vendorKey}\0${model.modelKey}`) && isJsonRecord(model.meta) && typeof model.meta.catalogLifecycle === "string"
      && !suppressed.some((row) => row.vendorKey === model.vendorKey && row.modelKey === model.modelKey)) {
      suppressed.push({ vendorKey: model.vendorKey, modelKey: model.modelKey });
    }
  }
  state.suppressedBuiltinModels = suppressed;
  state.models = state.models.filter((model) => !keySet.has(`${model.vendorKey}\0${model.modelKey}`));
  state.mappings = state.mappings.filter(
    (mapping) => !mapping.modelKey || !keySet.has(`${mapping.vendorKey}\0${mapping.modelKey}`),
  );
}
