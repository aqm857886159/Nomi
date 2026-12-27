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

export function imageTaskId(record: JsonRecord, projectId: string) {
  return typeof record.taskId === "string" && (!record.projectId || record.projectId === projectId) ? record.taskId : "";
}

/** run 往往只有素材号，地址在同一次生成的结果上。只看提交的快照，不列项目文件。 */
function collect(input: unknown, projectId: string) {
  const urls = new Map<string, Set<string>>();
  const images: JsonRecord[] = [];
  const candidates = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, task: string, value: string) => {
    const values = map.get(task) ?? new Set<string>();
    values.add(value);
    map.set(task, values);
  };
  const visit = (value: unknown, task: string): void => {
    if (typeof value === "string" && /^data:image\//i.test(value)) add(urls, task, value);
    else if (Array.isArray(value)) for (const child of value) visit(child, task);
    else if (isJsonRecord(value)) {
      if (!task && value.type === "image" && value.assetId && value.url) images.push(value);
      for (const [key, child] of Object.entries(value)) visit(child, key === "raw" ? imageTaskId(value, projectId) : task);
    }
  };
  visit(input, "");
  // 普通保存不解地址、不做文件 I/O；确实带内嵌图的任务才查对应素材。
  if (urls.size) for (const image of images) {
    const task = imageTaskId(image, projectId);
    if (!task || !urls.has(task)) continue;
    const address = readLocalAssetAddress(image.url);
    if (address?.projectId !== projectId || !address.relativePath.startsWith("assets/")) continue;
    const relative = address.relativePath;
    if (localAssetUrl(projectId, relative) === image.url && stableAssetId(projectId, relative) === image.assetId &&
        contentTypeFromPath(relative).startsWith("image/")) add(candidates, task, relative);
  }
  return { urls, candidates };
}

/** 内容保存队列内、清单同步回调前异步核实。这里不写文件，承诺新建的字节仍由清单事务发布。 */
export async function prepareEmbeddedImages(root: string, projectId: string, input: unknown): Promise<PreparedImages | undefined> {
  const { urls, candidates } = collect(input, projectId);
  if (!urls.size) return undefined;
  const probe = await createAssetProbe(root);
  const result: PreparedImages = new Map();
  const reserved = new Map<string, string>();
  for (const [task, sources] of urls) {
    const targets = new Map<string, ImageTarget>();
    result.set(task, targets);
    for (const source of sources) {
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
      for (const relativePath of candidates.get(task) ?? []) {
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
