import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { localAssetUrl, stableAssetId } from "../assets/assetPaths";
import { isStoredAssetPreviewPath } from "../assets/assetPreview";
import { readAssetSidecarMeta } from "../assets/assetSidecar";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { productionRunsRoot } from "../productionRun/productionRunPaths";
import type { ProductionArtifact } from "../productionRun/productionRunTypes";
import { hasLostText, hasMaskedAddress, hasUnknownAddress, isLostAddress, isMaskedAddress, lostFilePath, someString } from "../shared/canvas/canvasLogDamage";
import { readParameterReferenceSlotsContract } from "../shared/contracts/parameterReferenceContract";
import { GENERIC_REFERENCE_KEYS } from "../shared/modelArchetypes/referenceKeys";
import { isProductionRunRecord, productionJobResults } from "../shared/productionShotPhase";
import { redactDeep } from "../shared/redaction/redactKernel";
import { workspaceProjectBackupFile } from "./workspacePaths";

// 修补被 0.25.0 / 0.25.1 弄坏的画布：那两版把图片地址和提示词里的字换成了占位字，重开后存回了项目文件。
// 只改读出来的内容，不写盘；对得上才补，不猜；补不回来的地址改成一个「本地文件没了」的地址，
// 照实显示「加载失败」，点生成时在花钱之前停住。
// 0.30.0 起整个文件删掉（隔四个版本，常开的项目早就补过、存过了）。规格：docs/plan/2026-12-24-canvas-log-as-is.md §3.4

