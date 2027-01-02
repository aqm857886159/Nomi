/**
 * 技能 key 指的是目录里哪一个技能。**只此一份**：主进程（这一轮注入哪份 SKILL.md、执行凭据）和
 * 渲染层（chip、「已载入技能」上叫什么）都走这里。纯函数、不碰 node，渲染层直接 import。
 *
 * 持久化数据里的 key 有两种写法：收敛前的点号（`workbench.storyboard.planner`，分镜启动器至今还这么发），
 * 和 SKILL.md `name` / 目录名的短横线（`workbench-storyboard-planner`）。之前主进程按归一查、渲染层按 `name`
 * 精确查——同一个 key 主进程认得、技能照常注入，界面却认不得，把 key 原样印在气泡上
 * （2026-11-08：选中一句点「拆成镜头」，气泡上只见那句话和 `workbench.storyboard.planner`）。
 * 两边各写一份查找，就会各认各的；所以查找只住这一处。
 */
export type SkillKeyed = { readonly name: string; readonly directoryName: string }

export function normalizeSkillLookupKey(value: unknown): string {
  return String(value || "")
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[._\s/]+/g, "-")
    .replace(/[^a-zA-Z0-9-]/g, "")
    .replace(/-+/g, "-")
    .toLowerCase();
}

/**
 * 依次：`name` 精确相等 → key 是某技能 `name` 加点号后缀（取最长那个）→ 归一后比 `name` / 目录名
 * （`skillName` 同理，给只知道名字的调用方）。查不到 = null。
 */
export function findSkillRecord<T extends SkillKeyed>(
  skillKey: string,
  skillName: string,
  records: readonly T[],
): T | null {
  if (!records.length) return null;
  const normalizedKey = normalizeSkillLookupKey(skillKey);
  const normalizedName = normalizeSkillLookupKey(skillName);
  const exact = records.find((skill) => skill.name === skillKey);
  if (exact) return exact;
  const prefix = records.filter((skill) => skillKey.startsWith(`${skill.name}.`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (prefix) return prefix;
  return records.find((skill) =>
    normalizeSkillLookupKey(skill.name) === normalizedKey ||
    normalizeSkillLookupKey(skill.directoryName) === normalizedKey ||
    (normalizedName && normalizeSkillLookupKey(skill.name) === normalizedName) ||
    (normalizedName && normalizeSkillLookupKey(skill.directoryName) === normalizedName)) ?? null;
}

export const SKILL_LOCATION_SCHEME = "skill://";

export type SkillLogicalLocation = `${typeof SKILL_LOCATION_SCHEME}${string}`;

export function isSkillLogicalLocation(target: string): boolean {
  return /^skill:/i.test(target);
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) <= 0x1f) return true;
  }
  return false;
}

export function formatSkillLogicalLocation(skillId: string): SkillLogicalLocation {
  const id = skillId.trim();
  if (!id || id === "." || id === ".." || id.includes("/") || id.includes("\\") || hasControlChar(id)) {
    throw new Error(`Invalid skill identifier for logical location: ${skillId}`);
  }
  return `${SKILL_LOCATION_SCHEME}${id}`;
}

export function assertSkillLogicalLocation(target: string): SkillLogicalLocation {
  const parsed = parseSkillLogicalLocation(target);
  if (!parsed || parsed.subpath.length > 0) {
    throw new Error(`Skill location must be a logical skill://<id> handle: ${target}`);
  }
  return target as SkillLogicalLocation;
}

export function parseSkillLogicalLocation(
  target: string,
): { readonly skillId: string; readonly subpath: readonly string[] } | null {
  if (!target.startsWith(SKILL_LOCATION_SCHEME)) return null;
  const rest = target.slice(SKILL_LOCATION_SCHEME.length);
  if (!rest || rest.includes("\\") || hasControlChar(rest)) return null;
  const [skillId, ...subpath] = rest.split("/");
  if (!skillId || skillId === "." || skillId === "..") return null;
  if (subpath.some((segment) => !segment || segment === "." || segment === "..")) return null;
  return { skillId, subpath };
}

export function resolveSkillLogicalTarget(
  target: string,
  locations: Readonly<Record<string, string>>,
  writing: boolean,
): { readonly filePath: string; readonly subpath: readonly string[] } | "deny" | null {
  if (!isSkillLogicalLocation(target)) return null;
  if (writing) return "deny";
  const parsed = parseSkillLogicalLocation(target);
  if (!parsed || !Object.prototype.hasOwnProperty.call(locations, parsed.skillId)) return "deny";
  const filePath = locations[parsed.skillId];
  if (!filePath) return "deny";
  if (parsed.subpath.length > 0 && !/(?:^|[/\\])SKILL\.md$/.test(filePath)) return "deny";
  return { filePath, subpath: parsed.subpath };
}

