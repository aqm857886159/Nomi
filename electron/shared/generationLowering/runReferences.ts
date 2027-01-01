/**
 * Run 路（引擎 B）的参考：合同里的参考与显式参考参数 → 绑定 + 意图，交给唯一的解析写入过程（`lowerGenerationIntent`）。
 *
 * 首尾帧与画布同一份答案：方式声明里那一格的键和形状，加上画布随请求带的 `firstFrameUrl` / `lastFrameUrl`
 * （单图位、帧键由发送口照画布那一步推出来）。这里**不按键名判断请求体收不收首帧**——发之前由
 * `assertReferencesReachBody` 拿真请求体核。
 * 旧落点规则（同组写法 body 读到的全写、都不读写组首；角色数组落 body 读的第一个写法；
 * 已有值优先；授权地址冲突就拒）在这里写成**绑定声明**，与档案槽编译出来的绑定是同一种东西、走同一个写入过程。
 * 这里只做两件事：把每条参考指到一个绑定（合同角色 / 素材种类 → 合并槽、旧落点，或明着拒），以及把冲突说成 Run 的错误。
 * 键归哪一族、什么形状、是不是首尾帧，只读 shared 的键声明表（`referenceKeys.ts`），不认供应商。
 */
import { bodyReferencedParamKeys } from "../../catalog/paramTranslate";
import { isJsonRecord } from "../../jsonUtils";
import {
  referenceFrameKindFor,
  referenceKeyDeclarationFor,
  referenceKeyShapeFor,
  RUN_PATH_REFERENCE_KEYS,
  TRANSLATED_REFERENCE_INPUT_KEYS,
  type ReferenceFamily,
  type ReferenceFrameKind,
} from "../modelArchetypes/referenceKeys";
import type { ArchetypeMode, ArchetypeReferenceSlotKind } from "../videoCapabilities/types";
import { combineForMode, declarationForMode } from "./declarationForMode";
import { lowerGenerationIntent, withLoweredReferences, type IntentReference, type ReferenceBinding } from "./lowerGenerationIntent";

/** 标准输入键（`referenceInputParams` 认得、会归一成 headless 的携带参考）。 */
const STANDARD_LIST_KEY: Readonly<Record<ReferenceFamily, string>> = {
  image: "referenceImageUrls",
  video: "referenceVideoUrls",
  audio: "referenceAudioUrls",
};
const STANDARD_FRAME_KEY: Readonly<Record<ReferenceFrameKind, string>> = {
  first_frame: "first_frame_url",
  last_frame: "last_frame_url",
};
/** 请求里的单图位（画布把首帧 / 那一张图发到这里）。 */
const SINGLE_IMAGE_KEY = "image_url";
/**
 * 请求里携带首尾帧的键。首帧用画布那一个（`firstFrameUrl`，单图位 `image_url` 由它推出来）；
 * 尾帧只用帧键：单图位是「首帧 / 那一张图」，只给了尾帧时不许把它顶进首帧发出去。
 */
const CARRIED_FRAME_KEY: Readonly<Record<ReferenceFrameKind, string>> = {
  first_frame: "firstFrameUrl",
  last_frame: "last_frame_url",
};
const TRANSLATED: ReadonlySet<string> = new Set(TRANSLATED_REFERENCE_INPUT_KEYS);

/**
 * Run 路合同参数认的参考键，按「同族 + 同形状（首 / 尾帧按帧意图）」分组：一组就是**同一个参考位的几种写法**。
 * 从声明表推出来（Run 路键表 × 族 × 形状 × 帧意图），组内顺序 = 声明顺序。
 */
function groupIdOf(key: string): string | null {
  if (!RUN_PATH_REFERENCE_KEYS.has(key)) return null;
  const declaration = referenceKeyDeclarationFor(key);
  if (!declaration) return null;
  return `${declaration.family}:${referenceFrameKindFor(key) ?? referenceKeyShapeFor(key, declaration.multiImage)}`;
}

const RUN_REFERENCE_GROUPS: ReadonlyMap<string, readonly string[]> = (() => {
  const groups = new Map<string, string[]>();
  for (const key of RUN_PATH_REFERENCE_KEYS) {
    const id = groupIdOf(key);
    if (id) groups.set(id, [...(groups.get(id) ?? []), key]);
  }
  return groups;
})();

export type RunReferenceGroup = Readonly<{
  keys: readonly string[];
  shape: "list" | "role-objects" | "frame";
}>;

