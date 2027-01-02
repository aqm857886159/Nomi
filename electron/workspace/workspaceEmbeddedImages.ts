import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { LRUCache } from "lru-cache";

import { contentHashForFile, parseDataUrl } from "../assets/assetBytes";
import { assetIdentityOf } from "../assets/assetReferenceIdentity";
import { contentTypeFromPath, extensionFromMime, localAssetUrl, readLocalAssetAddress, stableAssetId } from "../assets/assetPaths";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { createBuildArtifactRewriter, keepBuildArtifactUrl } from "./buildArtifactMigration";
import type { WorkspaceManifestTransaction } from "./workspaceManifestTransaction";
import { createAssetProbe, resolveWorkspaceRelativePath, workspaceAssetsGeneratedDir, workspaceFileStamp } from "./workspacePaths";

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
type ImageTarget = { relativePath: string; bytes?: Buffer };
export type PreparedImages = Map<string, Map<string, ImageTarget>>;

type ImageDigest = { hash: string; size: bigint; ext: string };
type Candidate = { file: string; size: bigint; stamp: string; key: string; hash?: string };

// 跨次只留摘要和格式，不留原图、回包或路径。原件按项目素材号和文件身份失效。
const sourceDigests = new LRUCache<string, ImageDigest>({ max: 128 });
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

type ImageIdentity = { stamp: string; key?: string; hash?: string };

/** 清单锁挡不住外部换图。写完其他原件和正本临时文件后，每次替换正本前复核一次。 */
export function createImageChecks(root: string) {
  const expected = new Map<string, ImageIdentity>();
  const syncWrites = new Map<string, string>();
  const changed = () => new Error("Image source changed during project save");
  const confirm = (stat: BigIntStats, image: ImageIdentity) => {
    if (!stat.isFile() || workspaceFileStamp(stat) !== image.stamp) throw changed();
    if (image.key && image.hash) verified.set(image.key, image.hash);
  };
  return {
    get active() { return expected.size > 0 || syncWrites.size > 0; },
    remember(relative: string, image: ImageIdentity) {
      const previous = expected.get(relative);
      if (previous && previous.stamp !== image.stamp) throw changed();
      expected.set(relative, image);
    },
    // 同步入口没有异步候选，只会收到明确给出的独占写入字节。按参照内容核实，不再打开文件句柄。
    rememberSync(relative: string, bytes: Uint8Array) {
      const hash = digest(bytes);
      if (syncWrites.has(relative) && syncWrites.get(relative) !== hash) throw changed();
      syncWrites.set(relative, hash);
    },
    confirmSync() {
      for (const [relative, hash] of syncWrites) {
        const absolutePath = resolveWorkspaceRelativePath(root, relative);
        if (assetIdentityOf({ data: { absolutePath } })?.contentHash !== hash) throw changed();
      }
    },
    async confirmAsync() {
      const probe = await createAssetProbe(root);
      for (const [relative, image] of expected) {
        const found = await probe(relative);
        if (found.state !== "present") throw changed();
        confirm(await fs.lstat(found.absolutePath, { bigint: true }), image);
      }
    },
  };
}

export type ImageChecks = ReturnType<typeof createImageChecks>;

/** 同批所有卡共用探测和摘要。只给实际复用的文件做发布前复核。 */
async function originalsForSave(root: string, projectId: string, checks: ImageChecks) {
  const probe = await createAssetProbe(root);
  const checked = new Map<string, Candidate | undefined>();
  const inspect = async (relative: string): Promise<Candidate | undefined> => {
    const found = await probe(relative);
    if (found.state === "missing") return;
    if (found.state !== "present") throw new Error("Image path cannot be verified");
    const file = found.absolutePath;
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isFile()) throw new Error("Image source must be a file");
    const stamp = workspaceFileStamp(stat);
    const key = `${stableAssetId(projectId, relative)}:${stamp}`;
    return { file, stamp, size: stat.size, key, hash: verified.get(key) };
  };
  return {
    async match(relative: string, image: ImageDigest) {
      try {
        if (!checked.has(relative)) checked.set(relative, await inspect(relative));
        const candidate = checked.get(relative);
        if (!candidate) return "missing";
        if (candidate.size !== image.size) return "different";
        candidate.hash ??= await contentHashForFile(candidate.file);
        if (candidate.hash !== image.hash) return "different";
        checks.remember(relative, candidate);
        return "same";
      } catch {
        return "unreadable";
      }
    },
  };
}

/** 只读核实。承诺新建的字节仍由清单事务发布。 */
export async function prepareEmbeddedImages(
  root: string, projectId: string, input: unknown, checks: ImageChecks,
): Promise<PreparedImages | undefined> {
  const { groups, candidates } = collect(input, projectId);
  if (!groups.size) return undefined;
  const originals = await originalsForSave(root, projectId, checks);
  const result: PreparedImages = new Map();
  const sources = new Map<string, ImageDigest>();
  const reserved = new Map<string, { hash: string; bytes: Buffer }>();
  for (const [key, { task, asset, urls }] of groups) {
    const targets = new Map<string, ImageTarget>();
    result.set(key, targets);
    const paths = candidates.get(task);
    const own = paths?.get(asset);
    const ordered = new Set(own ? [own] : []);
    for (const other of paths?.values() ?? []) ordered.add(other);
    for (const source of urls) {
      let image = sources.get(source);
      let bytes: Buffer | undefined;
      if (!image) {
        const fingerprint = digest(source);
        image = sourceDigests.get(fingerprint);
        if (!image) {
          const decoded = parseDataUrl(source);
          bytes = decoded.bytes;
          image = { hash: digest(bytes), size: BigInt(bytes.length), ext: extensionFromMime(decoded.contentType, "bin") };
          sourceDigests.set(fingerprint, image);
        }
        sources.set(source, image);
      }
      // 素材号只证明路径。逐张验内容，不按回包顺序猜，不把一组都指向首图。
      for (const relativePath of ordered) {
        if (await originals.match(relativePath, image) === "same") {
          targets.set(source, { relativePath });
          break;
        }
      }
      if (targets.has(source)) continue;

      // 没有关联原件：按字节落在本项目内，跨日也可找回。同名被换过内容，留下旧文件再另取名字。
      const { hash, ext } = image;
      for (let index = 1; ; index += 1) {
        const relativePath = `assets/generated/embedded/embedded-${hash.slice(0, 16)}${index === 1 ? "" : `-${index}`}.${ext}`;
        const prior = reserved.get(relativePath);
        if (prior && prior.hash !== hash) continue;
        const state = await originals.match(relativePath, image);
        if (state === "missing") {
          bytes = prior?.bytes ?? bytes ?? parseDataUrl(source).bytes;
          reserved.set(relativePath, { hash, bytes });
          targets.set(source, { relativePath, bytes });
        } else if (state === "same") {
          targets.set(source, { relativePath });
        } else if (state === "unreadable") throw new Error("Image destination cannot be verified");
        else continue;
        break;
      }
    }
  }
  return result;
}