export function redactSkillHostPathText(text: string, hostPath: string, logicalLocation: string): string {
  const candidates = [hostPath];
  const lastSlash = Math.max(hostPath.lastIndexOf("/"), hostPath.lastIndexOf("\\"));
  if (lastSlash > 0) {
    const dir = hostPath.slice(0, lastSlash);
    if (dir && dir !== hostPath) candidates.push(dir);
  }
  let next = text;
  for (const candidate of candidates) {
    if (candidate && next.includes(candidate)) {
      next = next.split(candidate).join(logicalLocation);
    }
  }
  return next;
}

export type SkillShellDialect = "bash" | "powershell";

export type SkillShellRewriteEntry = {
  readonly logicalRef: string;
  readonly skillId: string;
  readonly hostPath: string;
};

export type SkillShellRewriteResult = {
  readonly command: string;
  readonly resolved: readonly SkillShellRewriteEntry[];
};

const SHELL_TOKEN_DELIMITERS = new Set([" ", "\t", "\r", "\n", "'", '"', ";", "&", "|", "<", ">", "(", ")", "`", "$", "{", "}"]);

function joinSkillHostPath(filePath: string, subpath: readonly string[]): string {
  if (subpath.length === 0) return filePath;
  const sep = filePath.includes("\\") ? "\\" : "/";
  const lastSep = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const dir = lastSep > 0 ? filePath.slice(0, lastSep) : lastSep === 0 ? sep : "";
  if (dir === "/") return `/${subpath.join("/")}`;
  return [dir, ...subpath].filter(Boolean).join(sep);
}

