import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { readProjectReferenceOriginals } from "../assets/projectAssetStore";
import { readLocalAssetAddress } from "../assets/assetPaths";
import { isReferenceUrl } from "../catalog/taskParamsReferences";
import { desktopT } from "../desktopStrings";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { isCanvasPreviewAddress, originalBesidePreview, withoutCanvasView } from "../shared/canvas/canvasReferenceUrl";
import { readSelectedComfyReferenceContract, type ParameterReferenceSelection } from "../shared/contracts/parameterReferenceContract";
import { GENERIC_REFERENCE_KEYS, REFERENCE_PARKED_KEY } from "../shared/modelArchetypes/referenceKeys";
import { referenceFailure } from "../shared/referenceFailure";

/** 他点过头的那一份在这里会变样（同一张图的两个地址并成一张）：不照发，回卡上看新价再点。 */
const requoteRequired = (): Error => Object.assign(new Error("generation_requote_required"),
  { code: "generation_input_changed", reason: "generation_requote_required" });

const invalidReference = (address: string, nodeId: unknown): Error => referenceFailure({
  address,
  nodeId: typeof nodeId === "string" ? nodeId : undefined,
  message: name => desktopT("tasks.referenceOriginalRequired", { name }),
});

/** 一处都没换就交回原来那一个：发送前几道「手里这份和先前读过的还是不是同一份」的检查看的就是它，复制一份会让它们看不见改动。 */
function keptUnlessChanged<T extends object>(before: T, after: T): T {
  const keys = Object.keys(before) as Array<keyof T>;
  return keys.length === Object.keys(after).length && keys.every(key => Object.is(before[key], after[key])) ? before : after;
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

  function resolve(address: string): string {
    const given = address.trim(), alias = withoutCanvasView(given);
    // 不在项目里的单（试模型）：本机地址自己写着它是哪个项目的，照它去找原件，不能当场说找不到。
    const owner = projectId || readLocalAssetAddress(alias)?.projectId || "";
    // 现在就在项目里的原件：地址照旧（缩小视图换回它的文件）。只有认老地址、小图时才建一次全库的表。
    if (!isCanvasPreviewAddress(alias) && absolutePathFromLocalAssetUrl(alias, owner)) {
      const kept = alias === given ? address : alias;
      normalized.set(given, kept);
      return kept;
    }
    registry ??= readProjectReferenceOriginals(owner);
    const original = registry.byAddress.get(alias)?.url
      ?? (isCanvasPreviewAddress(alias)
        ? originalBesidePreview(alias, [...registry.byId.values()].map(asset => asset.url))
        : alias === given ? address : alias);
    if (original === undefined) {
      if (beforeQuote) return address;
      throw invalidReference(alias, extras?.nodeId);
    }
    normalized.set(given, original);
    return original;
  }

  function mapSlot(value: unknown, exact = false): unknown {
    if (isReferenceUrl(value) || (exact && typeof value === "string" && value.trim())) return resolve(value);
    if (Array.isArray(value)) {
      // 同一项写两次是他按位置排的（A/B/A），照发；写法不同的两项换成了一模一样的一项（同一张图、同一个用途），
      // 就是一张发两遍。角色清单里的项按整项比，首帧和尾帧用同一张图是两个用途。
      const givenAs = new Map<string, string>();
      const written = (item: unknown): string => typeof item === "string" ? item.trim() : JSON.stringify(item);
      return keptUnlessChanged(value, value.flatMap(item => {
        const mapped = mapSlot(item, exact);
        const sent = written(mapped), given = written(item), prior = givenAs.get(sent);
        if (prior !== undefined && prior !== given) {
          if (beforeQuote) return [];
          throw requoteRequired();
        }
        givenAs.set(sent, given);
        return [mapped];
      }));
    }
    if (isJsonRecord(value)) return keptUnlessChanged(value, Object.fromEntries(Object.entries(value).map(([field, item]) => [field, mapSlot(item)])));
    return value;
  }

  // Only declared reference carriers are inspected. Parameter text and arbitrary URLs are left alone.
  const output = { ...extras };
  if (isJsonRecord(extras.archetypeInput)) {
    output.archetypeInput = keptUnlessChanged(extras.archetypeInput, Object.fromEntries(Object.entries(extras.archetypeInput).map(([key, value]) =>
      [key, GENERIC_REFERENCE_KEYS.has(key) ? mapSlot(value) : value])));
  }
  for (const [key, value] of Object.entries(extras)) {
    if (exactKeys.has(key)) output[key] = mapSlot(value, true);
    else if (GENERIC_REFERENCE_KEYS.has(key) && key !== REFERENCE_PARKED_KEY) output[key] = mapSlot(value);
  }
  if (Array.isArray(extras.activeAssetUrls) && normalized.size) {
    output.activeAssetUrls = keptUnlessChanged(extras.activeAssetUrls,
      [...new Set(extras.activeAssetUrls.map(value => typeof value === "string" ? normalized.get(value) ?? value : value))]);
  }
  return keptUnlessChanged(extras, output);
}

/** 主进程自己开的单（试模型、连接自检等）：冻结要他点头的那一份之前先并好，报几张就发几张。 */
export const mergedReferencesForQuote = (params: JsonRecord): JsonRecord =>
  resolvePaidReferenceOriginals(typeof params.projectId === "string" ? params.projectId.trim() : "", params, { vendorKey: "" }, true) ?? params;
