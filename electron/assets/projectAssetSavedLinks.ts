// 一条网页链接以前存成了哪个文件。只读磁盘：落盘时每个文件旁边都记着它原来的链接，这里不另记一本账。
import fs from "node:fs";
import path from "node:path";
import pLimit from "p-limit";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { projectDirById } from "../projects/repository";
import { assetBucketFromMeta, localAssetUrl } from "./assetPaths";
import { captureAssetWriteContext, type AssetWriteContext } from "./assetWriteContext";
import { isGeneratedAssetMeta } from "./generatedAssetStaging";
import { localizedAssetTypeOf, type LocalizedAssetType } from "./localizedAsset";
import { mediaKindFromContentType } from "./mediaTypes";
import { contentTypeFromStoredFile } from "./storedAssetFile";
import { contentHashForFile, storedAssetRecord } from "./uploadContentStore";

type SavedLinks = Map<string, { file: string; meta: JsonRecord }[]>;
/** 同根目录只合并还未开始的扫描，保证看得到提问前刚存下的文件。 */
const nextScans = new Map<string, Promise<SavedLinks>>();
const scanProject = pLimit(4);
const rootQueues = new Map<string, ReturnType<typeof pLimit>>();
function savedLinks(root: string): Promise<SavedLinks> {
  const pending = nextScans.get(root);
  if (pending) return pending;
  const queue = rootQueues.get(root) ?? pLimit(1);
  rootQueues.set(root, queue);
  const scan = queue(() => scanProject(async () => {
    nextScans.delete(root);
    const bucket = path.join(root, "assets", assetBucketFromMeta({ kind: "generated" }));
    const links: SavedLinks = new Map();
    for (const name of await fs.promises.readdir(bucket, { recursive: true }).catch(() => [] as string[])) {
      if (!name.endsWith(".meta")) continue;
      const meta: unknown = await fs.promises.readFile(path.join(bucket, name), "utf8").then(JSON.parse).catch(() => null);
      if (!isJsonRecord(meta) || typeof meta.originalUrl !== "string" || !isGeneratedAssetMeta(meta)) continue;
      links.set(meta.originalUrl, [...links.get(meta.originalUrl) ?? [], { file: path.join(bucket, name.slice(0, -".meta".length)), meta }]);
    }
    return links;
  })).finally(() => {
    if (!queue.activeCount && !queue.pendingCount) rootQueues.delete(root);
  });
  nextScans.set(root, scan);
  return scan;
}

/**
 * 这条链接以前存成了哪个文件：认落盘时记下的 originalUrl，类型对得上、文件还在才算；存过几次取最新的。
 * 关掉重开、来源节点删了、链接过期了，都从这里认回来。
 */
async function newestSavedFile(url: string, expectedKind: LocalizedAssetType | null, context: AssetWriteContext) {
  let newest: { file: string; meta: JsonRecord; at: number } | null = null;
  for (const { file, meta } of (await savedLinks(context.root)).get(url) ?? []) {
    const stat = await fs.promises.lstat(file).catch(() => null);
    if (!stat?.isFile() || (newest && stat.mtimeMs <= newest.at)) continue;
    if (localizedAssetTypeOf(mediaKindFromContentType(contentTypeFromStoredFile(file))) === expectedKind) newest = { file, meta, at: stat.mtimeMs };
  }
  return newest;
}

export async function findSavedLink(projectId: string, url: string, expectedKind: LocalizedAssetType | null, context: AssetWriteContext) {
  const newest = await newestSavedFile(url, expectedKind, context);
  if (!newest) return null;
  const contentHash = await contentHashForFile(newest.file);
  context.assertCurrent();
  return storedAssetRecord(projectId, newest.file, path.basename(newest.file), contentTypeFromStoredFile(newest.file), newest.meta, contentHash, context);
}

/** 主进程自己要读一条链接（抽帧、转写）：存过就换成本机那份的地址，没存过、不是网页链接原样给回。 */
export async function savedLinkUrl(projectId: string, url: string, expectedKind: LocalizedAssetType): Promise<string> {
  if (!/^https?:\/\//i.test(url) || !projectDirById(projectId)) return url;
  const context = await captureAssetWriteContext(projectId);
  const saved = await newestSavedFile(url, expectedKind, context);
  context.assertCurrent();
  return saved ? localAssetUrl(projectId, path.relative(context.root, saved.file).split(path.sep).join("/")) : url;
}
