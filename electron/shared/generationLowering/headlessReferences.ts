/**
 * 没有档案模式可读时（headless / MCP、Run 没带 modeId）的放置：**按 body 推一份声明**，再交给唯一的降级函数。
 *
 * 以前这一段是 taskParams 里的 headless 投影自己挑键、自己定形状、自己写值——三份拼法之一。
 * 现在它只回答「这条 body 有哪几个参考位、各收什么」（推导只读 shared 的键声明表：族、多值、形状、帧意图，
 * 不按键名猜），放进去的那一步交给 `lowerGenerationIntent`，与画布、Run 同一个函数。
 *
 * 推导规则：
 *  · 帧意图优先：调用方明确给了首帧 / 尾帧，且 body 有声明为该帧的空位 → 放那里，并从族池里取走这张；
 *  · 每族至多一个位：优先多值键（扁平列表的天然去处），没有才用单值键（单值位只放第一张）；
 *  · 跳过对象形态键（角色数组 / content 项）与派生载体：它们只有拿得到模式的那一层才造得对；
 *  · 既有值优先：键上已经有值（调用方显式给，或画布已放好）→ 不碰；
 *  · 画布和显式参数已放好的素材逐项退出候选池，其余素材照常放置。
 * 推出来的每个位编译成一个绑定（`slotBinding`，与档案槽同一个编译器），写入交给同一个解析写入过程。
 *
 * 不读盘、不认供应商名。读「携带了哪些参考」是调用方的事（taskParams），这里只收读好的结果。
 */
import { bodyReferencedParamKeys } from "../../catalog/paramTranslate";
import {
  referenceFrameKindFor,
  referenceKeyCapacityDeclarationFor,
  referenceKeyShapeFor,
  type ReferenceFamily,
  type ReferenceFrameKind,
  type ReferenceModelContext,
} from "../modelArchetypes/referenceKeys";
import type { ArchetypeReferenceSlotKind } from "../videoCapabilities/types";
import type { CustomCapabilityModeV1 } from "../customCapabilityContract";
import { declarationForMode, slotBinding } from "./declarationForMode";
import { lowerGenerationIntent, type IntentReference, type LoweredGeneration, type ReferenceBinding } from "./lowerGenerationIntent";

type FamilyUrls = Readonly<Record<ReferenceFamily, readonly string[]>>;

/** 调用方读好的参考来源。 */
type HeadlessReferenceSources = Readonly<{
  /** 每族携带的全部参考（标准输入键 + 画布已放好的 + 声明的 Comfy 参考）。 */
  carried: FamilyUrls;
  /** 已放进模板读取的字段或画布已按角色分配的素材。 */
  placed: FamilyUrls;
  /** 调用方明确说了「这一张是首帧 / 尾帧」。 */
  frames: Readonly<Partial<Record<ReferenceFrameKind, string>>>;
  /** 这个键上已经有值 → 不覆盖。 */
  occupied: (key: string) => boolean;
  /** 标准聚合位 `reference_images` 由模板参数层自己从 `referenceImages` 造，这里不再放一份。 */
  standardAggregateCarried: boolean;
}>;

type HeadlessCapacityProblem = Readonly<{ family: ReferenceFamily; max: number; count: number }>;

const ARRAY_KIND_FOR_FAMILY: Readonly<Record<ReferenceFamily, ArchetypeReferenceSlotKind>> = {
  image: "image_ref",
  video: "video_ref",
  audio: "audio_ref",
};
const FAMILIES: readonly ReferenceFamily[] = ["image", "video", "audio"];

/** 手填调用有已核准的方式，不从旧模板猜槽。发送口只读素材，键、顺序、合并和上限都由声明编译。 */
export function lowerDeclaredHeadlessReferences(
  mode: CustomCapabilityModeV1,
  urlsFor: (slot: ReferenceBinding) => readonly string[],
): LoweredGeneration {
  const declaration = declarationForMode(mode);
  const references = declaration.bindings.flatMap((slot, binding) =>
    urlsFor(slot).map((value) => ({ binding, value })));
  return lowerGenerationIntent(declaration, { references });
}