/** 全部参考位分组（校验、计数、捞 URL 都按组走，一组只认第一个有值的写法）。 */
export function runReferenceGroups(): readonly RunReferenceGroup[] {
  return [...RUN_REFERENCE_GROUPS.entries()].map(([id, keys]) => {
    const tail = id.slice(id.indexOf(":") + 1);
    return { keys, shape: tail === "role-objects" ? "role-objects" : tail === "list" || tail === "single" ? "list" : "frame" };
  });
}

/** 这个键所在的组（不是 Run 路参考键 → null）。 */
export function runReferenceGroupOf(key: string): readonly string[] | null {
  const id = groupIdOf(key);
  return id ? RUN_REFERENCE_GROUPS.get(id) ?? null : null;
}

/** 这个键在组里的标准写法（组的第一个键，报错时用它称呼这个参考位）。 */
export function runReferenceGroupHead(key: string): string {
  return runReferenceGroupOf(key)?.[0] ?? key;
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);
}

export class RunReferenceError extends Error {
  constructor(
    message: string,
    readonly reason: "conflict" | "not-in-use" | "unsupported-role",
    readonly detail: Readonly<{ role?: string; kind?: string }> = {},
  ) {
    super(message);
    this.name = "RunReferenceError";
  }
}

/** 合同参考 → 槽种（素材种类优先，其次合同角色词；reference / character 都是图片参考槽）。 */
function slotKindForContractReference(reference: { kind?: string; role?: string }): ArchetypeReferenceSlotKind {
  return reference.kind === "video" ? "video_ref"
    : reference.kind === "audio" ? "audio_ref"
      : reference.role === "first_frame" ? "first_frame"
        : reference.role === "last_frame" ? "last_frame"
          : "image_ref";
}

type ApprovedRunReference = Readonly<{ url: string; kind?: string; role?: string }>;

/** 档案声明且模板实际读取的原生槽。路径和批准顺序只供回读，不能混进供应商参数。 */
export type RunReferenceSlot = Readonly<{
  kind: "image_ref" | "source_video";
  key: string;
  path: string[];
  urls: readonly string[];
}>;

/** 沿模板对象找到参数所在的字段。数组是一个整体（模板渲染会在这里展开内容项）。 */
function referenceFieldPath(body: unknown, key: string): string[] | undefined {
  const path: string[] = [];
  while (isJsonRecord(body)) {
    const entry = Object.entries(body).find(([, value]) => bodyReferencedParamKeys(value).includes(key));
    if (!entry) return;
    path.push(entry[0]);
    body = entry[1];
  }
  return path.length ? path : undefined;
}

function declaredReferenceSlots(bindings: readonly ReferenceBinding[], body: unknown) {
  return bindings.flatMap<Omit<RunReferenceSlot, "urls"> & { index: number }>(({ kind, target, encoding, max }, index) => {
    if (target.select !== "declared" || runReferenceGroupOf(target.key)) return [];
    const single = encoding.shape === "url" && max === 1;
    if (kind === "image_ref") {
      if (!single && encoding.shape !== "url-list" && encoding.shape !== "content-items") return [];
    } else if (kind !== "source_video" || !single || bindings.some(slot => slot.kind === "video_ref")) return [];
    const path = referenceFieldPath(body, target.key);
    return path ? [{ index, kind, key: target.key, path }] : [];
  });
}

const FAMILY_SLOT_KIND: Readonly<Record<ReferenceFamily, ArchetypeReferenceSlotKind>> = {
  image: "image_ref",
  video: "video_ref",
  audio: "audio_ref",
};

/** 旧落点：一族一个参考位，body 读到的同组写法全写、都不读写组首；同一参考位已有值就沿用。 */
function legacyListBinding(family: ReferenceFamily): ReferenceBinding {
  const key = STANDARD_LIST_KEY[family];
  return {
    kind: FAMILY_SLOT_KIND[family],
    target: { select: "every-read-or-head", keys: runReferenceGroupOf(key) ?? [key] },
    encoding: { shape: "url-list" },
    keepGroupValueAt: key,
  };
}

/** 画布那份携带键；同一参考位合同里写死了别的地址 → 同一个写入过程报冲突。给了几张取最后一张。 */
function carriedFrameBinding(frame: ReferenceFrameKind): ReferenceBinding {
  const key = CARRIED_FRAME_KEY[frame];
  return { kind: frame, target: { select: "every-read-or-head", keys: [key] }, encoding: { shape: "url", pick: "last" } };
}

