/** 知识区只收可审阅的文本。 */
const SKILL_TEXT_EXT = /\.(md|markdown|json|txt|ya?ml|csv)$/i;

/** 相对路径最多四段，包含文件名。 */
export const SKILL_PATH_MAX_DEPTH = 4;

/** 顶层可执行目录。 */
const SKILL_EXECUTABLE_DIRS = new Set(["scripts", "bin", "hooks"]);

/** 可执行区只收脚本源码。 */
const SKILL_SCRIPT_EXT = /\.(mjs|cjs|js|ts|mts|py|sh|bash|zsh|rb)$/i;

function normalizeSkillPath(raw: string): string {
  return String(raw || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/{2,}/g, "/");
}

/** @internal 只给测试用 */
export function isExecutableSkillPath(raw: string): boolean {
  const p = normalizeSkillPath(raw);
  const top = p.split("/")[0]?.toLowerCase() ?? "";
  return SKILL_EXECUTABLE_DIRS.has(top);
}

export function isSafeSkillFilePath(raw: string): boolean {
  const p = normalizeSkillPath(raw);
  if (!p || p.includes("\0")) return false;
  if (p.startsWith("/") || /^[a-z]:/i.test(p)) return false;
  const segments = p.split("/");
  if (segments.length > SKILL_PATH_MAX_DEPTH) return false;
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") return false;
    if (segment.trim() !== segment) return false;
  }
  const leaf = segments[segments.length - 1];
  return isExecutableSkillPath(p) ? SKILL_SCRIPT_EXT.test(leaf) : SKILL_TEXT_EXT.test(leaf);
}
