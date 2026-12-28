import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { writeJsonBytesAtomicAsync } from "../jsonFile";
import { logError } from "../logging/logger";
import {
  timelineVersionRowSchema,
  type TimelineVersion,
  type TimelineVersionList,
  type TimelineVersionRow,
} from "../shared/contracts/timelineVersions";

/**
 * 片子的每一版，一版一个文件：`.nomi/timeline-versions/<时间>-<内容号>.json.gz`。
 *   · 只加不改：没有总目录，也就没有「目录和文件对不上」；坏了一个只少那一行；
 *   · 内容号写在文件名里：剪得一样的不留第二份，看一眼文件名就知道；
 *   · 原子写，写不成就抛，由要留的那一方决定接下来做什么（「回到这一版」会停住不换）；
 *   · 不设上限，不替创作者删。
 * 时间轴那一份在这里不拆开看：它的唯一主人是 `src/workbench/timeline/kernel/timelineSavedForm.ts`。
 */
const VERSIONS_DIR = [".nomi", "timeline-versions"];
const SUFFIX = ".json.gz";
/** 文件名去掉后缀就是编号。从渲染层传回来的编号也只认这个样子，拼不出目录以外的路径。 */
const VERSION_ID = /^\d{8}T\d{6}Z-[0-9a-f]{16}$/;
/** 一次开这么多个文件：版本没有上限，不能一口气全打开。 */
const READ_AT_ONCE = 32;

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const versionsDir = (projectDir: string): string => path.join(projectDir, ...VERSIONS_DIR);
const stampOf = (at: string): string => `${new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;

async function versionIds(projectDir: string): Promise<string[]> {
  const names = await fs.promises.readdir(versionsDir(projectDir)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [] as string[];
    throw error;
  });
  return names.filter((name) => name.endsWith(SUFFIX)).map((name) => name.slice(0, -SUFFIX.length)).filter((id) => VERSION_ID.test(id));
}

/** 留一版。剪得一样的已经有了就不再写（fresh=false），给回原来那一行。 */
export async function keepTimelineVersion(projectDir: string, input: unknown): Promise<{ row: TimelineVersionRow; fresh: boolean }> {
  const version = timelineVersionRowSchema.parse(input);
  const { files: _files, ...row } = version;
  const { timeline } = input as TimelineVersion;
  if (!timeline || typeof timeline !== "object" || Array.isArray(timeline)) throw new Error("timeline version without a timeline");
  for (const id of await versionIds(projectDir)) {
    if (!id.endsWith(`-${row.content}`)) continue;
    // 坏了的那份不算留过，照常再写一份。
    const kept = await readRow(projectDir, id);
    if (kept) return { row: kept.row, fresh: false };
  }
  const id = `${stampOf(row.at)}-${row.content}`;
  const bytes = await gzip(JSON.stringify({ ...version, timeline }));
  await writeJsonBytesAtomicAsync(path.join(versionsDir(projectDir), id + SUFFIX), bytes);
  return { row: { ...row, id }, fresh: true };
}

export async function readTimelineVersion(projectDir: string, id: unknown): Promise<TimelineVersion> {
  if (typeof id !== "string" || !VERSION_ID.test(id)) throw new Error("invalid timeline version id");
  const bytes = await gunzip(await fs.promises.readFile(path.join(versionsDir(projectDir), id + SUFFIX)));
  const saved = JSON.parse(bytes.toString("utf8")) as { timeline?: unknown };
  return { ...timelineVersionRowSchema.parse(saved), timeline: saved.timeline };
}

async function readRow(projectDir: string, id: string): Promise<{ row: TimelineVersionRow; files: string[] } | null> {
  try {
    const { timeline: _timeline, files, ...row } = await readTimelineVersion(projectDir, id);
    return { row: { ...row, id }, files };
  } catch (error) {
    // 打不开（没权限、盘出错）和坏了不一样：它还在，用着什么说不准，不能当没有。
    if ((error as NodeJS.ErrnoException)?.syscall && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // 只记编号和系统错误码：解析报错会带上内容片段，那是创作者的片子。
    logError("workspace", "timeline-version-unreadable", undefined, { id, code: (error as NodeJS.ErrnoException)?.code ?? null });
    return null;
  }
}

/** 全部版本，最近的在前。只给每一行要写的，时间轴等点开那一版再读。读不出来的那一份跳过，不连累别的。 */
export async function listTimelineVersions(projectDir: string): Promise<TimelineVersionList> {
  const ids = await versionIds(projectDir);
  const rows: TimelineVersionRow[] = [];
  const used = new Set<string>();
  for (let from = 0; from < ids.length; from += READ_AT_ONCE) {
    for (const kept of await Promise.all(ids.slice(from, from + READ_AT_ONCE).map((id) => readRow(projectDir, id)))) {
      if (!kept) continue;
      rows.push(kept.row);
      for (const file of kept.files) used.add(file);
    }
  }
  rows.sort((left, right) => right.at.localeCompare(left.at) || right.id.localeCompare(left.id));
  return { rows, files: [...used] };
}
