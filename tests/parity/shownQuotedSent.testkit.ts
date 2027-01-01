/**
 * 逐项对：界面上看见的、报的价、供应商收到的，加上文字里说的第几张。一样对不上就是多收钱，或者发错东西。
 *
 * - 看见的：参数底栏上亮着的那一档，和参考格里写着会发的那几张（分镜行、画布卡各读自己的）；
 * - 报的价：价目主人按那一份请求算价时用的张数、秒数、清晰度、带几张图（`priceQueryFromFinalRequest`）；
 * - 收到的：真发送链跑到出网那一步，假供应商接住的那串字节。
 * - 第几张：他在字里点了哪几张图、先说哪张，收到的那段字里的「第几张」数过去就得是那几张（图对了、字里没说或者说错，出来的人会串）。
 *
 * 每一格只动一样，别的停在默认：参考图几张、首尾帧、每一种秒数、清晰度、张数、有没有声音。
 * 图片认「哪一份素材」，不认地址：同一份素材的压小图算「（小图）」，混进来一张就对不上。
 */
import { renderFinalPriceRequest, priceQueryFromFinalRequest } from "../../electron/ai/onboarding/vendorPriceRequest";
import { encodeMention } from "../../electron/shared/storyboard/promptMentions";
import { SEEDREAM_55_4K_SIZES } from "../../electron/shared/imageCapabilities/seedream55WireFacts";
import type { CatalogState } from "../../electron/catalog/types";
import type { ArchetypeMode } from "../../electron/shared/modelArchetypes";
import type { VendorPriceQuery, VendorPriceRequest } from "../../electron/shared/contracts/vendorPricePreview";
import { controlInitialValue, isParameterControl, type DynamicModelControl } from "../../src/workbench/generationCanvas/nodes/controls/parameterControlModel";
import { CANVAS_PREVIEW_QUERY } from "../../electron/assets/assetPreview";
import { localAssetUrl } from "../../electron/assets/assetPaths";
import { driveEngineCanvasRun, type FetchCapture } from "../../electron/parity/generationParityTestUtils";

const HOST = "https://assets.example.com/p/";
/** 一张图能存在哪儿：原图、画布给它留的压小图（只给界面看）、压小图后来重做过换成的那个地址。 */
export type PictureStore = { original(name: string): string; small(name: string): string; remade(name: string): string };
/** 图在网上，卡上记的是网址。 */
export const ONLINE: PictureStore = { original: (name) => `${HOST}${name}.png`, small: (name) => `${HOST}${name}.preview.jpg`, remade: (name) => `${HOST}${name}.remade.preview.jpg` };
/** 图在本机的项目文件夹里：压小图是原图旁边那个文件；重新读过的卡改记「原图地址带一个小图的问号」。 */
export const onThisMachine = (projectId: string): PictureStore => {
  const at = (file: string) => localAssetUrl(projectId, `assets/generated/${file}`);
  return { original: (name) => at(`${name}.png`), small: (name) => at(`${name}.preview.jpg`), remade: (name) => at(`${name}.png`) + CANVAS_PREVIEW_QUERY };
};
export const { original, small } = ONLINE;
/** 地址是哪一份素材；不是这里造的图就不认。 */
function nameOf(url: string): string | undefined {
  const [, name, preview, query] = /\/([\w-]+)((?:\.remade)?\.preview)?\.(?:png|jpg)(\?canvas-preview)?$/.exec(url) ?? [];
  return name && (preview || query ? `${name}（小图）` : name);
}

export type Role = "首帧" | "尾帧" | "参考";
export type Picture = { name: string; role: Role };
export const pictureAt = (url: string, role: Role): Picture => ({ name: nameOf(url) ?? url, role });

const FOUR_K: ReadonlySet<string> = new Set(SEEDREAM_55_4K_SIZES.values());
/** 花钱要看的参数键，和它在界面上叫什么。供应商那边换了叫法的写在 `wire` 里。 */
const WATCHED: Record<string, { item: string; wire: readonly string[] }> = {
  duration: { item: "时长", wire: ["duration", "seconds"] },
  resolution: { item: "清晰度", wire: ["resolution", "size"] },
  quality: { item: "清晰度", wire: ["quality", "resolution"] },
  mode: { item: "清晰度", wire: ["mode"] },
  layer_size: { item: "清晰度", wire: ["layer_size", "size"] },
  n: { item: "张数", wire: ["n"] },
  layer_count: { item: "张数", wire: ["layer_count", "max_images"] },
  audio: { item: "声音", wire: ["audio"] },
  generate_audio: { item: "声音", wire: ["generate_audio", "audio"] },
  audio_setting: { item: "声音", wire: ["audio_setting"] },
};

/** 说的是同一档、写法不同：秒数带不带 s、大小写，和官方只收像素的那张 4K 表。 */
const plain = (value: unknown): string => (FOUR_K.has(String(value)) ? "4K" : String(value)).trim().toLowerCase().replace(/^(\d+(?:\.\d+)?)s$/, "$1");