function isDataMediaUrl(value: unknown): value is string {
  return typeof value === "string" && /^data:(image|video|audio)\//i.test(value);
}

function uniqueEmbeddedAssetPath(
  rootPath: string,
  fileName: string,
  transaction: WorkspaceManifestTransaction,
): { absolutePath: string; relativePath: string } {
  const assetDir = workspaceAssetsGeneratedDir(rootPath);
  const parsed = path.parse(fileName);
  const base = parsed.name || "embedded";
  const ext = parsed.ext || ".bin";
  let absolutePath = path.join(assetDir, `${base}${ext}`);
  for (let index = 2; transaction.exists(absolutePath); index += 1) {
    absolutePath = path.join(assetDir, `${base}-${index}${ext}`);
  }
  return {
    absolutePath,
    relativePath: path.relative(rootPath, absolutePath).replace(/\\/g, "/"),
  };
}

function localizeEmbeddedDataUrl(
  rootPath: string,
  projectId: string,
  dataUrl: string,
  index: number,
  transaction: WorkspaceManifestTransaction,
): string {
  const parsed = parseDataUrl(dataUrl);
  const ext = extensionFromMime(parsed.contentType, "bin");
  const { absolutePath, relativePath } = uniqueEmbeddedAssetPath(
    rootPath,
    `embedded-${Date.now()}-${index}.${ext}`,
    transaction,
  );
  transaction.writeFile(absolutePath, parsed.bytes, "wx");
  return localAssetUrl(projectId, relativePath);
}

/**
 * 一遍遍历做两件落盘：内嵌 data: 媒体 → 项目文件；构建产物地址（app.asar / dev server 源码树）→ 项目资产
 * （见 buildArtifactMigration.ts）。找不回字节的构建产物地址默认保留记日志（读路径）；写路径传
 * rejectNewBuildArtifactUrl：新带进来的一律拒绝。
 */
export function localizeEmbeddedMediaUrls<T>(
  rootPath: string,
  input: T,
  transaction: WorkspaceManifestTransaction,
  onUnrecoverableBuildArtifact?: (url: string) => void,
  images?: PreparedImages,
): { value: T; changed: boolean } {
  const rootRecord = isJsonRecord(input) ? input : null;
  const projectId = typeof rootRecord?.id === "string" && rootRecord.id.trim() ? rootRecord.id.trim() : "";
  if (!projectId) return { value: input, changed: false };
  const rewriteBuildArtifacts = createBuildArtifactRewriter({
    rootPath,
    projectId,
    transaction,
    onUnrecoverable: onUnrecoverableBuildArtifact ?? keepBuildArtifactUrl(projectId),
  });

  let changed = false;
  let localizedCount = 0;
  const localizedByDataUrl = new Map<string, string>();

  const staged = new Set<string>();
  const visit = (value: unknown, owner = ""): unknown => {
    if (isDataMediaUrl(value)) {
      const image = images?.get(owner)?.get(value);
      if (image) {
        if (image.bytes && !staged.has(image.relativePath)) {
          transaction.writeFile(path.join(rootPath, image.relativePath), image.bytes, "wx");
          staged.add(image.relativePath);
        }
        changed = true;
        return localAssetUrl(projectId, image.relativePath);
      }
      const cached = localizedByDataUrl.get(value);
      if (cached) {
        changed = true;
        return cached;
      }
      localizedCount += 1;
      const localized = localizeEmbeddedDataUrl(rootPath, projectId, value, localizedCount, transaction);
      localizedByDataUrl.set(value, localized);
      changed = true;
      return localized;
    }
    if (typeof value === "string") {
      const rewritten = rewriteBuildArtifacts(value);
      if (rewritten !== value) changed = true;
      return rewritten;
    }
    if (Array.isArray(value)) {
      let next: unknown[] | null = null;
      for (let index = 0; index < value.length; index += 1) {
        const current = value[index];
        const localized = visit(current, owner);
        if (localized !== current) {
          if (!next) next = [...value];
          next[index] = localized;
        }
      }
      return next ?? value;
    }
    if (!isJsonRecord(value)) return value;

    let next: Record<string, unknown> | null = null;
    for (const [key, current] of Object.entries(value)) {
      const localized = visit(current, key === "raw" && images ? imageOwner(value, projectId)?.key ?? "" : owner);
      if (localized !== current) {
        if (!next) next = { ...value };
        next[key] = localized;
      }
    }
    return next ?? value;
  };

  return { value: visit(input) as T, changed };
}
