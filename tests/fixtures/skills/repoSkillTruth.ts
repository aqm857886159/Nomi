// 内置技能数量的真源：直接数 skills/ 下带 SKILL.md 的目录，再按 frontmatter 里声明的 kind 分类。
// 不经产品的发现器，所以「发现器读到几条」可以拿它对账；新技能入仓时测试不用改常数。
import fs from "node:fs";
import path from "node:path";

import { readSkillCuration } from "../../../electron/shared/skillCuration.js";
import { parseSkillFrontmatter } from "../../../electron/skills/skillFrontmatter.js";

const SKILLS_DIR = path.resolve(process.cwd(), "skills");

export function repoSkillTruth(): { packages: number; skills: number; effects: number } {
  let packages = 0;
  let skills = 0;
  let effects = 0;
  for (const entry of fs.readdirSync(SKILLS_DIR, { withFileTypes: true })) {
    const file = path.join(SKILLS_DIR, entry.name, "SKILL.md");
    if (!entry.isDirectory() || !fs.existsSync(file)) continue;
    packages += 1;
    const kind = readSkillCuration(parseSkillFrontmatter(fs.readFileSync(file, "utf8")).values)?.kind;
    if (kind === "skill") skills += 1;
    if (kind === "effect") effects += 1;
  }
  return { packages, skills, effects };
}
