import fsp from "node:fs/promises";
import path from "node:path";
import { TextDecoder } from "node:util";
import { normalizeRecentWorkspaceEntry, recentWorkspaceEntrySchema, type RecentWorkspaceEntry } from "./workspaceTypes";

// 旧表可混用 Windows 的两种分隔符。只接受普通盘符且不需折叠任何路径段。
// 保留原始登记供恢复和删除使用，不规范化别名、相对位置或大小写。
export function registeredLocationPath(raw: string): string {
  if (path.sep === "/" || !raw.includes("/")) return raw;
  const rootPath = raw.replaceAll("/", path.sep);
  if (!/^[a-z]:\\/i.test(rootPath) || rootPath !== path.resolve(rootPath)) return raw;
  return rootPath;
}

function validLocation(row: Pick<RecentWorkspaceEntry, "id" | "rootPath" | "nativeRootPath">) {
  return !!row.id.trim() && row.id === row.id.trim() && path.isAbsolute(row.rootPath) && !row.rootPath.includes("\0")
    && (!row.nativeRootPath || (path.isAbsolute(row.nativeRootPath) && !row.nativeRootPath.includes("\0")));
}

// 位置表只认识本机的裸数组。坏行和未来字段不得经 normalize 后无声消失。
export function validateRegistry(raw: unknown): RecentWorkspaceEntry[] {
  if (!Array.isArray(raw)) throw new Error("Invalid workspace registry");
  const ids = new Set<string>();
  return raw.map((row: unknown) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Invalid workspace registry");
    const entry = normalizeRecentWorkspaceEntry(row);
    const lossy = Object.entries(row).some(([key, value]) =>
      !Object.prototype.hasOwnProperty.call(entry, key) || Reflect.get(entry, key) !== value,
    );
    if (lossy || ids.has(entry.id) || !validLocation(entry)) throw new Error("Invalid workspace registry");
    ids.add(entry.id);
    return entry;
  });
}

export function decodeRegistry(bytes: Buffer): RecentWorkspaceEntry[] {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return validateRegistry(JSON.parse(text));
  } catch {
    // 不把 JSON 片段或带路径的字段值传给界面。文件系统错误仍由读取层原样上抛。
    throw new Error("Invalid workspace registry");
  }
}

// 仅用于桌面明确找回位置。只有能证明是旧格式的损坏才可提议替换。
const withoutName = recentWorkspaceEntrySchema.omit({ name: true }).strict();
type RecoveryRows = {
  damaged: boolean;
  entries: RecentWorkspaceEntry[];
  rejected: { id?: string; rootPath?: string }[];
  missingNames?: Omit<RecentWorkspaceEntry, "name">[];
};

export function recoveryRows(bytes: Buffer): RecoveryRows | null {
  if (bytes.every(byte => byte === 0)) return { damaged: true, entries: [], rejected: [] };
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (/^\s*\{\s*\}\s*$/.test(text)) return { damaged: true, entries: [], rejected: [] };
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    // 只补本程序实际序列化的尾部结构符用于核验，不猜字段内容，不修复未识别的残段。
    for (const suffix of ["}\n]\n", "]\n", "}]", "]"]) {
      try {
        const candidate: unknown = JSON.parse(text + suffix);
        const entries = validateRegistry(candidate);
        if (entries.length && (JSON.stringify(candidate, null, 2) + "\n" === text + suffix
          || JSON.stringify(candidate) === text + suffix)) return { damaged: true, entries, rejected: [] };
      } catch { /* 下一个旧版结尾 */ }
    }
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const entries: RecentWorkspaceEntry[] = [];
  const rejected: RecoveryRows["rejected"] = [];
  const missingNames: Omit<RecentWorkspaceEntry, "name">[] = [];
  const known = new Set(Object.keys(recentWorkspaceEntrySchema.shape));
  for (const row of rows) {
    if (row === null) { rejected.push({}); continue; }
    if (typeof row !== "object" || Array.isArray(row) || Object.keys(row).some(key => !known.has(key))
      || ("source" in row && row.source !== "native" && row.source !== "folder")) return null;
    try {
      entries.push(...validateRegistry([row]));
    } catch {
      // 残行可用于拒绝冲突，不能把其中的字符串当成可访问的路径。
      if (Object.values(row).some(value => value !== null && typeof value === "object")) return null;
      if (typeof row.id === "string" && row.id.trim() && typeof row.rootPath === "string" && path.isAbsolute(row.rootPath)) {
        // 仅缺名称时保留原登记约束。坏表中的路径不授予访问权。
        const result = withoutName.safeParse(row);
        if (!result.success || !validLocation(result.data)) return null;
        const location = result.data;
        if ((location.source === "native") !== !!location.nativeRootPath) return null;
        missingNames.push({ ...location, missing: location.missing ?? false });
        continue;
      }
      rejected.push({
        id: typeof row.id === "string" ? row.id.trim() : undefined,
        rootPath: typeof row.rootPath === "string" ? row.rootPath : undefined,
      });
    }
  }
  const reserved = [...entries, ...missingNames];
  if ((!reserved.length && rows.length) || new Set(reserved.map(row => row.id)).size !== reserved.length) return null;
  if (missingNames.some(row => reserved.some(entry => row !== entry && path.relative(row.rootPath, entry.rootPath) === ""))) return null;
  if (rejected.some(row => reserved.some(entry => row.id === entry.id
    || (row.rootPath && path.isAbsolute(row.rootPath) && path.relative(row.rootPath, entry.rootPath) === "")))) return null;
  return { damaged: rejected.length > 0 || missingNames.length > 0, entries, rejected, missingNames };
}

export async function archiveMatches(target: string, bytes: Buffer) {
  const copy = await fsp.lstat(target);
  return copy.isFile() && copy.nlink === 1 && (await fsp.readFile(target)).equals(bytes);
}

export async function keepRegistryBytes(target: string, bytes: Buffer): Promise<void> {
  const handle = await fsp.open(target, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (!await archiveMatches(target, bytes)) throw new Error("Workspace registry copy mismatch");
}
