import { readProjectReferenceOriginals } from "../assets/projectAssetStore";
import { isReferenceUrl } from "../catalog/taskParamsReferences";
import { desktopT } from "../desktopStrings";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { readSelectedComfyReferenceContract, type ParameterReferenceSelection } from "../shared/contracts/parameterReferenceContract";
import { GENERIC_REFERENCE_KEYS, REFERENCE_PARKED_KEY } from "../shared/modelArchetypes/referenceKeys";
import { tagNomiError } from "../shared/nomiErrorCodes";

function invalidReference(position: number, ambiguous = false): Error {
  const params = { position: String(position), ...(ambiguous ? { ambiguous: "true" } : {}) };
  return new Error(tagNomiError("asset-invalid", desktopT(ambiguous ? "tasks.referenceOriginalAmbiguous" : "tasks.referenceOriginalRequired", params), params));
}

function slotKey(role: string, position: string): string {
  return JSON.stringify([role, position]);
}

function approvedSlots(value: unknown): Map<string, string | null> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw invalidReference(1);
  const slots = new Map<string, string | null>();
  for (const [index, item] of value.entries()) {
    if (!isJsonRecord(item) || typeof item.role !== "string" || typeof item.position !== "string"
        || (typeof item.asset !== "string" && item.asset !== null)) throw invalidReference(index + 1);
    const key = slotKey(item.role, item.position);
    if (slots.has(key)) throw invalidReference(index + 1);
    slots.set(key, item.asset);
  }
  return slots;
}

/** Read the approved positions; an old request may identify an original by a unique registry alias. */
export function resolvePaidReferenceOriginals(
  projectId: string,
  extras: JsonRecord | undefined,
  approved: unknown,
  selection: ParameterReferenceSelection,
): JsonRecord | undefined {
  const slots = approvedSlots(approved);
  if (!extras && !slots?.size) return extras;
  const input = extras ?? {};
  const exactKeys = new Set(readSelectedComfyReferenceContract(input, selection)?.slots.map(slot => slot.key));
  const seenSlots = new Set<string>();
  const normalized = new Map<string, string>();
  let registry: ReturnType<typeof readProjectReferenceOriginals> | undefined;
  let ordinal = 0;

  function resolve(role: string, path: readonly (string | number)[], address: string): string {
    const key = slotKey(role, JSON.stringify(path));
    const index = ++ordinal;
    const claim = slots?.get(key);
    const assetNumber = claim?.startsWith("asset:") ? claim.slice("asset:".length) : undefined;
    const alias = address.trim();
    registry ??= readProjectReferenceOriginals(projectId);
    const recognized = registry.byAddress.get(alias);
    if (recognized === null) throw invalidReference(index, true);
    const asset = assetNumber === undefined ? recognized : registry.byId.get(assetNumber);
    if (!asset || asset.id !== recognized?.id || (slots && !slots.has(key))) throw invalidReference(index);
    seenSlots.add(key);
    normalized.set(alias, asset.url);
    return asset.url;
  }

  function mapSlot(role: string, path: readonly (string | number)[], value: unknown, exact = false): unknown {
    if (isReferenceUrl(value) || (exact && typeof value === "string" && value.trim())) return resolve(role, path, value);
    if (Array.isArray(value)) return value.map((item, index) => mapSlot(role, [...path, index], item, exact));
    if (isJsonRecord(value)) return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, mapSlot(role, [...path, field], item)]));
    return value;
  }

  // Only declared reference carriers are inspected. Parameter text and arbitrary URLs are left alone.
  const output = { ...input };
  if (isJsonRecord(input.archetypeInput)) {
    output.archetypeInput = Object.fromEntries(Object.entries(input.archetypeInput).map(([key, value]) =>
      [key, GENERIC_REFERENCE_KEYS.has(key) ? mapSlot("archetypeInput", [key], value) : value]));
  }
  for (const [key, value] of Object.entries(input)) {
    if (exactKeys.has(key)) output[key] = mapSlot(key, [], value, true);
    else if (GENERIC_REFERENCE_KEYS.has(key) && key !== REFERENCE_PARKED_KEY) output[key] = mapSlot(key, [], value);
  }
  if (slots) {
    const missing = [...slots.keys()].findIndex(key => !seenSlots.has(key));
    if (missing !== -1) throw invalidReference(missing + 1);
  }
  if (Array.isArray(input.activeAssetUrls) && normalized.size) {
    output.activeAssetUrls = [...new Set(input.activeAssetUrls.map(value => typeof value === "string" ? normalized.get(value) ?? value : value))];
  }
  return output;
}
