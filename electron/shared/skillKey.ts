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