export type Shown = { pictures: Picture[]; params: Map<string, string>; choices: Map<string, string[]> };
/** 参数底栏上亮着的那一档（面板、摘要、确认卡读的是同一个值），和这会儿点得到的那几档。 */
export function shownParams(controls: readonly DynamicModelControl[], meta: Record<string, unknown>): Pick<Shown, "params" | "choices"> {
  const watched = controls.filter(isParameterControl).filter((control) => control.key in WATCHED);
  return {
    params: new Map(watched.map((control) => [control.key, controlInitialValue(control, meta)])),
    choices: new Map(watched.map((control) => [control.key, control.options.map((option) => String(option.value))])),
  };
}
/** 这一格在界面上点不点得出来：有的档要先放了视频才给选（「保留原声」），没放就没有这一格。 */
export function offers({ choices }: Shown, mode: ArchetypeMode, picked: Record<string, string | number | boolean>): boolean {
  return Object.entries(picked).every(([key, value]) => !mode.params.find((control) => control.key === key)?.optionConstraints || Boolean(choices.get(key)?.includes(String(value))));
}

type Leaf = { path: string; key: string; role: string; value: unknown };
function leavesOf(value: unknown, path = "", key = "", role = ""): Leaf[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => leavesOf(item, `${path}[${index}]`, key, role));
  if (!value || typeof value !== "object") return [{ path, key, role, value }];
  const own = String((value as { role?: unknown }).role ?? "") || role;
  return Object.entries(value).flatMap(([name, item]) => leavesOf(item, path ? `${path}.${name}` : name, name, own));
}
/** 供应商收到的图：按报文里的先后；键名或 role 写明是头尾的才算头尾。 */
function picturesIn(leaves: readonly Leaf[]): Array<{ name: string; role?: Role }> {
  return leaves.flatMap(({ path, role, value }) => {
    // 供应商只够得着网址：本机地址原样发了过去，等于没收到。
    const name = typeof value === "string" && value.startsWith(HOST) ? nameOf(value) : undefined;
    if (!name) return [];
    const said = `${path} ${role}`;
    return [{ name, ...(/last|end_|tail/i.test(said) ? { role: "尾帧" as const } : /first|start_/i.test(said) ? { role: "首帧" as const } : /reference/i.test(role) ? { role: "参考" as const } : {}) }];
  });
}

/** 供应商收到几张图。 */
export const picturesSent = (body: unknown): number => picturesIn(leavesOf(body)).length;

const list = (pictures: readonly { name: string; role?: Role }[]) => `[${pictures.map(({ name, role }) => (role && role !== "参考" ? `${role} ${name}` : name)).join("、")}]`;

/** 报价按什么算的。`null` = 这一份官方价目报不出数（键上写「价未知」），没有数就没有能对的。 */
export function pricedAs(quoted: VendorPriceRequest, catalog: CatalogState): VendorPriceQuery | null {
  const final = renderFinalPriceRequest(quoted, catalog);
  if (!final || "reason" in final) return null;
  const outcome = priceQueryFromFinalRequest(final);
  return "reason" in outcome ? null : outcome.query;
}

/** 本机的图发之前要先传给供应商。假供应商照文件名回一个网址，后面那串字节里还认得出是哪一张；传图不算发请求，不进 `capture`。 */
export function answerUploads(): void {
  const submit = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const file = init?.body instanceof FormData ? init.body.get("file") : null;
    return file instanceof File ? Response.json({ url: HOST + file.name }) : submit(input, init);
  };
}

/** 真发送链跑到出网那一步，假供应商收到的那一份。 */
export async function receivedBy(capture: FetchCapture, { vendorKey, request }: VendorPriceRequest): Promise<unknown> {
  const record = await driveEngineCanvasRun(capture, { vendorKey, kind: request.kind, prompt: request.prompt ?? "", extras: request.extras ?? {} });
  if (!record.request) throw new Error(`没发出去：${record.failure?.message}`);
  return record.request.body;
}

/** 收到的那段字里每一处「第几张」，按收到的图数过去是哪一张；数不到的写「没有这张」。 */
function spokenIn(leaves: readonly Leaf[], sent: ReadonlyArray<{ name: string }>): string[] {
  return leaves.flatMap(({ value }) => typeof value === "string" ? [...value.matchAll(/@image(\d+)/gi)] : [])
    .map(([, index]) => sent[Number(index) - 1]?.name ?? `第 ${index} 张（没有这张）`);
}

