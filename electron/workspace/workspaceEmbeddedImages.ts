import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { LRUCache } from "lru-cache";

import { contentHashForFile, parseDataUrl } from "../assets/assetBytes";
import { contentTypeFromPath, extensionFromMime, localAssetUrl, readLocalAssetAddress, stableAssetId } from "../assets/assetPaths";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { createAssetProbe, workspaceFileStamp } from "./workspacePaths";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
type ImageTarget = { relativePath: string; bytes?: Buffer };
export type PreparedImages = Map<string, Map<string, ImageTarget>>;

// 只缓存核过的两个摘要，不留下文件内容、回包或项目路径。同名换图后文件印记会改变。
const verified = new LRUCache<string, string>({ max: 128 });

/** 只允许由清单事务完成这一种异步准备。修改与发布回调仍同步、各执行一次。 */
export class WorkspaceImageWrite<T> {
  constructor(
    readonly projectId: string,
    readonly payload: unknown,
    readonly publish: (images: PreparedImages | undefined) => T,
  ) {}
}

export function imageOwner(record: JsonRecord, projectId: string) {
  const task = record.taskId;
  if (typeof task !== "string" || !task || (record.projectId && record.projectId !== projectId)) return undefined;
  const asset = typeof record.assetId === "string" ? record.assetId : "";
  return { key: JSON.stringify([task, asset]), task, asset };
}

/** 同任务也可有多个原件。先找本条回执确切的素材，再按同批候选逐张验，不依赖卡片顺序。 */
function collect(input: unknown, projectId: string) {
  const groups = new Map<string, { task: string; asset: string; urls: Set<string> }>();
  const images: JsonRecord[] = [];
  const visit = (value: unknown, owner?: ReturnType<typeof imageOwner>): void => {
    if (typeof value === "string" && /^data:image\//i.test(value)) {
      const key = owner?.key ?? "";
      const group = groups.get(key) ?? { task: owner?.task ?? "", asset: owner?.asset ?? "", urls: new Set<string>() };
      group.urls.add(value);
      groups.set(key, group);
    } else if (Array.isArray(value)) for (const child of value) visit(child, owner);
    else if (isJsonRecord(value)) {
      if (!owner && value.type === "image" && value.assetId && value.url) images.push(value);
      for (const [key, child] of Object.entries(value)) visit(child, key === "raw" ? imageOwner(value, projectId) : owner);
    }
  };
  visit(input);
  // 普通保存不解地址、不做文件 I/O；确实带内嵌图的任务才查对应素材。
  const tasks = new Set(Array.from(groups.values(), group => group.task));
  const candidates = new Map<string, Map<string, string>>();
  if (tasks.size) for (const image of images) {
    const owner = imageOwner(image, projectId);
    if (!owner || !tasks.has(owner.task)) continue;
    const address = readLocalAssetAddress(image.url);
    if (address?.projectId !== projectId || !address.relativePath.startsWith("assets/")) continue;
    const relative = address.relativePath;
    if (localAssetUrl(projectId, relative) !== image.url || stableAssetId(projectId, relative) !== owner.asset ||
        !contentTypeFromPath(relative).startsWith("image/")) continue;
    const paths = candidates.get(owner.task) ?? new Map<string, string>();
    paths.set(owner.asset, relative);
    candidates.set(owner.task, paths);
  }
  return { groups, candidates };
}

/** 只读核实。承诺新建的字节仍由清单事务发布。 */
export async function prepareEmbeddedImages(root: string, projectId: string, input: unknown): Promise<PreparedImages | undefined> {
  const { groups, candidates } = collect(input, projectId);
  if (!groups.size) return undefined;
  const probe = await createAssetProbe(root);
  const result: PreparedImages = new Map();
  const reserved = new Map<string, string>();
  for (const [key, { task, asset, urls }] of groups) {
    const targets = new Map<string, ImageTarget>();
    result.set(key, targets);
    const paths = candidates.get(task);
    const own = paths?.get(asset);
    const ordered = new Set(own ? [own] : []);
    for (const other of paths?.values() ?? []) ordered.add(other);
    for (const source of urls) {
      const fingerprint = digest(source);
      let decoded: ReturnType<typeof parseDataUrl> | undefined;
      let hash: string | undefined;
      const matches = async (relative: string, file: string) => {
        const stat = await fs.lstat(file, { bigint: true });
        if (!stat.isFile()) return false;
        const stamp = workspaceFileStamp(stat);
        const key = `${stableAssetId(projectId, relative)}:${stamp}`;
        if (verified.get(key) === fingerprint) return true;
        decoded ??= parseDataUrl(source);
        if (stat.size !== BigInt(decoded.bytes.length)) return false;
        hash ??= digest(decoded.bytes);
        if (await contentHashForFile(file) !== hash) return false;
        if (workspaceFileStamp(await fs.lstat(file, { bigint: true })) !== stamp) return false;
        verified.set(key, fingerprint);
        return true;
      };
      // 素材号只证明路径。逐张验内容，不按回包顺序猜，不把一组都指向首图。
      for (const relativePath of ordered) {
        const found = await probe(relativePath);
        if (found.state === "present" && await matches(relativePath, found.absolutePath).catch(() => false)) {
          targets.set(source, { relativePath });
          break;
        }
      }
      if (targets.has(source)) continue;

      // 没有关联原件：按字节落在本项目内，跨日也可找回。同名被换过内容，留下旧文件再另取名字。
      decoded ??= parseDataUrl(source);
      hash ??= digest(decoded.bytes);
      const ext = extensionFromMime(decoded.contentType, "bin");
      for (let index = 1; ; index += 1) {
        const relativePath = `assets/generated/embedded/embedded-${hash.slice(0, 16)}${index === 1 ? "" : `-${index}`}.${ext}`;
        if (reserved.has(relativePath) && reserved.get(relativePath) !== hash) continue;
        const found = await probe(relativePath);
        if (found.state !== "present") {
          reserved.set(relativePath, hash);
          targets.set(source, { relativePath, bytes: decoded.bytes });
        } else if (await matches(relativePath, found.absolutePath)) {
          targets.set(source, { relativePath });
        } else continue;
        break;
      }
    }
  }
  return result;
}