/** 什么都不放的产物（没有携带参考、或张数超了要拒）：同一个解析器产出，并入是空操作。 */
function nothingPlaced(): LoweredGeneration {
  return lowerGenerationIntent({ bindings: [], readKeys: [] }, { references: [] });
}

/**
 * 按 body 推声明并降级。返回解析产物（调用方经 `withLoweredReferences` 并进 extras），
 * 和超过声明张数的问题（调用方在花钱前拒）。
 */
export function lowerHeadlessReferences(
  createBody: unknown,
  sources: HeadlessReferenceSources,
  context?: ReferenceModelContext,
): { lowered: LoweredGeneration; problems: readonly HeadlessCapacityProblem[] } {
  if (FAMILIES.every((family) => sources.carried[family].length === 0)) return { lowered: nothingPlaced(), problems: [] };
  const bodyKeys = bodyReferencedParamKeys(createBody);
  const bindings: ReferenceBinding[] = [];
  const intent: IntentReference[] = [];
  const consumed = new Set<string>();
  const used = new Set<string>();

  for (const frame of ["first_frame", "last_frame"] as const) {
    const url = sources.frames[frame]?.trim();
    if (!url) continue;
    const key = bodyKeys.find((candidate) => {
      const declaration = referenceKeyCapacityDeclarationFor(candidate, context);
      if (!declaration || referenceFrameKindFor(candidate) !== frame) return false;
      const shape = referenceKeyShapeFor(candidate, declaration.multiImage);
      return shape !== "role-objects" && shape !== "content-items" && !sources.occupied(candidate);
    });
    if (!key) continue;
    intent.push({ binding: bindings.length, value: url });
    bindings.push(slotBinding({ kind: frame, inputKey: key, asArray: false }));
    consumed.add(url);
    used.add(key);
  }
  const pool = (family: ReferenceFamily) => sources.carried[family].filter(
    url => !consumed.has(url) && !sources.placed[family].includes(url),
  );

  const chosen = new Map<ReferenceFamily, { key: string; list: boolean; max?: number }>();
  for (const key of bodyKeys) {
    if (used.has(key)) continue;
    const declaration = referenceKeyCapacityDeclarationFor(key, context);
    if (!declaration) continue;
    const shape = referenceKeyShapeFor(key, declaration.multiImage);
    if (shape !== "single" && shape !== "list") continue;
    if (pool(declaration.family).length === 0) continue;
    if (key === "reference_images" && sources.standardAggregateCarried) continue;
    if (sources.occupied(key)) continue;
    const current = chosen.get(declaration.family);
    if (!current || (shape === "list" && !current.list)) {
      chosen.set(declaration.family, { key, list: shape === "list", ...(declaration.max === undefined ? {} : { max: declaration.max }) });
    }
  }

  for (const [family, target] of chosen) {
    const urls = pool(family);
    const binding = bindings.length;
    // 单值位只放第一张（沿用 firstReferenceImage 的优先级）；张数上限仍按全部携带的数（超了就拒，不静默截）。
    if (target.max !== undefined && urls.length > target.max) {
      return { lowered: nothingPlaced(), problems: [{ family, max: target.max, count: urls.length }] };
    }
    // 推出来的位不带 max（上限上面已按全部携带的数核过），解析写入不会再报超量。
    bindings.push(slotBinding({ kind: ARRAY_KIND_FOR_FAMILY[family], inputKey: target.key, asArray: target.list }));
    for (const url of target.list ? urls : urls.slice(0, 1)) intent.push({ binding, value: url });
  }

  return { lowered: lowerGenerationIntent({ bindings, readKeys: bodyKeys }, { references: intent }), problems: [] };
}
