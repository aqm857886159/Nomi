import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 跨技能规则一致性回归门（nomi-collab#492 五处技能打架的统一真源守卫）：
// 同一条创作规则在技能库里只留一个说法，防旧写法或新技能再次引入互相打架的指令。
const SKILLS_DIR = path.resolve(process.cwd(), "skills");

function readSkill(name: string): string {
  return fs.readFileSync(path.join(SKILLS_DIR, name, "SKILL.md"), "utf8");
}

function allBuiltinSkillNames(): string[] {
  return fs
    .readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(SKILLS_DIR, entry.name, "SKILL.md")))
    .map((entry) => entry.name)
    .sort();
}

/** 冲突 1：定妆参考卡必须净底无文字，不得要求强制文字标注或 ID 信息块。 */
export function checkFixationAnchorClean(body: string): string[] {
  const issues: string[] = [];
  for (const forbidden of [/强制逐字标注/, /逐字标注/, /ID\s*信息块/, /除标注外画面无文字/]) {
    if (forbidden.test(body)) issues.push(`命中已淘汰的带字设定板规则: ${forbidden.source}`);
  }
  if (!body.includes("director-art-design")) {
    issues.push("未指向唯一服化道参考图写法来源 director-art-design");
  }
  return issues;
}

/** 冲突 2：正式 scene 参考锚必须单张空景全景，宫格仅限前期风格探索。 */
export function checkSceneAnchorSingleFrame(body: string): string[] {
  const issues: string[] = [];
  for (const forbidden of [/出图布局（宫格）/, /把所有场景排成\*\*一张宫格图\*\*/]) {
    if (forbidden.test(body)) issues.push(`命中已淘汰的宫格直出场景锚规则: ${forbidden.source}`);
  }
  if (!body.includes("director-consistency")) {
    issues.push("未指向唯一跨镜锚定来源 director-consistency");
  }
  return issues;
}

/** 冲突 3：审图清单必须区分意外乱码/未授权 Logo 与商业客户指定产品标识。 */
export function checkKeyframeReviewProductSplit(body: string): string[] {
  const issues: string[] = [];
  if (/^\s*-\s*\[\s*\]\s*无品牌\s*Logo\s*$/m.test(body)) {
    issues.push("仍存在一刀切「无品牌 Logo」禁令，与商业产品广告冲突");
  }
  if (/^\s*-\s*画面混入可读文字\s*\/\s*品牌\s*Logo\s*$/m.test(body)) {
    issues.push("仍把所有品牌 Logo 一刀切判为致命 No-Go，未拆分客户指定产品标识");
  }
  if (!/产品/.test(body) || !/排版方向/.test(body)) {
    issues.push("缺少商业产品参考图专项验收规则（品牌字准与多角度排版方向自洽）");
  }
  return issues;
}

/** 冲突 4：短剧提示词不得全面禁止写角色名，须对齐连卡用卡名、无卡才用外观词。 */
export function checkDramaShortNamingRule(body: string): string[] {
  const issues: string[] = [];
  if (/运动描述里不要写角色名/.test(body)) {
    issues.push("仍存在「运动描述里不要写角色名」的旧禁令，与 director-consistency 冲突");
  }
  if (!/anchorIds/.test(body) || !body.includes("director-consistency")) {
    issues.push("未按 anchorIds 连卡情况对齐 director-consistency 的角色指代规则");
  }
  return issues;
}

/** 冲突 5a：任意内置技能都不得再一刀切宣称「视频提示词不含音频 / 绝不写进 shot prompt」。 */
export function checkNoBlanketVideoAudioBan(body: string): string[] {
  const issues: string[] = [];
  const patterns = [
    /视频生成提示词不含音频/,
    /视频生成模型的提示词\*\*不含音频\*\*/,
    /视频模型的\s*`?prompt`?\s*\*\*不含音频\*\*/,
    /绝不写进\s*shot\s*的\s*prompt/,
  ];
  for (const pattern of patterns) {
    if (pattern.test(body)) issues.push(`命中已过时的一刀切禁音规则: ${pattern.source}`);
  }
  return issues;
}

/** 冲突 5a 主源：director-sound 须按模型是否支持原生音频分流，并保留 BGM / 多镜对话后期规则。 */
export function checkDirectorSoundModelRouting(body: string): string[] {
  const issues = checkNoBlanketVideoAudioBan(body);
  if (!/原生音频|原生音轨/.test(body)) {
    issues.push("director-sound 未说明按视频模型原生音频能力分流");
  }
  if (!/后期/.test(body) || !/BGM|配乐/.test(body)) {
    issues.push("director-sound 缺少 BGM 归属后期的边界说明");
  }
  return issues;
}

