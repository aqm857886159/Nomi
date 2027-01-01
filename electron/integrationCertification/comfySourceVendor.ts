import crypto from "node:crypto";
import { readCatalog } from "../catalog/catalogStore";
import { COMFYUI_VENDOR_KEY, isComfyuiVendor } from "../catalog/types";
import { candidateRevisionId, isCandidateVendor, resolvedVendorLineageRoot } from "../shared/vendorLineage";
import { comfyOrigin } from "./integrationSessionComfyHistory";

type WorkflowSource = { baseUrl?: string; workflowVendorKey?: string; modelKey?: string };
type Catalog = ReturnType<typeof readCatalog>;

/** Root-owned models and active published candidates are the two editable rows in the workflow page. */
function ownsWorkflow(catalog: Catalog, root: string, modelKey: string): boolean {
  return catalog.models.some((model) => {
    if (model.modelKey !== modelKey) return false;
    if (model.vendorKey === root) return true;
    const owner = catalog.vendors.find((entry) => entry.key === model.vendorKey);
    return model.enabled !== false && !!owner && owner.enabled !== false && isComfyuiVendor(owner)
      && isCandidateVendor(owner) && resolvedVendorLineageRoot(catalog.vendors, owner.key) === root;
  });
}

/** Freeze the source connection, never a temporary certification candidate. */
export function submittedComfySource(key: string, modelKey?: string) {
  const catalog = readCatalog();
  const source = catalog.vendors.find((entry) => entry.key === key && isComfyuiVendor(entry));
  if (!source) throw new Error("ComfyUI connection not found");
  const root = resolvedVendorLineageRoot(catalog.vendors, source.key);
  const vendor = catalog.vendors.find((entry) => entry.key === root && isComfyuiVendor(entry) && !isCandidateVendor(entry));
  if (!vendor) throw new Error("ComfyUI connection not found");
  if (modelKey && !ownsWorkflow(catalog, root, modelKey)) throw new Error("ComfyUI workflow does not belong to the selected connection");
  return vendor;
}

/** The ledger and the actual request must use the same root. Older sessions carry only an endpoint. */
export function planComfySourceVendorKey(config: WorkflowSource) {
  const { baseUrl } = comfyOrigin(config.baseUrl);
  const catalog = readCatalog();
  const matches = catalog.vendors.filter((vendor) => isComfyuiVendor(vendor) && !isCandidateVendor(vendor)
    && String(vendor.baseUrlHint || "").trim().replace(/\/+$/, "") === baseUrl);
  const { workflowVendorKey: key, modelKey } = config;
  const eligible = key ? matches.filter((entry) => entry.key === key)
    : matches.length > 1 && modelKey ? matches.filter((entry) => ownsWorkflow(catalog, entry.key, modelKey))
      : matches;
  if (eligible.length > 1 || (!eligible.length && (key || matches.length))) throw new Error("comfy_source_connection_unavailable");
  if (eligible.length) return { sourceVendorKey: eligible[0].key, baseUrl, needsCreate: false };
  // An external client may supply a new endpoint without going through the settings catalog.
  let sourceVendorKey = COMFYUI_VENDOR_KEY;
  if (catalog.vendors.some((vendor) => vendor.key === sourceVendorKey)) {
    sourceVendorKey = "comfyui-local-" + crypto.createHash("sha256").update(baseUrl).digest("hex").slice(0, 10);
  }
  return { sourceVendorKey, baseUrl, needsCreate: true };
}

export function findStagedComfyVendor(config: WorkflowSource, modelKey: string, lineageRoot: string, submittedVendor?: string) {
  const { baseUrl } = comfyOrigin(config.baseUrl);
  const catalog = readCatalog();
  const candidates = catalog.vendors.filter((vendor) =>
    isComfyuiVendor(vendor) && Boolean(candidateRevisionId(vendor.meta))
    && String(vendor.baseUrlHint || "").trim().replace(/\/+$/, "") === baseUrl
    && resolvedVendorLineageRoot(catalog.vendors, vendor.key) === lineageRoot
    && (!submittedVendor || vendor.key === submittedVendor)
    && catalog.models.some((model) => model.vendorKey === vendor.key && model.modelKey === modelKey
      && (model.meta as { adapter?: { state?: unknown } } | undefined)?.adapter?.state === "testing"));
  return candidates.length === 1 ? candidates[0] : undefined;
}