const LEGACY_APPROVED_BINDINGS: readonly ReferenceBinding[] = [
  legacyListBinding("image"),
  legacyListBinding("video"),
  legacyListBinding("audio"),
  carriedFrameBinding("first_frame"),
  carriedFrameBinding("last_frame"),
];
const LEGACY_IMAGE = 0;
const LEGACY_VIDEO = 1;
const LEGACY_AUDIO = 2;
const CARRIED_FRAME: Readonly<Record<ReferenceFrameKind, number>> = { first_frame: 3, last_frame: 4 };

/** 参考位分组 = 已有值与授权地址比对的单位。 */
function referencePositions(): readonly (readonly string[])[] {
  return runReferenceGroups().map(({ keys }) => keys);
}

/**
 * 授权时封存的参考 → 意图（每条指到一个绑定）→ 解析写入。数组形状和重复项保持原样。
 * 返回新参数、这一步写下的键（调用方报「参数不支持」时按参考位称呼它们），和画布携带键 `carried`
 * ——它不是请求体参数，不进「这条 mapping 收不收」那一关，发送口单独带给参数层。
 */
export function placeApprovedRunReferences(
  parameters: Record<string, unknown>,
  references: readonly ApprovedRunReference[],
  createBody: unknown,
  mode: ArchetypeMode | null,
): { parameters: Record<string, unknown>; placedKeys: readonly string[]; carried: Record<string, unknown>; nativeSlots: readonly RunReferenceSlot[] } {
  const bodyKeys = bodyReferencedParamKeys(createBody);
  const combine = mode ? combineForMode(mode, createBody) : null;
  // 张数仍由 Run 的 assertResolvedReferences 按族核；这里不增加单槽超量拒发或模式固定参数。
  const modeBindings = mode ? declarationForMode(mode, createBody).bindings : [];
  const native = combine ? [] : declaredReferenceSlots(modeBindings, createBody);
  const bindings = [...modeBindings, ...LEGACY_APPROVED_BINDINGS];
  const legacy = (index: number): number => modeBindings.length + index;
  const image = native.find(slot => slot.kind === "image_ref")?.index ?? legacy(LEGACY_IMAGE);
  const video = native.find(slot => slot.kind === "source_video")?.index ?? legacy(LEGACY_VIDEO);
  const intent: IntentReference[] = references.flatMap((reference): IntentReference[] => {
    const kind = slotKindForContractReference(reference);
    const combined = modeBindings.findIndex((binding) => binding.kind === kind && binding.target.select === "combined");
    if (combined >= 0) return [{ binding: combined, value: reference.url }];
    if (reference.kind === "video") return [{ binding: video, value: reference.url }];
    if (reference.kind === "audio") return [{ binding: legacy(LEGACY_AUDIO), value: reference.url }];
    // 这一档合并里没有收这种参考的槽：明着拒，不带着合同角色词错发。
    if (combine) throw new RunReferenceError("not-in-use", "not-in-use", { role: reference.role ?? "reference", kind: reference.kind ?? "image" });
    const frame = reference.role === "first_frame" || reference.role === "last_frame" ? reference.role : null;
    if (!frame) return [{ binding: image, value: reference.url }];
    // 这一帧的格：帧格；首帧没有帧格时是方式里的单图位（`image_url`，例如只叫「首帧」的单张参考格）。
    const frameSlot = modeBindings.findIndex((binding) => binding.kind === frame && binding.target.select === "declared");
    const slot = frameSlot >= 0 || frame === "last_frame" ? frameSlot
      : modeBindings.findIndex(({ target }) => target.select === "declared" && target.key === SINGLE_IMAGE_KEY);
    const target = modeBindings[slot]?.target;
    const slotKey = target?.select === "declared" && bodyKeys.includes(target.key) ? target.key : null;
    // 请求体得有地方收：这一格的键、标准帧键（含同一参考位的几种写法）；首帧且方式有这一格时，单图位也算。
    const standard = runReferenceGroupOf(STANDARD_FRAME_KEY[frame]);
    if (!slotKey && !bodyKeys.some((key) => runReferenceGroupOf(key) === standard) && (slot < 0 || frame === "last_frame")) {
      throw new RunReferenceError(`catalog mapping has unsupported reference role: ${frame}`, "unsupported-role", { role: frame });
    }
    // 请求体不读这一格的键时只带携带键（Runway 一类靠单图位收首帧）。
    return [
      ...(slotKey ? [{ binding: slot, value: reference.url }] : []),
      { binding: legacy(CARRIED_FRAME[frame]), value: reference.url },
    ];
  });
  const lowered = lowerGenerationIntent(
    { bindings, readKeys: bodyKeys, existingValues: { positions: referencePositions(), onConflict: "reject" } },
    { references: intent },
    parameters,
  );
  // 合同写死的 URL 与授权时封存的不一致 = 批准 A、要发 B。拒。
  if (lowered.problems.some(({ code }) => code === "reference_conflicts_existing")) {
    throw new RunReferenceError("catalog reference URL projection conflicts with canonical parameters", "conflict");
  }
  const placed = withLoweredReferences(structuredClone(parameters), lowered);
  const carried: Record<string, unknown> = {};
  for (const key of Object.values(CARRIED_FRAME_KEY)) {
    if (!lowered.placedKeys.includes(key)) continue;
    carried[key] = placed[key];
    delete placed[key];
  }
  const nativeSlots = native.flatMap(({ index, ...slot }) => {
    const urls = intent.flatMap(({ binding, value }) => binding === index && typeof value === "string" ? [value] : []);
    return urls.length ? [{ ...slot, urls }] : [];
  });
  return {
    parameters: placed, placedKeys: lowered.placedKeys.filter((key) => !(key in carried)), carried, nativeSlots,
  };
}