/** 冲突 6（#474）：场间因果规则不得在内置技能之间互相打架（反例：允许纯「然后」或免查卖点/排名因果）。 */
export function checkScreenplayCausalityContract(skills: {
  screenwriter: string;
  schrader: string;
  preShoot: string;
}): string[] {
  const issues: string[] = [];
  for (const forbidden of [/偶遇之间不需要因果链/, /A 发生了，然后 B 也发生了/, /多个偶遇之间是否避免了/]) {
    if (forbidden.test(skills.schrader)) issues.push(`writer-style-schrader 仍含反因果指令: ${forbidden.source}`);
  }
  for (const forbidden of [/排名一名一名往上数，也算/, /第 2、3、4、9 条不用查/]) {
    if (forbidden.test(skills.preShoot)) issues.push(`pre-shoot-check 仍豁免纯「然后」/排名场景: ${forbidden.source}`);
  }
  if (!/因为/.test(skills.screenwriter) || !skills.screenwriter.includes("pre-shoot-check")) {
    issues.push("writer-screenwriter 缺少场间因果规则或 pre-shoot-check 交接");
  }
  if (!/遮名/.test(skills.screenwriter)) {
    issues.push("writer-screenwriter 缺少遮名辨人/真人口语对白自查");
  }
  return issues;
}

describe("built-in skill cross-rule consistency (#492)", () => {
  it("1. workbench-fixation-planner mandates clean text-free reference anchors aligned with director-art-design", () => {
    expect(checkFixationAnchorClean(readSkill("workbench-fixation-planner"))).toEqual([]);
    // 反例：恢复旧版强制文字标注必须红
    expect(
      checkFixationAnchorClean("3. **强制逐字标注**：章节大标题、ID 信息块，除标注外画面无文字。"),
    ).not.toEqual([]);
  });

  it("2. director-art-design mandates single empty establishing scene anchors aligned with director-consistency", () => {
    expect(checkSceneAnchorSingleFrame(readSkill("director-art-design"))).toEqual([]);
    // 反例：恢复旧版宫格直出场景锚必须红
    expect(
      checkSceneAnchorSingleFrame("**出图布局（宫格）**：把所有场景排成**一张宫格图**"),
    ).not.toEqual([]);
  });

  it("3. director-keyframe-review separates accidental text/unauthorized logos from client product branding", () => {
    expect(checkKeyframeReviewProductSplit(readSkill("director-keyframe-review"))).toEqual([]);
    // 反例：恢复旧版一刀切禁止品牌 Logo 必须红
    expect(
      checkKeyframeReviewProductSplit("- [ ] 无品牌 Logo\n- 画面混入可读文字 / 品牌 Logo"),
    ).not.toEqual([]);
  });

  it("4. drama-short aligns character naming with director-consistency instead of banning character names", () => {
    expect(checkDramaShortNamingRule(readSkill("drama-short"))).toEqual([]);
    // 反例：恢复旧版禁写角色名必须红
    expect(
      checkDramaShortNamingRule("- **运动描述里不要写角色名**——视频模型认不出专有名词。"),
    ).not.toEqual([]);
  });

  it("5a. no built-in skill makes a blanket 'video prompt never contains audio' claim, and director-sound + explain-first-ad share model routing", () => {
    for (const name of allBuiltinSkillNames()) {
      expect(checkNoBlanketVideoAudioBan(readSkill(name)), name).toEqual([]);
    }
    expect(checkDirectorSoundModelRouting(readSkill("director-sound"))).toEqual([]);
    expect(readSkill("explain-first-ad")).toContain("director-sound");
    // 反例：恢复旧版一刀切禁音宣称必须红
    expect(
      checkNoBlanketVideoAudioBan("视频生成模型的提示词**不含音频**，所以这个技能的产出绝不写进 shot 的 prompt。"),
    ).not.toEqual([]);
    expect(
      checkNoBlanketVideoAudioBan("视频模型的 `prompt` **不含音频**"),
    ).not.toEqual([]);
  });

  it("5b. duplicate pre-shoot-script-check stays absent and writer-review states its drafting-stage boundary", () => {
    expect(fs.existsSync(path.join(SKILLS_DIR, "pre-shoot-script-check"))).toBe(false);
    const writerReview = readSkill("writer-review");
    expect(writerReview).toMatch(/写稿期/);
  });

  it("6. screenplay skills share BECAUSE causality without Schrader or pre-shoot-check contradictions (#474)", () => {
    const current = {
      screenwriter: readSkill("writer-screenwriter"),
      schrader: readSkill("writer-style-schrader"),
      preShoot: readSkill("pre-shoot-check"),
    };
    expect(checkScreenplayCausalityContract(current)).toEqual([]);
    // 反例：恢复旧版反因果指令或第 3 条豁免必须红
    expect(
      checkScreenplayCausalityContract({
        ...current,
        schrader: "- 偶遇之间不需要因果链。A 发生了，然后 B 也发生了。",
      }),
    ).not.toEqual([]);
    expect(
      checkScreenplayCausalityContract({ ...current, preShoot: "排名一名一名往上数，也算。第 2、3、4、9 条不用查。" }),
    ).not.toEqual([]);
  });
});