const damaged = (value: unknown): boolean => hasMaskedAddress(value) || hasLostText(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const record = (value: unknown): JsonRecord => (isJsonRecord(value) ? value : {});
const once = <T>(make: () => T): (() => T) => { let made: { value: T } | undefined; return () => (made ??= { value: make() }).value; };
const readJson = (file: () => string): JsonRecord => { try { return record(JSON.parse(fs.readFileSync(file(), "utf8"))); } catch { return {}; } };
const list = (dir: string, recursive = false): fs.Dirent[] => { try { return fs.readdirSync(dir, { withFileTypes: true, recursive }); } catch { return []; } };
const canvasOf = (manifest: JsonRecord): JsonRecord => record(record(manifest.payload).generationCanvas);

type Sources = { projectId: string; rootPath: string; assets: () => Assets; produced: () => Map<string, string>; backup: () => Map<string, JsonRecord> };
type Assets = { paths: Set<string>; byId: Map<string, string>; byName: Map<string, string> };

function readAssets(rootPath: string, projectId: string): Assets {
  const assets: Assets = { paths: new Set(), byId: new Map(), byName: new Map() };
  for (const entry of list(path.join(rootPath, "assets"), true)) {
    if (!entry.isFile() || entry.name.endsWith(".meta") || isStoredAssetPreviewPath(entry.name)) continue;
    const relativePath = path.relative(rootPath, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    assets.paths.add(relativePath);
    assets.byId.set(stableAssetId(projectId, relativePath), relativePath);
    assets.byName.set(entry.name, assets.byName.has(entry.name) ? "" : relativePath); // 同名不止一个 = 认不准，不用
  }
  return assets;
}

/** 制作流程落上来的结果没有素材编号，靠结果编号找回运行记录里那份产物。 */
function readProduced(rootPath: string): Map<string, string> {
  const produced = new Map<string, string>();
  const runs = productionRunsRoot(rootPath);
  for (const { name } of list(runs)) {
    const artifacts = record(readJson(() => path.join(runs, name, "run.json")).run).artifacts;
    if (!Array.isArray(artifacts)) continue;
    const valid = artifacts.filter(isJsonRecord) as unknown as ProductionArtifact[];
    for (const jobId of new Set(valid.flatMap((artifact) => artifact.jobId || []))) {
      for (const { id, artifact } of productionJobResults(valid, jobId)) produced.set(id, text(artifact.projectRelativePath));
    }
  }
  return produced;
}

function readBackup(rootPath: string, projectId: string): Map<string, JsonRecord> {
  const backup = readJson(() => workspaceProjectBackupFile(rootPath));
  const nodes = backup.id === projectId ? canvasOf(backup).nodes : [];
  return new Map((Array.isArray(nodes) ? nodes : []).filter(isJsonRecord).map((node) => [text(node.id), node]));
}

/** 在 Nomi 里改出来的图也没有素材编号，但文件名和结果编号是同一个时刻、同一张卡写下的（useNodeImageEditing 等）。 */
function editedFileName(resultId: string, meta: JsonRecord): string {
  const split = /^image-split-.+-(\d+)$/.exec(resultId);
  if (split) return `split-${meta.sourceNodeId}-${split[1]}-${Number(meta.gridRow) * Number(meta.gridColumns) + Number(meta.gridColumn)}.png`;
  const name = resultId
    .replace(/^image-(rotate-left|rotate-right|flip-h|flip-v)-(.+)$/, "edit-$2-$1")
    .replace(/^image-(crop|remove-bg)-/, "$1-")
    .replace(/^panorama-shot-.+-(\d+)$/, "panorama-shot-$1");
  return `${name}.png`;
}

function locate(result: JsonRecord, meta: JsonRecord, sources: Sources): string {
  const assets = sources.assets();
  const id = text(result.id);
  const candidates = [
    () => assets.byId.get(text(result.assetId)),
    () => text(record(record(record(result.raw).asset).data).relativePath),
    () => (isProductionRunRecord(result) ? sources.produced().get(id) : ""),
    () => assets.byName.get(editedFileName(id, meta)),
  ];
  for (const candidate of candidates) {
    const relativePath = candidate();
    if (relativePath && assets.paths.has(relativePath)) return relativePath;
  }
  return "";
}

/** 备份里的值遮一遍正好等于现在的值，才说明它就是原来那个。 */
function restoreFrom(backup: JsonRecord | undefined, current: JsonRecord, trusted: (value: unknown, key: string) => boolean): JsonRecord {
  if (!backup) return current;
  const masked = redactDeep(backup);
  return Object.fromEntries(Object.entries(current).map(([key, value]) => [
    key, damaged(value) && trusted(value, key) && isDeepStrictEqual(masked[key], value) ? backup[key] : value,
  ]));
}

/** 看结果自己那一层的字和白板的图层：`raw` 里供应商回的签名网址被遮过也没人读，不值得每次打开都去翻备份。 */
const resultDamaged = (result: JsonRecord): boolean =>
  damaged(record(result.raw).whiteboardState) || Object.values(result).some((value) => typeof value === "string" && damaged(value));

function repairResult(input: unknown, node: JsonRecord, sources: Sources): unknown {
  if (!isJsonRecord(input) || !resultDamaged(input)) return input;
  let result: JsonRecord = { ...input };
  const relativePath = isMaskedAddress(result.url) ? locate(result, record(node.meta), sources) : "";
  if (relativePath) {
    result.url = localAssetUrl(sources.projectId, relativePath);
    const raw = record(result.raw);
    const asset = record(raw.asset);
    const data = record(asset.data);
    if (isMaskedAddress(data.url)) result.raw = { ...raw, asset: { ...asset, data: { ...data, url: result.url, absolutePath: path.join(sources.rootPath, relativePath) } } };
    const preview = isMaskedAddress(result.thumbnailUrl) && text(readAssetSidecarMeta(path.join(sources.rootPath, relativePath)).thumbnailRelativePath);
    const beside = preview && path.posix.join(path.posix.dirname(relativePath), path.posix.basename(preview));
    if (beside && fs.existsSync(path.join(sources.rootPath, beside))) result.thumbnailUrl = localAssetUrl(sources.projectId, beside);
  }
  if (damaged(result.providerUrl)) delete result.providerUrl; // 供应商的临时地址，本来就会过期
  if (resultDamaged(result)) {
    const before = sources.backup().get(text(node.id));
    const same = [before?.result, ...(Array.isArray(before?.history) ? before.history : [])].filter(isJsonRecord).find((item) => item.id === result.id);
    result = restoreFrom(same, result, () => true);
  }
  if (isMaskedAddress(result.url)) result.url = localAssetUrl(sources.projectId, lostFilePath(`${text(node.id)}/${text(result.id)}`));
  // 小图没找回来：两栏一起拿掉，图还在的话现成的补预览会重做一张。
  if (isMaskedAddress(result.thumbnailUrl)) {
    delete result.thumbnailUrl;
    delete result.previewState;
  }
  return result;
}

/** 同一样参考存在好几个键上的，用同一个名字；别的键就叫自己。 */
const SAME_REFERENCE: Record<string, string> = {
  referenceImageUrls: "image", referenceImages: "image", referenceImageUrl: "image", referenceParkedUrls: "image",
  firstFrameUrl: "first-frame", first_frame_url: "first-frame", lastFrameUrl: "last-frame", last_frame_url: "last-frame",
};

/** 丢了的参考一张一个名字：参考区会按地址去重，都叫 `<path>` 的话丢两张只看得见一张，补了一张就少一张参考去生成。 */
function nameLostReferences(meta: JsonRecord, nodeId: string, projectId: string): JsonRecord {
  const declared = new Set(readParameterReferenceSlotsContract(meta).map(({ key }) => key));
  return Object.fromEntries(Object.entries(meta).map(([key, value]) => {
    if (!GENERIC_REFERENCE_KEYS.has(key) && !declared.has(key)) return [key, value];
    const name = SAME_REFERENCE[key] ?? key;
    let nth = 0;
    const rename = (item: unknown): unknown => (isMaskedAddress(item) ? localAssetUrl(projectId, lostFilePath(`${nodeId}/${name}-${++nth}`)) : item);
    return [key, Array.isArray(value) ? value.map(rename) : rename(value)];
  }));
}

function repairNode(node: unknown, sources: Sources): unknown {
  if (!isJsonRecord(node) || !damaged(node)) return node;
  const { result, history, ...fields } = node;
  let repaired = fields;
  if (hasLostText(fields) || damaged(record(fields.meta).whiteboardState)) {
    // 卡上的字没有编号可对。带地址的栏不拿备份补：手放的参考图可能是后来换掉的旧图，拿来用就是换错图。白板例外：里面每张图各有编号。
    const withoutAddress = (value: unknown, key: string): boolean => key === "whiteboardState" || !someString(value, isMaskedAddress);
    const before = sources.backup().get(text(node.id));
    repaired = restoreFrom(before, fields, withoutAddress);
    if (isJsonRecord(repaired.meta)) repaired.meta = restoreFrom(before && record(before.meta), repaired.meta, withoutAddress);
  }
  if (isJsonRecord(repaired.meta)) repaired = { ...repaired, meta: nameLostReferences(repaired.meta, text(node.id), sources.projectId) };
  return {
    ...node,
    ...repaired,
    ...("result" in node ? { result: repairResult(result, node, sources) } : {}),
    ...("history" in node ? { history: Array.isArray(history) ? history.map((item) => repairResult(item, node, sources)) : history } : {}),
  };
}

/** 没坏的项目原样返回同一个对象，只多走一遍内容。 */
export function repairCanvasLogDamage<T extends { id: string }>(manifest: T, rootPath: string): T {
  const payload = record((manifest as JsonRecord).payload);
  const canvas = record(payload.generationCanvas);
  if (!Array.isArray(canvas.nodes) || !damaged(canvas.nodes)) return manifest;
  const sources: Sources = {
    projectId: manifest.id,
    rootPath,
    assets: once(() => readAssets(rootPath, manifest.id)),
    produced: once(() => readProduced(rootPath)),
    backup: once(() => readBackup(rootPath, manifest.id)),
  };
  return { ...manifest, payload: { ...payload, generationCanvas: { ...canvas, nodes: canvas.nodes.map((node) => repairNode(node, sources)) } } };
}

/** 项目库封面：推出来的地址坏了，才按补过的画布再推一次；还是坏的不拿去当封面。 */
export function coverWithoutDamage<C extends { imageUrls: string[]; videoUrl?: string }>(
  manifest: { id: string }, rootPath: string, derive: (manifest: unknown) => C,
): { imageUrls: string[]; videoUrl?: string } {
  const cover = derive(manifest);
  if (!hasUnknownAddress(cover)) return cover;
  const { imageUrls, videoUrl } = derive(repairCanvasLogDamage(manifest, rootPath));
  return { imageUrls: imageUrls.filter((url) => !isLostAddress(url)), ...(videoUrl && !isLostAddress(videoUrl) ? { videoUrl } : {}) };
}
