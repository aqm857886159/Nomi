import { describe, expect, it } from "vitest";

import { parseSkillManifest, readSkillManifest, skillManifestSchema } from "./skillManifestSchema";

// 这些对象就是 SKILL.md frontmatter 里 `metadata.nomi` 那一块的解析结果。
// 线上是 kebab-case（与 frontmatter 既有习惯一致），schema 转成 camelCase 给下游。
describe("skillManifestSchema (metadata.nomi)", () => {
  const base = { version: "1.0.0", tools: [], "required-providers": [] };

  it("accepts available-since as x.y.z and rejects anything else", () => {
    const ok = parseSkillManifest({ ...base, "available-since": "0.24.0" });
    expect(ok.ok && ok.manifest.availableSince).toBe("0.24.0");
    expect(parseSkillManifest({ ...base, "available-since": "0.24" }).ok).toBe(false);
    expect(parseSkillManifest({ ...base }).ok && "availableSince" in (parseSkillManifest(base) as { manifest: object }).manifest).toBe(false);
  });

  it("accepts a minimal valid extension block", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      tools: ["create_canvas_nodes"],
      "required-providers": ["text"],
    });
    expect(result.ok).toBe(true);
  });

  it("maps kebab-case wire keys onto the camelCase shape consumers already read", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      "selectable-in-workbench": true,
      "rewrite-in-place": true,
      "requested-capabilities": [],
      tools: ["propose_storyboard_plan"],
      "required-providers": ["text", "image"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.selectableInWorkbench).toBe(true);
    expect(result.manifest.rewriteInPlace).toBe(true);
    expect(result.manifest.requestedCapabilities).toEqual([]);
    expect(result.manifest.requiredProviders).toEqual(["text", "image"]);
  });

  it("only opts in via the exact rewrite-in-place key", () => {
    expect(skillManifestSchema.parse(base).rewriteInPlace).toBeUndefined();
    expect(skillManifestSchema.parse({ ...base, "rewrite-in-place": false }).rewriteInPlace).toBe(false);
    const typos = { rewriteInPlace: true, "rewrite-inplace": true };
    expect(skillManifestSchema.parse({ ...base, ...typos }).rewriteInPlace).toBeUndefined();
    expect(skillManifestSchema.parse({ ...base, ...typos, "rewrite-in-place": false }).rewriteInPlace).toBe(false);
  });

  it.each(["true", "yes", 1])("rejects non-boolean rewrite-in-place %j without opting in", (value) => {
    const result = readSkillManifest({
      values: { metadata: { nomi: { ...base, "rewrite-in-place": value } } },
    });
    expect(result.manifest).toBeNull();
    expect(result.error).toContain("rewrite-in-place");
  });

  it.each([false, true])("preserves selectable-in-workbench=%s with a legacy name", (selectable) => {
    const manifest = skillManifestSchema.parse({
      ...base,
      name: "workbench-example",
      description: "Example skill",
      "selectable-in-workbench": selectable,
    });
    expect(manifest.selectableInWorkbench).toBe(selectable);
    expect(manifest).not.toHaveProperty("name");
    expect(manifest).not.toHaveProperty("description");
    expect(manifest.rewriteInPlace).toBeUndefined();
  });

  it("rejects missing required fields", () => {
    expect(skillManifestSchema.safeParse({ version: "1.0.0" }).success).toBe(false);
  });

  it("rejects an empty version string", () => {
    const result = parseSkillManifest({ version: "", tools: [], "required-providers": [] });
    expect(result.ok).toBe(false);
  });

  it("rejects an unknown capability id in requested-capabilities", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      "requested-capabilities": ["not.a.capability"],
      tools: [],
      "required-providers": ["text"],
    });
    expect(result.ok).toBe(false);
  });

  // --- Playbook stages（向后兼容：无 stages = 单段包） ---

  it("keeps playbook stages while ignoring extra stage notes", () => {
    const stage = { id: "script", goal: "Write dialogue", tools: ["read_full_text"] };
    const manifest = skillManifestSchema.parse({
      ...base,
      stages: [{ ...stage, notes: "First draft" }],
    });
    expect(manifest.stages).toEqual([stage]);
  });

  it("stays valid with no stages", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      tools: ["create_canvas_nodes"],
      "required-providers": ["text", "image"],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.stages).toBeUndefined();
  });

  it("accepts a multi-stage playbook with kind+family model prefs", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      author: "@nomi",
      tools: ["propose_storyboard_plan", "create_canvas_nodes", "run_generation_batch"],
      "required-providers": ["text", "image", "video"],
      stages: [
        {
          id: "storyboard",
          goal: "拆镜头",
          tools: ["propose_storyboard_plan"],
          "skill-refs": ["director-shot-translation", "director-consistency"],
          pause: true,
        },
        {
          id: "media",
          goal: "生成镜头",
          tools: ["create_canvas_nodes", "run_generation_batch"],
          "depends-on": ["storyboard"],
          "model-prefs": [{ kind: "image" }, { kind: "video", family: "seedance" }],
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.stages).toHaveLength(2);
    expect(result.manifest.stages?.[0].skillRefs).toEqual([
      "director-shot-translation",
      "director-consistency",
    ]);
    expect(result.manifest.stages?.[1].dependsOn).toEqual(["storyboard"]);
    expect(result.manifest.stages?.[1].modelPrefs).toEqual([
      { kind: "image" },
      { kind: "video", family: "seedance" },
    ]);
  });

  it("REJECTS vendor-specific archetypeId in model-prefs (P4: 只引 kind+family)", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      tools: [],
      "required-providers": ["video"],
      stages: [
        {
          id: "media",
          goal: "g",
          tools: ["run_generation_batch"],
          // archetypeId 是 vendor 专属，.strict() 必须拒掉（防分享绑死）
          "model-prefs": [{ kind: "video", archetypeId: "seedance-2-apimart" }],
        },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it("REJECTS hardcoded params in model-prefs (参数交模型档案)", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      tools: [],
      "required-providers": ["video"],
      stages: [
        { id: "m", goal: "g", tools: [], "model-prefs": [{ kind: "video", params: { duration: 5 } }] },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a stage missing required id/goal/tools", () => {
    const result = parseSkillManifest({
      version: "1.0.0",
      tools: [],
      "required-providers": ["text"],
      stages: [{ goal: "no id and no tools" }],
    });
    expect(result.ok).toBe(false);
  });
});