/** 一格里对不上的地方；空 = 全对上。`placed` 是他真放上去的那几张（认素材），`said` 是他在字里点了哪几张、先说哪张。 */
export function mismatches(shown: Shown, priced: VendorPriceQuery | null, body: unknown, placed: readonly Picture[], said: readonly string[]): string[] {
  const leaves = leavesOf(body);
  const sent = picturesIn(leaves);
  const problems: string[] = [];
  const names = (pictures: readonly { name: string }[]) => pictures.map(({ name }) => name).join("、");
  const spoken = spokenIn(leaves, sent);
  if (spoken.join("、") !== said.join("、")) problems.push(`第几张：字里说的是 [${said.join("、")}]，供应商收到的字里数过去是 [${spoken.join("、")}]`);
  if (names(shown.pictures) !== names(placed)) problems.push(`参考图：放了 ${list(placed)}，看见 ${list(shown.pictures)}`);
  const ordered = [...shown.pictures].sort((a, b) => Number(a.role === "参考") - Number(b.role === "参考"));
  if (names(ordered) !== names(sent)) problems.push(`参考图：看见 ${list(ordered)}，供应商收到 ${list(sent)}`);
  for (const { name, role } of sent) {
    const seen = shown.pictures.find((picture) => picture.name === name);
    if (role && seen && role !== seen.role) problems.push(`首尾帧：${name} 看见的是${seen.role}，供应商收到的是${role}`);
  }
  if (priced && priced.referenceCount !== shown.pictures.length) problems.push(`参考图：看见 ${shown.pictures.length} 张，价按 ${priced.referenceCount} 张算`);
  for (const [key, value] of shown.params) {
    const { item, wire } = WATCHED[key]!;
    const got = wire.map((name) => leaves.find((leaf) => leaf.key === name)).find(Boolean);
    if (!got && (value === "auto" || !value)) continue; // 「自动」和「跟着源视频」= 不点名，由供应商定：不发就是它。
    if (!got) problems.push(`${item}：看见 ${key}=${value}，供应商没收到`);
    else if (plain(got.value) !== plain(value)) problems.push(`${item}：看见 ${key}=${value}，供应商收到 ${got.path}=${String(got.value)}`);
    if (!priced) continue;
    const counted = key === "duration" ? priced.durationSec : key === "n" ? priced.count : key === "resolution" ? priced.resolution
      : key === "quality" ? priced.quality ?? priced.resolution : key === "audio" || key === "generate_audio" ? priced.hasAudio : key === "layer_count" ? priced.layerSplit?.maxImages : undefined;
    if (counted !== undefined && plain(counted) !== plain(value)) problems.push(`${item}：看见 ${key}=${value}，价按 ${String(counted)} 算`);
  }
  return problems;
}

/** 每次只动一样：这个方式下，每种要花钱看的参数各一格。数字取头尾和中间。 */
export function parameterCells(mode: ArchetypeMode): Array<{ label: string; params: Record<string, string | number | boolean> }> {
  return [{ label: "默认", params: {} }, ...mode.params.filter((control) => control.key in WATCHED).flatMap((control) => {
    const numbers = [control.min, control.min !== undefined && control.max !== undefined ? Math.floor((control.min + control.max) / 2) : undefined, control.max];
    const values = control.type === "boolean" ? [true, false] : control.options.length ? control.options.map((option) => option.value)
      : [...new Set(numbers.filter((value): value is number => value !== undefined))];
    return values.map((value) => ({ label: `${WATCHED[control.key]!.item} ${control.key}=${value}`, params: { [control.key]: value } }));
  })];
}

/** 字里点到的参考图：最后放的先说，先后和放的反着来，数错一位就露。首尾帧不在字里点。 */
export const spokenOrder = (pictures: readonly Picture[]): string[] => pictures.filter(({ role }) => role === "参考").map(({ name }) => name).reverse();
export const wordsNaming = (names: readonly string[]): string => ["雨夜的街口", ...names.map((name) => `看着 ${encodeMention(original(name))}`)].join("，");

const IMAGES: ReadonlySet<string> = new Set(["first_frame", "last_frame", "image_ref"]);
/** 这个方式能怎么放图：只放首帧、首尾都放、参考图一张 / 几张（最少要几张就几张起）。 */
export function pictureCells(mode: ArchetypeMode): Picture[][] {
  const slots = mode.slots.filter((slot) => IMAGES.has(slot.kind));
  const slot = (kind: string) => slots.find((candidate) => candidate.kind === kind);
  const limit = Math.min(mode.attachmentLimits?.maxImages ?? Infinity, mode.maxTotalReferences ?? Infinity);
  const cells: Picture[][] = [];
  const first: Picture = { name: "first", role: "首帧" };
  const last: Picture = { name: "last", role: "尾帧" };
  const refs = (count: number): Picture[] => Array.from({ length: count }, (_, index) => ({ name: `ref-${index + 1}`, role: "参考" as const }));
  if (slot("first_frame") && !slot("last_frame")?.min) cells.push([first]);
  if (slot("first_frame") && slot("last_frame")) cells.push([first, last]);
  const many = slot("image_ref");
  if (many && !slot("first_frame")?.min) for (const count of new Set([Math.max(1, many.min), Math.min(3, many.max ?? 3, limit)])) if (count <= limit) cells.push(refs(count));
  return slots.every((candidate) => candidate.min === 0) ? [[], ...cells] : cells;
}
