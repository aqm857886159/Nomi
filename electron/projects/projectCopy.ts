import fs from "node:fs";
import path from "node:path";
import { localAssetUrl, stableAssetId } from "../assets/assetPaths";
import { readAssetSidecarMeta, writeAssetSidecarMeta } from "../assets/assetSidecar";
import { availableProjectName } from "../shared/projectNaming";
import { isJsonRecord } from "../jsonUtils";
import { initializeWorkspaceAsync } from "../workspace/workspaceManifest";
import { workspaceCreateInitInput } from "../workspace/workspaceManifestInit";
import { createAssetProbe, resolveWorkspaceRelativePath } from "../workspace/workspacePaths";
import { findRecentWorkspace, findRegisteredWorkspaceRootAsync, registeredProjectNames } from "../workspace/workspaceRegistry";
import { createWorkspaceProjectAsync, readWorkspaceProjectAsync, type WorkspaceRepositoryDeps } from "../workspace/workspaceRepository";
import { workspaceAssetReferences } from "../workspace/workspaceSync";

/** 副本写到一半时待的地方：默认项目位置下面再深一层，启动对账只看直接子目录，扫不到半成品。 */
const STAGING_DIR = ".nomi-copying";

export type ProjectCopyResult = { id: string; name: string; /** 放不下而没带上的、项目里没用到的素材个数。 */ omitted: number };
type AssetFile = { relative: string; from: string; bytes: number };

/**
 * 一份内容连同整个素材库，落成默认位置下一个新的普通项目（地址改到新项目号、登记好）。
 * 盘上的冲突原件和没存上的内容共用这一段。先在临时名下写全、核过，再一次改成正式名；任何一步失败都把自己建的收掉，
 * 原项目一个字节不动。整库放不下时只带用到的（并如实回报少了几个）；连用到的都放不下就说差多少，一个文件都不写。
 */
