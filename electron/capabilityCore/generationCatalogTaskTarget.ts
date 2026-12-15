import type { CatalogState, ProfileKind, Vendor, Mapping } from "../catalog/types";
import { vendorForReceipt } from "../productionRun/paidSubmissionReceipt";
import type { JsonRecord } from "../jsonUtils";
import type { GenerationProviderTaskContext } from "./generationRuntimeAdapter";
import type { CatalogSelection } from "./apimartGenerationIdentity";
import { ApimartGenerationProviderError as CatalogGenerationProviderError } from "./apimartGenerationErrors";

/** Explicit semantic aliases; unknown modes cannot fall through to a paid endpoint. */
const MODE_TO_TASK_KIND: Record<string, ProfileKind> = {
  prompt_refine: "prompt_refine",
  "prompt-refine": "prompt_refine",
  text_to_image: "text_to_image",
  "text-to-image": "text_to_image",
  image_to_image: "image_edit",
  "image-to-image": "image_edit",
  image_edit: "image_edit",
  "image-edit": "image_edit",
  text_to_video: "text_to_video",
  "text-to-video": "text_to_video",
  image_to_video: "image_to_video",
  "image-to-video": "image_to_video",
  reference_to_video: "image_to_video",
  "reference-to-video": "image_to_video",
  first_last: "image_to_video",
  firstlast: "image_to_video",
  video_edit: "image_to_video",
  "video-edit": "image_to_video",
  text_to_audio: "text_to_audio",
  "text-to-audio": "text_to_audio",
  text_to_3d: "text_to_3d",
  "text-to-3d": "text_to_3d",
  image_to_3d: "image_to_3d",
  "image-to-3d": "image_to_3d",
};

export function normalizedMode(value: unknown): ProfileKind | "" {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  return MODE_TO_TASK_KIND[raw] || "";
}

export function taskKindForMode(value: unknown, vendorKey: string): ProfileKind {
  const mode = normalizedMode(value);
  if (!mode) throw new CatalogGenerationProviderError(`${vendorKey} generation mode is unsupported: ${String(value)}`);
  return mode;
}

export function readCatalogSnapshot(reader: () => CatalogState, vendorKey: string): CatalogState {
  let state: CatalogState;
  try {
    state = reader();
  } catch {
    throw new CatalogGenerationProviderError(`${vendorKey} catalog is unavailable`);
  }
  if (!state || !Array.isArray(state.vendors) || !Array.isArray(state.models) || !Array.isArray(state.mappings)) {
    throw new CatalogGenerationProviderError(`${vendorKey} catalog is invalid`);
  }
  return state;
}

export type RememberedTask = {
  modelKey: string;
  fingerprint: string;
  taskKind: ProfileKind;
  modeId?: string;
  idempotencyKey?: string;
  echoUrls: ReadonlySet<string>;
  directText?: { raw: JsonRecord; responseMapping: JsonRecord | null };
};

export type Target = Pick<CatalogSelection, "vendor" | "model" | "mapping">;

export function createTaskTargetResolver(deps: {
  vendorKey: string;
  catalogReader: () => CatalogState;
  networkVendor: (vendor: Vendor) => Vendor;
  select: (modelKey: string, taskKind: ProfileKind, modeId?: string) => CatalogSelection;
  assertDirectKeyContract: (state: CatalogState, vendor: Vendor) => void;
  selectionByTaskId: ReadonlyMap<string, RememberedTask>;
}) {
  const { vendorKey, catalogReader, networkVendor, select, assertDirectKeyContract, selectionByTaskId } = deps;
  // Receipts freeze the route. Without a receipt or model, only a uniform, model-independent operation is safe.
  return (taskId: string, context: GenerationProviderTaskContext | undefined, action: "query" | "cancel"): Target | null => {
    const receipt = context?.acceptance;
    if (receipt) {
      if (!receipt.mapping || receipt.taskId !== taskId || receipt.vendorKey !== vendorKey) throw new CatalogGenerationProviderError(`${vendorKey} invalid task receipt or connection`);
      const live = catalogReader().vendors.find(candidate => candidate.key === vendorKey && candidate.enabled);
      if (!live && receipt.authType !== "none") throw new CatalogGenerationProviderError(`${vendorKey} invalid task receipt or connection`);
      return { vendor: vendorForReceipt(receipt, live && networkVendor(live)), model: receipt.model, mapping: receipt.mapping };
    }
    const remembered = selectionByTaskId.get(taskId);
    const modelKey = context?.modelId?.trim() || remembered?.modelKey;
    const taskKind = context?.mode ? taskKindForMode(context.mode, vendorKey) : remembered?.taskKind;
    const modeId = context?.modeId || remembered?.modeId;
    if (action === "cancel" && remembered && (remembered.modelKey !== modelKey || remembered.taskKind !== taskKind
      || (remembered.modeId && modeId !== remembered.modeId))) return null;
    if (modelKey && taskKind) {
      const selected = select(modelKey, taskKind, modeId);
      if (action === "cancel" && remembered && selected.fingerprint !== remembered.fingerprint) return null;
      return selected;
    }
    const state = readCatalogSnapshot(catalogReader, vendorKey);
    const candidates = state.mappings.filter(m => m.vendorKey === vendorKey && m.enabled !== false
      && (!modelKey || !m.modelKey || m.modelKey === modelKey) && (!taskKind || m.taskKind === taskKind)
      && (!modeId || !m.modeId || m.modeId === modeId) && (action === "cancel" || m.query));
    const operation = (m: Mapping) => action === "query" ? m.query : m.abandon?.via === "cancel-operation" ? m.abandon.cancel : undefined;
    const first = candidates[0];
    if (!first || !operation(first) || /\{\{\s*(model|request)\./.test(JSON.stringify(operation(first)))) return null;
    const distinct = new Set(candidates.map(m => JSON.stringify([operation(m), m.statusMapping])));
    if (distinct.size !== 1) return null;
    const vendor = state.vendors.find(candidate => candidate.key === vendorKey && candidate.enabled);
    const model = state.models.find(candidate => candidate.vendorKey === vendorKey && candidate.enabled
      && (!first.modelKey || candidate.modelKey === first.modelKey));
    if (!vendor || !model) return null;
    assertDirectKeyContract(state, vendor);
    return { vendor, model, mapping: first };
  };
}