function formatSkillHostPathForShell(
  hostPath: string,
  dialect: SkillShellDialect,
  quote: "none" | "single" | "double",
): string {
  if (dialect === "bash") {
    if (quote === "none") return `'${hostPath.replace(/'/g, "'\\''")}'`;
    if (quote === "single") return hostPath.replace(/'/g, "'\\''");
    return hostPath.replace(/([\\"$`])/g, "\\$1");
  }
  if (quote === "none") return `'${hostPath.replace(/'/g, "''")}'`;
  if (quote === "single") return hostPath.replace(/'/g, "''");
  return hostPath.replace(/([`"$])/g, "`$1");
}

/**
 * 在起 shell 进程前，把命令里的 `skill://<id>[/subpath]` 按现有 `skillLocations` 表替换成真实宿主路径。
 * 保留引号语义（未加引号 / 单引号 / 双引号），适配含空格路径与 POSIX bash / Windows PowerShell；
 * 不在表里或非法越界引用一律返回 `'deny'`。
 */
export function rewriteSkillLocationsInShellCommand(
  command: string,
  locations: Readonly<Record<string, string>>,
  dialect: SkillShellDialect,
  resolveHostPath?: (logicalRef: string, defaultHostPath: string) => string,
): SkillShellRewriteResult | "deny" {
  let quote: "none" | "single" | "double" = "none";
  let out = "";
  const resolved: SkillShellRewriteEntry[] = [];
  let i = 0;

  while (i < command.length) {
    const ch = command[i]!;
    if (
      command.slice(i, i + SKILL_LOCATION_SCHEME.length).toLowerCase() === SKILL_LOCATION_SCHEME
      && (i === 0 || !/[A-Za-z0-9_.-]/.test(command[i - 1]!))
    ) {
      let end = i + SKILL_LOCATION_SCHEME.length;
      while (end < command.length && !SHELL_TOKEN_DELIMITERS.has(command[end]!)) end += 1;
      const rawRef = command.slice(i, end);
      const target = resolveSkillLogicalTarget(rawRef, locations, false);
      if (target === "deny" || target === null) return "deny";
      const parsed = parseSkillLogicalLocation(rawRef);
      if (!parsed) return "deny";
      const defaultHostPath = joinSkillHostPath(target.filePath, target.subpath);
      const hostPath = resolveHostPath ? resolveHostPath(rawRef, defaultHostPath) : defaultHostPath;
      resolved.push({ logicalRef: rawRef, skillId: parsed.skillId, hostPath });
      out += formatSkillHostPathForShell(hostPath, dialect, quote);
      i = end;
      continue;
    }

    if (quote === "none") {
      if (ch === "'") { quote = "single"; out += ch; i += 1; continue; }
      if (ch === '"') { quote = "double"; out += ch; i += 1; continue; }
      if (((dialect === "bash" && ch === "\\") || (dialect === "powershell" && ch === "`")) && i + 1 < command.length) {
        out += command.slice(i, i + 2);
        i += 2;
        continue;
      }
    } else if (quote === "single") {
      if (dialect === "powershell" && ch === "'" && command[i + 1] === "'") {
        out += "''";
        i += 2;
        continue;
      }
      if (ch === "'") { quote = "none"; out += ch; i += 1; continue; }
    } else {
      if (((dialect === "bash" && ch === "\\") || (dialect === "powershell" && ch === "`")) && i + 1 < command.length) {
        out += command.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (dialect === "powershell" && ch === '"' && command[i + 1] === '"') {
        out += '""';
        i += 2;
        continue;
      }
      if (ch === '"') { quote = "none"; out += ch; i += 1; continue; }
    }

    out += ch;
    i += 1;
  }

  return { command: out, resolved };
}

function fileUrlVariants(hostPath: string): string[] {
  const normalized = hostPath.replace(/\\/g, "/");
  const encodeSegments = (raw: string) =>
    raw.split("/").map((seg) => encodeURIComponent(seg)).join("/");
  if (/^[A-Za-z]:\//.test(normalized)) {
    const drive = normalized[0]!;
    const rest = encodeSegments(normalized.slice(2));
    return [
      `file:///${drive.toUpperCase()}:${rest}`,
      `file:///${drive.toLowerCase()}:${rest}`,
    ];
  }
  if (normalized.startsWith("/")) {
    return [`file://${encodeSegments(normalized)}`];
  }
  return [];
}

function expandHostPathCandidates(hostPath: string): string[] {
  const out = new Set<string>();
  if (!hostPath) return [];
  out.add(hostPath);
  if (hostPath.includes("\\")) {
    out.add(hostPath.replace(/\\/g, "/"));
    out.add(hostPath.replace(/\\/g, "\\\\"));
  }
  for (const url of fileUrlVariants(hostPath)) out.add(url);
  return [...out];
}

/** 把输出与报错里出现的任意已知技能真实宿主路径（含 canonical/Windows/file:// 写法）换回 `skill://<id>`。 */
export function redactSkillLocationsInText(
  text: string,
  locations: Readonly<Record<string, string>>,
  extraMappings: ReadonlyArray<{ readonly hostPath: string; readonly logicalLocation: string }> = [],
): string {
  if (!text) return text;
  const pairs = new Map<string, string>();
  const register = (hostPath: string, logicalLocation: string) => {
    for (const candidate of expandHostPathCandidates(hostPath)) {
      if (!pairs.has(candidate)) pairs.set(candidate, logicalLocation);
    }
  };
  for (const { hostPath, logicalLocation } of extraMappings) {
    register(hostPath, logicalLocation);
  }
  for (const [skillId, filePath] of Object.entries(locations)) {
    if (!filePath) continue;
    let logical: SkillLogicalLocation;
    try { logical = formatSkillLogicalLocation(skillId); } catch { continue; }
    register(filePath, logical);
    if (/(?:^|[/\\])SKILL\.md$/.test(filePath)) {
      const lastSep = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
      if (lastSep > 0) register(filePath.slice(0, lastSep), logical);
    }
  }
  if (pairs.size === 0) return text;
  const ordered = [...pairs.entries()].sort((a, b) => b[0].length - a[0].length);
  let next = text;
  for (const [candidate, logical] of ordered) {
    if (candidate && next.includes(candidate)) {
      next = next.split(candidate).join(logical);
    }
  }
  return next;
}

export function redactSkillHostPath<T extends { content?: ReadonlyArray<{ type: string; text?: string }>; structuredContent?: unknown }>(
  result: T,
  hostPath: string,
  logicalLocation: string,
): T {
  const replace = (text: string) => redactSkillHostPathText(text, hostPath, logicalLocation);
  let changed = false;
  const content = result.content?.map((block) => {
    if (block.type !== "text" || typeof block.text !== "string") return block;
    const next = replace(block.text);
    if (next === block.text) return block;
    changed = true;
    return { ...block, text: next };
  });
  const structured = typeof result.structuredContent === "string" ? replace(result.structuredContent) : result.structuredContent;
  if (structured !== result.structuredContent) changed = true;
  return changed ? { ...result, ...(content ? { content } : {}), ...(structured !== undefined ? { structuredContent: structured } : {}) } : result;
}
