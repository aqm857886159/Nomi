import { readProjectReferenceOriginals } from "../assets/projectAssetStore";
import { readLocalAssetAddress } from "../assets/assetPaths";
import { isReferenceUrl } from "../catalog/taskParamsReferences";
import { desktopT } from "../desktopStrings";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { isCanvasPreviewAddress, originalBesidePreview, withoutCanvasView } from "../shared/canvas/canvasReferenceUrl";
import { readSelectedComfyReferenceContract, type ParameterReferenceSelection } from "../shared/contracts/parameterReferenceContract";
import { GENERIC_REFERENCE_KEYS, REFERENCE_PARKED_KEY } from "../shared/modelArchetypes/referenceKeys";
import { tagNomiError } from "../shared/nomiErrorCodes";

/** 他点过头的那一份在这里会变样（同一张图的两个地址并成一张）：不照发，回卡上看新价再点。 */
const requoteRequired = (): Error => Object.assign(new Error("generation_requote_required"),
  { code: "generation_input_changed", reason: "generation_requote_required" });

function invalidReference(position: number): Error {
  const params = { position: String(position) };
  return new Error(tagNomiError("asset-invalid", desktopT("tasks.referenceOriginalRequired", params), params));
}

/**
 * 付费前把参考图换成原件。是不是小图只认地址的来路：只有本机项目里的小图要找回原图，找不回才拦、点名第几张；
 * 别的地址（网图、供应商回来的网址、内联字节）自己就是原件，原样发。
 */
export function resolvePaidReferenceOriginals(
  projectId: string,
  extras: JsonRecord | undefined,
  selection: ParameterReferenceSelection,
  /** 开单前（还没给他看价）：两个地址是同一张就并掉；认不回的原样留着，由发送前这道闸点名。 */
  beforeQuote = false,
): JsonRecord | undefined {
  if (!extras) return extras;
  const exactKeys = new Set(readSelectedComfyReferenceContract(extras, selection)?.slots.map(slot => slot.key));
  const normalized = new Map<string, string>();
  let registry: ReturnType<typeof readProjectReferenceOriginals> | undefined;
  let ordinal = 0;

  function resolve(address: string): string {
    const position = ++ordinal;
    const given = address.trim(), alias = withoutCanvasView(given);
    // 不在项目里的单（试模型）：本机地址自己写着它是哪个项目的，照它去找原件，不能当场说找不到。
    registry ??= readProjectReferenceOriginals(projectId || readLocalAssetAddress(alias)?.projectId || "");
    const original = registry.byAddress.get(alias)?.url
      ?? (isCanvasPreviewAddress(alias)
        ? originalBesidePreview(alias, [...registry.byId.values()].map(asset => asset.url))
        : alias === given ? address : alias);
    if (original === undefined) {
      if (beforeQuote) return address;
      throw invalidReference(position);
    }
    normalized.set(given, original);
    return original;
  }

  function mapSlot(value: unknown, exact = false): unknown {
    if (isReferenceUrl(value) || (exact && typeof value === "string" && value.trim())) return resolve(value);
    if (Array.isArray(value)) {
      // 同一个地址写两次是他按位置排的（A/B/A），照发；两个不同地址换成了同一张原图，就是一张发两遍。
      const givenAs = new Map<string, string>();
      return value.flatMap(item => {
        const mapped = mapSlot(item, exact);
        if (typeof item === "string" && typeof mapped === "string") {
          const given = item.trim(), prior = givenAs.get(mapped);
          if (prior !== undefined && prior !== given) {
            if (beforeQuote) return [];
            throw requoteRequired();
          }
          givenAs.set(mapped, given);
        }
        return [mapped];
      });
    }
    if (isJsonRecord(value)) return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, mapSlot(item)]));
    return value;
  }

  // Only declared reference carriers are inspected. Parameter text and arbitrary URLs are left alone.
  const output = { ...extras };
  if (isJsonRecord(extras.archetypeInput)) {
    output.archetypeInput = Object.fromEntries(Object.entries(extras.archetypeInput).map(([key, value]) =>
      [key, GENERIC_REFERENCE_KEYS.has(key) ? mapSlot(value) : value]));
  }
  for (const [key, value] of Object.entries(extras)) {
    if (exactKeys.has(key)) output[key] = mapSlot(value, true);
    else if (GENERIC_REFERENCE_KEYS.has(key) && key !== REFERENCE_PARKED_KEY) output[key] = mapSlot(value);
  }
  if (Array.isArray(extras.activeAssetUrls) && normalized.size) {
    output.activeAssetUrls = [...new Set(extras.activeAssetUrls.map(value => typeof value === "string" ? normalized.get(value) ?? value : value))];
  }
  return output;
}

/** 主进程自己开的单（试模型、连接自检等）：冻结要他点头的那一份之前先并好，报几张就发几张。 */
export const mergedReferencesForQuote = (params: JsonRecord): JsonRecord =>
  resolvePaidReferenceOriginals(typeof params.projectId === "string" ? params.projectId.trim() : "", params, { vendorKey: "" }, true) ?? params;