/**
 * 这个显式参考参数，这份 mapping 收不收：mapping 直接读它，或读同一参考位的另一种写法。
 * 不收 → 调用方明着拒（「参数不支持」），不偷偷丢。
 */
export function runReferenceParameterAccepted(key: string, mappingKeys: ReadonlySet<string>): boolean {
  if (mappingKeys.has(key)) return true;
  const group = runReferenceGroupOf(key);
  return Boolean(group && group.some((candidate) => mappingKeys.has(candidate)));
}

/**
 * 显式参考参数的绑定：Run 路每个参考键一个（翻译键另有去处，不在这里）。首 / 尾帧 → 标准帧键（headless 按 body 的帧位放）；
 * 角色数组 → body 读的第一个同组写法（都不读 → 不写）；URL 数组 → 这一族标准列表组里 body 读的全部写法（都不读 → 组首）。
 */
const EXPLICIT_BINDING_KEYS: readonly string[] = [...RUN_PATH_REFERENCE_KEYS].filter((key) => runReferenceGroupOf(key) && !TRANSLATED.has(key));
const EXPLICIT_BINDINGS: readonly ReferenceBinding[] = EXPLICIT_BINDING_KEYS.map((key) => {
  const frame = referenceFrameKindFor(key);
  const declaration = referenceKeyDeclarationFor(key)!;
  const kind = slotKindForContractReference({ kind: declaration.family, role: frame ?? undefined });
  if (frame) return { kind, target: { select: "every-read-or-head", keys: [STANDARD_FRAME_KEY[frame]] }, encoding: { shape: "url", pick: "first" } };
  if (referenceKeyShapeFor(key, declaration.multiImage) === "role-objects") {
    return { kind, target: { select: "first-read", keys: runReferenceGroupOf(key)! }, encoding: { shape: "role-objects" } };
  }
  const standard = STANDARD_LIST_KEY[declaration.family];
  return { kind, target: { select: "every-read-or-head", keys: runReferenceGroupOf(standard) ?? [standard] }, encoding: { shape: "url-list" } };
});

/** 显式参考参数里 body 不直接读的那些 → 意图（数组拆成一条一项）→ 同一个解析写入过程；已有值优先，同一参考位先到先得。 */
export function standardizeExplicitRunReferences(parameters: Record<string, unknown>, bodyKeys: readonly string[]): Record<string, unknown> {
  const read = new Set(bodyKeys);
  const intent: IntentReference[] = Object.entries(parameters).flatMap(([key, value]) => {
    const binding = EXPLICIT_BINDING_KEYS.indexOf(key);
    if (binding < 0 || read.has(key) || !present(value)) return [];
    return (Array.isArray(value) ? value : [value]).map((item) => ({ binding, value: item as IntentReference["value"] }));
  });
  const lowered = lowerGenerationIntent(
    { bindings: EXPLICIT_BINDINGS, readKeys: bodyKeys, existingValues: { positions: [], onConflict: "keep" } },
    { references: intent },
    parameters,
  );
  return withLoweredReferences(structuredClone(parameters), lowered);
}
