// 项目内部**缓存**文件（可重建、非用户创作物）：住 `.nomi/cache/<bucket>/`，与 `assets/` 严格分开。
//
// 为什么必须分开：`listProjectAssets` 递归扫的是 `assets/` 整棵树，凡落在那里的文件都会
// 出现在素材库。把中间产物（如时间轴胶片条）写成素材，用户素材库里就会混进一堆
// 26:1 的长条图，真素材被挤成细线——素材库看着像坏的/空的（2026-08-01 真机实测）。
// 惯例对齐 `.nomi/` 下既有的 memory.json / jobs / conversations.json（项目内部数据）。
//
// 文件名 = <素材地址>-<素材版本 + 做法>：调用方给不了名字，只给「哪份素材、怎么做」。
// 文件在就直接用（重开项目不重抽）；素材或做法变了名字就变，同一素材的旧份在新份写成后清掉。
// 一条素材在桶里留几份由桶说了算：胶片条、联系表、音轨只有一份，写新的就清旧的；`film-frames` 一条片子切出很多张
// （第几秒是哪一张写在做法里），而且拆解表存着它们的地址，所以各留各的、谁也不清谁。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeJsonBytesAtomicAsync } from "../jsonFile";
import { logInfo } from "../logging/logger";
import { projectDirById } from "../projects/repository";
import { localAssetUrl, readLocalAssetAddress } from "./assetPaths";
import { savedLinkUrl } from "./projectAssetSavedLinks";
import { absolutePathFromLocalAssetUrl } from "./localAssetFile";

const EXTENSIONS = { filmstrip: "jpg", "shot-cuts": "jpg", "audio-track": "mp3", "film-frames": "jpg" } as const;

export type ProjectCacheBucket = keyof typeof EXTENSIONS;
export type ProjectCacheFile = { url: string; absolutePath: string };

/** 「盘上这份文件是哪一版」的唯一写法：大小 + 修改时间，不读内容。转写缓存与这里共用。 */
export function fileVersionFingerprint(stat: { size: bigint; mtimeNs: bigint; ctimeNs: bigint }, locator: string): string {
  return `file:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${locator}`;
}

/** 这个地址指的是不是项目里的缓存文件。 */
export function isProjectCacheUrl(url: string): boolean {
  const address = readLocalAssetAddress(url);
  return Boolean(address) && path.posix.normalize(address!.relativePath.replace(/\\/g, "/")).startsWith(".nomi/cache/");
}

const digest = (text: string) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
const pending = new Map<string, Promise<unknown>>();

export async function projectCacheFile(request: {
  projectId: string;
  bucket: ProjectCacheBucket;
  sourceUrl: string;
  /** 做法（FFmpeg 参数等）：任何一处改了都是另一份文件。 */
  recipe: readonly string[];
  force?: boolean;
  /** 只在盘上没有时调用；返回 null = 这次做不出来，什么都不写。 */
  produce: () => Promise<Buffer | null>;
}): Promise<ProjectCacheFile | null> {
  const { projectId, bucket } = request;
  const sourceUrl = await savedLinkUrl(projectId, request.sourceUrl, "video");
  const projectDir = projectDirById(String(projectId || "").trim());
  if (!projectDir) throw new Error("Project not found");
  const directory = path.join(projectDir, ".nomi", "cache", bucket);
  const manyPerSource = bucket === "film-frames";
  const source = digest(manyPerSource ? JSON.stringify([sourceUrl, ...request.recipe]) : sourceUrl);
  const lock = path.join(directory, source);
  while (pending.has(lock)) await pending.get(lock)?.catch(() => undefined);

  const job = (async (): Promise<ProjectCacheFile | null> => {
    // 网络地址只能拿地址当身份（要判断内容得先整个下载）。
    const local = sourceUrl.startsWith("nomi-local://") ? absolutePathFromLocalAssetUrl(sourceUrl, projectId) : sourceUrl;
    const stat = local ? await fs.promises.stat(local, { bigint: true }).catch(() => null) : null;
    const version = stat ? fileVersionFingerprint(stat, sourceUrl) : sourceUrl;
    const fileName = `${source}-${digest(JSON.stringify([version, ...request.recipe]))}.${EXTENSIONS[bucket]}`;
    const absolutePath = path.join(directory, fileName);
    const file = { url: localAssetUrl(projectId, `.nomi/cache/${bucket}/${fileName}`), absolutePath };
    if (!request.force && (await fs.promises.access(absolutePath).then(() => true, () => false))) return file;
    const bytes = await request.produce();
    if (!bytes) return null;
    await writeJsonBytesAtomicAsync(absolutePath, bytes);
    for (const name of manyPerSource ? [] : await fs.promises.readdir(directory)) {
      if (name === fileName || !name.startsWith(`${source}-`)) continue;
      await fs.promises.rm(path.join(directory, name), { force: true }).catch(() => undefined);
    }
    return file;
  })();
  pending.set(lock, job);
  try {
    return await job;
  } finally {
    pending.delete(lock);
  }
}

/** 旧版随机名（`<bucket>-<8 位>`）：地址只活在旧进程内存里，没有任何项目文件存它，整批可清。 */
export async function sweepLegacyProjectCacheFiles(projectDir: string): Promise<void> {
  const startedAt = Date.now();
  let removed = 0;
  for (const [bucket, extension] of Object.entries(EXTENSIONS)) {
    const directory = path.join(projectDir, ".nomi", "cache", bucket);
    const legacy = new RegExp(`^${bucket}-[0-9a-f]{8}\\.${extension}$`);
    for (const name of await fs.promises.readdir(directory).catch(() => [])) {
      if (!legacy.test(name)) continue;
      await fs.promises.rm(path.join(directory, name)).then(() => { removed += 1; }, () => undefined);
    }
  }
  if (removed) logInfo("assets", "legacy-cache-swept", { removed: String(removed), ms: String(Date.now() - startedAt) });
}
