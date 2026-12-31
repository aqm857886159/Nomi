import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupTestTemp, makeTempDir } from "../../scripts/_test-temp.mjs";
import { migrateLegacySkillManifest } from "../skills/skillManifestMigration";

const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) cleanupTestTemp(dir);
});

describe("存 3：写文件到一半出错，原文件完整且不留临时文件", () => {
  it("迁移 SKILL.md 换名失败时：原 SKILL.md 和 skill.json 保持不变，目录不残留 .tmp", () => {
    const root = makeTempDir("nomi-atomic-write-fail-");
    tempDirs.push(root);
    const skillDir = path.join(root, "legacy-skill");
    fs.mkdirSync(skillDir, { recursive: true });
    const originalMarkdown = "---\nname: legacy-skill\ndescription: original\n---\n\n# Body\n";
    const originalManifest = JSON.stringify({ name: "legacy-skill", version: "1.0.0", description: "from-json", tools: [] });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), originalMarkdown, "utf8");
    fs.writeFileSync(path.join(skillDir, "skill.json"), originalManifest, "utf8");

    vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw Object.assign(new Error("EIO: simulated crash during publish"), { code: "EIO" });
    });

    const outcome = migrateLegacySkillManifest(skillDir, () => 1_700_000_000_000);
    expect(outcome.migrated).toBe(false);
    expect(fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8")).toBe(originalMarkdown);
    expect(fs.readFileSync(path.join(skillDir, "skill.json"), "utf8")).toBe(originalManifest);
    expect(fs.readdirSync(skillDir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