export async function copyAsNewProject(
  copy: { id: string; key: string; sourceRoot: string | null; sourceProjectId: string; name: string; payload: unknown },
  prepareTarget: (name: string) => { root: string; rootPath: string },
  deps: WorkspaceRepositoryDeps,
): Promise<ProjectCopyResult> {
  const { id, key, sourceRoot, sourceProjectId } = copy;
  const existing = await readWorkspaceProjectAsync(id, deps);
  if (existing) {
    if (existing.seedKey !== key) throw new Error("Workspace copy changed");
    return { id, name: existing.name, omitted: 0 };
  }
  const name = availableProjectName(copy.name, registeredProjectNames(deps.settingsRoot));
  const target = prepareTarget(name);
  await fs.promises.mkdir(target.root, { recursive: true });

  const probe = sourceRoot ? await createAssetProbe(sourceRoot) : null;
  const seen = new Set<string>();
  const assetFile = async (relative: string): Promise<AssetFile | null> => {
    if (seen.has(relative)) return null;
    const file = await probe?.(relative);
    if (file?.state !== "present") return null;
    seen.add(relative);
    return { relative, from: file.absolutePath, bytes: (await fs.promises.stat(file.absolutePath)).size };
  };
  // 用到的：清单引用、归原项目所有的素材。缺件、跨项目引用继续指向原来的位置。
  const used: AssetFile[] = [];
  const references = [...workspaceAssetReferences(JSON.stringify(copy.payload) ?? "", sourceProjectId)]
    .filter(([, relative]) => relative.startsWith("assets/") || relative.startsWith("exports/"));
  for (const [, relative] of references) {
    const file = await assetFile(relative);
    if (file) used.push(file);
  }
  // 素材库里其余的：人传了还没用上的也是他的东西。
  const unused: AssetFile[] = [];
  for (const relative of sourceRoot ? await libraryFiles(sourceRoot) : []) {
    const file = await assetFile(relative);
    if (file) unused.push(file);
  }

  const total = (files: AssetFile[]) => files.reduce((sum, file) => sum + file.bytes, 0);
  const disk = await fs.promises.statfs(target.root);
  const free = disk.bavail * disk.bsize;
  const neededBytes = Buffer.byteLength(JSON.stringify(copy.payload) ?? "") * 2 + total(used);
  const noSpace = { code: "ENOSPC", neededBytes, ...(neededBytes > free ? { missingBytes: neededBytes - free } : {}) };
  if (neededBytes > free) throw Object.assign(new Error("Not enough space for the project copy"), noSpace);
  const omitted = neededBytes + total(unused) > free ? unused.length : 0;
  const files = omitted ? used : [...used, ...unused];

  const replacements = new Map<string, string>();
  const copied = new Set(files.map((file) => file.relative));
  for (const [url, relative] of references) {
    if (!copied.has(relative)) continue;
    replacements.set(stableAssetId(sourceProjectId, relative), stableAssetId(id, relative));
    replacements.set(url, localAssetUrl(id, relative));
  }

  const stagingRoot = path.join(target.root, STAGING_DIR);
  const written = path.join(stagingRoot, path.basename(target.rootPath));
  let published = false;
  try {
    await fs.promises.mkdir(written, { recursive: true });
    for (const { relative, from, bytes } of files) {
      const destination = resolveWorkspaceRelativePath(written, relative);
      await fs.promises.mkdir(path.dirname(destination), { recursive: true });
      await fs.promises.copyFile(from, destination, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      if ((await probe!(relative + ".meta")).state === "present") writeAssetSidecarMeta(destination, readAssetSidecarMeta(from));
      if ((await fs.promises.stat(destination)).size !== bytes) throw new Error("Workspace copy changed");
    }
    const payload: unknown = copy.payload === undefined ? undefined : JSON.parse(JSON.stringify(copy.payload),
      (field, value: unknown) => {
        if (typeof value === "string") return replacements.get(value) ?? value;
        if (field === "asset" && isJsonRecord(value) && value.projectId === sourceProjectId && isJsonRecord(value.data)
          && typeof value.data.relativePath === "string" && copied.has(value.data.relativePath)) return { ...value, projectId: id };
        return value;
      });
    // 新身份没有原项目的事件日志和派发顺序。保留整张已存画布，从副本的首次编辑重新记。
    if (isJsonRecord(payload)) {
      delete payload.generationCanvasLastSeq;
      delete payload.generationCanvasScopeStamp;
    }
    if (sourceRoot && await findRegisteredWorkspaceRootAsync(deps.settingsRoot, sourceProjectId) !== sourceRoot) throw new Error("project_binding_stale");
    const manifest = await initializeWorkspaceAsync(written, workspaceCreateInitInput({ id, name, seedKey: key, payload }));
    if (manifest.id !== id || manifest.seedKey !== key) throw new Error("Workspace copy changed");
    await fs.promises.rename(written, target.rootPath);
    published = true;
    await createWorkspaceProjectAsync({ rootPath: target.rootPath, record: {}, origin: { source: "native", nativeRootPath: target.root } }, deps);
  } catch (error) {
    // 只收自己刚建的这一份；已经登记进项目库的是一个完整项目，留着。
    // 永久删除只许发生在临时夹里：改过正式名的先挪回来，挪不回来就原样留着。
    if (!findRecentWorkspace(deps.settingsRoot, id)) {
      const back = published ? await fs.promises.rename(target.rootPath, written).then(() => true, () => false) : true;
      if (back) await fs.promises.rm(written, { recursive: true, force: true });
    }
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") Object.assign(error as Error, noSpace);
    throw error;
  } finally {
    await fs.promises.rmdir(stagingRoot).catch(() => undefined); // 空了才删得掉
  }
  return { id, name, omitted };
}

/** 素材库里的全部文件（相对项目根）。点开头的系统杂物和 sidecar 不单列，sidecar 跟着它的素材走。 */
async function libraryFiles(root: string): Promise<string[]> {
  const entries = await fs.promises.readdir(path.join(root, "assets"), { recursive: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [] as string[];
  });
  const files: string[] = [];
  for (const entry of entries) {
    const relative = "assets/" + String(entry).split(path.sep).join("/");
    if (relative.endsWith(".meta") || relative.split("/").some((part) => part.startsWith("."))) continue;
    if ((await fs.promises.lstat(path.join(root, relative))).isFile()) files.push(relative);
  }
  return files;
}
