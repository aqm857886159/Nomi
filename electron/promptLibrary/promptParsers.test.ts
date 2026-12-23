import { describe, expect, it } from "vitest";
import {
  parseEvoLinkAI,
  parseFreestylefly,
  parseImgEdify,
  parseLearnPromptSeedance,
  parsePicoTrex,
  parseSeedance2,
  parseYouMind,
  splitBlocks,
} from "./promptParsers";
import { BLOCKED_UPSTREAM_PROMPT_IDS, collectSourcePrompts, PROMPT_SOURCES } from "./promptSources";

describe("splitBlocks", () => {
  it("按行首标题切块,每块含到下一标题前", () => {
    const md = "intro\n### A\nbody a\n### B\nbody b\n";
    const blocks = splitBlocks(md, "^### .+");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toContain("body a");
    expect(blocks[0]).not.toContain("body b");
  });
});

describe("parseEvoLinkAI", () => {
  const base = "https://raw.githubusercontent.com/EvoLinkAI/awesome-gpt-image-2-API-and-Prompts/main";
  it("抓标题+代码块 prompt,封面从 case 号派生", () => {
    const md = `### Case 12: [赛博城市](https://x.com/a) (by [@u](https://x.com/u))\n\n**Prompt:**\n\`\`\`\na neon cyberpunk city at night\n\`\`\`\n`;
    const r = parseEvoLinkAI(md, base);
    expect(r).toHaveLength(1);
    expect(r[0].title).toBe("赛博城市");
    expect(r[0].prompt).toBe("a neon cyberpunk city at night");
    expect(r[0].mediaUrl).toBe(`${base}/images/poster_case12/output.jpg`);
    expect(r[0].mediaType).toBe("image");
  });
  it("优先用 block 内的 img src", () => {
    const md = `### Case 3: [T](https://x.com/a)\n<img src="${base}/images/poster_case3/output.jpg" width="400">\n**Prompt:**\n\`\`\`\nhello\n\`\`\`\n`;
    expect(parseEvoLinkAI(md, base)[0].mediaUrl).toContain("poster_case3");
  });
  it("缺 prompt 的 block 跳过", () => {
    expect(parseEvoLinkAI("### Case 9: [无提示](https://x.com/a)\n只有标题\n", base)).toHaveLength(0);
  });
});

describe("parseImgEdify", () => {
  it("抓 **Prompt Text:** 行内码 + cdn 封面", () => {
    const md = `### 人物肖像\n- **Prompt Text:** \`a portrait of a woman\`\n<img src="https://cdn.imgedify.com/imgedify/images/x.jpeg" height="400">\n`;
    const r = parseImgEdify(md);
    expect(r).toHaveLength(1);
    expect(r[0].prompt).toBe("a portrait of a woman");
    expect(r[0].mediaUrl).toContain("cdn.imgedify.com");
  });
  it("缺封面跳过", () => {
    expect(parseImgEdify("### T\n- **Prompt Text:** `x`\n")).toHaveLength(0);
  });
});

describe("parseYouMind", () => {
  it("抓 No.N 标题 + #### Prompt 代码块 + cms 封面", () => {
    const md = `### No. 5: 水彩风\n\n#### 📖 Description\n\nsome desc\n\n#### 📝 Prompt\n\n\`\`\`\nwatercolor village morning\n\`\`\`\n\n#### 🖼️ Generated Images\n\n<img src="https://cms-assets.youmind.com/media/abc.jpg" width="700">\n`;
    const r = parseYouMind(md);
    expect(r).toHaveLength(1);
    expect(r[0].title).toBe("水彩风");
    expect(r[0].prompt).toBe("watercolor village morning");
    expect(r[0].mediaUrl).toContain("cms-assets.youmind.com");
  });
});

describe("parseSeedance2", () => {
  const md = `## 🎬 All Prompts\n\n### Artificial Sun Interior\n\n![English](https://x/badge)\n\n> A cinematic video prompt.\n\n#### 📝 Prompt\n\n\`\`\`\nThe camera dives through an artificial sun.\n\`\`\`\n\n<img src="https://pbs.twimg.com/amplify_video_thumb/123/img/abc.jpg" width="600" alt="t">\n\n**[🎬 Watch Video →](https://youmind.com/seedance-2-0-prompts?id=6441)**\n`;
  it("解析标题+Prompt代码块+缩略图", () => {
    const r = parseSeedance2(md);
    expect(r).toHaveLength(1);
    expect(r[0].title).toBe("Artificial Sun Interior");
    expect(r[0].prompt).toContain("camera dives through an artificial sun");
    expect(r[0].mediaUrl).toContain("pbs.twimg.com");
    expect(r[0].mediaType).toBe("image");
  });
  it("无 Prompt 代码块的标题(目录/介绍)跳过", () => {
    expect(parseSeedance2("### What is Seedance 2.0?\n\nsome intro text\n")).toHaveLength(0);
  });
});

describe("parseFreestylefly", () => {
  const base = "https://raw.githubusercontent.com/freestylefly/awesome-gpt-image-2/main";
  it("解析 data/cases.json,解析 GitHub raw 图片并保留署名/来源链接", () => {
    const json = JSON.stringify({
      cases: [
        {
          id: 550,
          title: "动漫动作短片设定分镜板",
          image: "/images/case550.jpg",
          sourceLabel: "@Strength04_X",
          sourceUrl: "https://x.com/Strength04_X/status/2093726038400585925",
          prompt: "Create a single vertical anime animation development board.",
          githubUrl: "https://github.com/freestylefly/awesome-gpt-image-2/blob/main/docs/gallery.md#case-550",
        },
        {
          id: 338,
          title: "《赤壁怀古》长卷图",
          image: "/images/case338.png",
          sourceLabel: "苍何原创实测",
          sourceUrl: "",
          prompt: "帮我生成一张《赤壁怀古》的长卷图",
          githubUrl: "https://github.com/freestylefly/awesome-gpt-image-2/blob/main/docs/gallery-part-2.md#case-338",
        },
        { id: 999, title: "缺图跳过", image: "", prompt: "no image" },
      ],
    });
    const r = parseFreestylefly(json, base);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({
      title: "动漫动作短片设定分镜板",
      prompt: "Create a single vertical anime animation development board.",
      mediaUrl: `${base}/data/images/case550.jpg`,
      mediaType: "image",
      sourceLabel: "@Strength04_X",
      sourceUrl: "https://x.com/Strength04_X/status/2093726038400585925",
      upstreamId: "550",
    });
    expect(r[1].mediaUrl).toBe(`${base}/data/images/case338.png`);
    expect(r[1].sourceUrl).toBe("https://github.com/freestylefly/awesome-gpt-image-2/blob/main/docs/gallery-part-2.md#case-338");
  });
  it("非法 JSON 返回空数组", () => {
    expect(parseFreestylefly("{not-json", base)).toEqual([]);
  });
});

describe("parsePicoTrex", () => {
  const base = "https://raw.githubusercontent.com/PicoTrex/Awesome-Nano-Banana-images/main";
  it("解析中文章节与 **提示词:**,优先 output 图并区分 pro_case/case id", () => {
    const md = `
### 例 1: [浮世绘闪卡](https://x.com/MANISH1027512/status/1992529793519120763)（by [@MANISH1027512](https://x.com/MANISH1027512)）

| <img src="images/pro_case1/output.jpg" width="300" alt="输出结果"> |

**提示词:**

\`\`\`
一张日式浮世绘风格的收藏级集换式卡牌设计。
\`\`\`

### 例 1: [创建Line印章图片](https://x.com/emakiscroll/status/1969959850676253016)（by [@emakiscroll](https://x.com/emakiscroll)）

| <img src="images/case108/input1.jpg" width="200"> <img src="images/case108/input2.jpg" width="200"> | <img src="images/case108/output.jpg" width="300"> |

**提示词:**

\`\`\`
角色表、面部表情、喜悦、愤怒
\`\`\`

### 例69：[模型全息投影](https://x.com/UNIBRACITY/status/1966122746288681461)（by [@UNIBRACITY](https://x.com/UNIBRACITY)）

| <img src="images/case69/output.png" width="300"> |

**提示词:**

\`\`\`
超逼真的产品照片。
\`\`\`
`;
    const r = parsePicoTrex(md, base);
    expect(r).toHaveLength(3);
    expect(r[0]).toEqual({
      title: "浮世绘闪卡",
      prompt: "一张日式浮世绘风格的收藏级集换式卡牌设计。",
      mediaUrl: `${base}/images/pro_case1/output.jpg`,
      mediaType: "image",
      sourceLabel: "@MANISH1027512",
      sourceUrl: "https://x.com/MANISH1027512/status/1992529793519120763",
      upstreamId: "pro_case1",
    });
    expect(r[1].mediaUrl).toBe(`${base}/images/case108/output.jpg`);
    expect(r[1].upstreamId).toBe("case108");
    expect(r[2].title).toBe("模型全息投影");
    expect(r[2].upstreamId).toBe("case69");
  });
});

describe("parseLearnPromptSeedance", () => {
  it("解析 Seedance cases.json,剥离 Prompt 前缀并保留创作者与海报", () => {
    const json = JSON.stringify({
      cases: [
        {
          slug: "seedance-2-5-trex-egg",
          title: "暴雨中霸王龙把蛋交给挪亚",
          titleEn: "In the storm, a T. rex gives its egg to Noah",
          promptFull: "Prompt :\n\nPhotorealistic epic biblical film.",
          creator: "@Viniai_",
          sourceUrl: "https://x.com/Viniai_/status/2126281185588555807",
          posterUrl: "https://media.goodcase.ai/cases/e6054ee8b421.jpg",
          mediaType: "video",
        },
        {
          slug: "missing-poster",
          title: "无海报跳过",
          promptFull: "A video without poster.",
          posterUrl: "",
        },
      ],
    });
    const r = parseLearnPromptSeedance(json);
    expect(r).toHaveLength(1);
    expect(r[0]).toEqual({
      title: "暴雨中霸王龙把蛋交给挪亚",
      titleEn: "In the storm, a T. rex gives its egg to Noah",
      prompt: "Photorealistic epic biblical film.",
      mediaUrl: "https://media.goodcase.ai/cases/e6054ee8b421.jpg",
      mediaType: "image",
      sourceLabel: "@Viniai_",
      sourceUrl: "https://x.com/Viniai_/status/2126281185588555807",
      upstreamId: "seedance-2-5-trex-egg",
    });
  });
});

describe("PROMPT_SOURCES & collectSourcePrompts", () => {
  it("登记新增三源许可证且 EvoLinkAI 指向规范仓库", () => {
    const byId = new Map(PROMPT_SOURCES.map((s) => [s.id, s]));
    expect(byId.get("evolink-gpt-image-2")?.sourceUrl).toBe("https://github.com/Evolink-AI/awesome-gpt-image-2-API-Prompts");
    expect(byId.get("freestylefly-gpt-image-2")?.license).toBe("MIT");
    expect(byId.get("picotrex-nano-banana")?.license).toBe("Apache-2.0");
    expect(byId.get("learnprompt-seedance")?.license).toBe("MIT");
    expect(BLOCKED_UPSTREAM_PROMPT_IDS).toBeInstanceOf(Set);
  });

  it("统一边界按 id / handle / sourceUrl 下架并执行 cap 与原文 sourceUrl 保留", () => {
    const source = PROMPT_SOURCES.find((s) => s.id === "freestylefly-gpt-image-2")!;
    const json = JSON.stringify({
      cases: [
        { id: 1, title: "ByIdBlocked", image: "/images/1.jpg", sourceLabel: "@a", sourceUrl: "https://x.com/a/1", prompt: "prompt one" },
        { id: 2, title: "ByHandleBlocked", image: "/images/2.jpg", sourceLabel: "@banned", sourceUrl: "https://x.com/banned/2", prompt: "prompt two" },
        { id: 3, title: "ByUrlBlocked", image: "/images/3.jpg", sourceLabel: "@c", sourceUrl: "https://x.com/c/blocked", prompt: "prompt three" },
        { id: 4, title: "Allowed 1", image: "/images/4.jpg", sourceLabel: "@ok", sourceUrl: "https://x.com/ok/4", prompt: "prompt four" },
        { id: 5, title: "Allowed 2", image: "/images/5.jpg", sourceLabel: "@ok2", sourceUrl: "", prompt: "prompt five" },
      ],
    });
    const blocked = new Set([
      "freestylefly-gpt-image-2-1",
      "freestylefly-gpt-image-2:@banned",
      "https://x.com/c/blocked",
    ]);
    const collected = collectSourcePrompts(source, json, new Set(), 0, 1, blocked);
    expect(collected).toHaveLength(1);
    expect(collected[0].id).toBe("freestylefly-gpt-image-2-4");
    expect(collected[0].sourceLabel).toBe("@ok");
    expect(collected[0].sourceUrl).toBe("https://x.com/ok/4");

    const allAllowed = collectSourcePrompts(source, json, new Set(), 0, 10, blocked);
    expect(allAllowed).toHaveLength(2);
    expect(allAllowed[1].sourceUrl).toBe(source.sourceUrl);
  });

  it("拒绝 javascript:/data: 链接,保留 http:// 绝对图地址,跳过非法 JSON 项并按 id 去重", () => {
    const base = "https://raw.githubusercontent.com/freestylefly/awesome-gpt-image-2/main";
    const json = JSON.stringify({
      cases: [
        null,
        42,
        [],
        {
          id: 10,
          title: "HttpImage",
          image: "http://cdn.example.com/10.jpg",
          sourceUrl: "javascript:alert(1)",
          githubUrl: "data:text/html,<script>",
          prompt: "first distinct prompt",
        },
        {
          id: 10,
          title: "DupId",
          image: "/images/10-dup.jpg",
          sourceUrl: "https://x.com/ok/10-dup",
          prompt: "second distinct prompt with duplicate id",
        },
        {
          id: 11,
          title: "BadImgScheme",
          image: "javascript:alert(2)",
          prompt: "should be skipped",
        },
      ],
    });
    const parsed = parseFreestylefly(json, base);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].mediaUrl).toBe("http://cdn.example.com/10.jpg");
    expect(parsed[0].sourceUrl).toBeUndefined();

    const source = PROMPT_SOURCES.find((s) => s.id === "freestylefly-gpt-image-2")!;
    const collected = collectSourcePrompts(source, json, new Set());
    expect(collected).toHaveLength(1);
    expect(collected[0].id).toBe("freestylefly-gpt-image-2-10");
    expect(collected[0].sourceUrl).toBe(source.sourceUrl);

    const maliciousSource = {
      ...source,
      parse: () => [{ title: "XSS", prompt: "safe prompt", mediaUrl: "https://x.com/a.jpg", mediaType: "image" as const, sourceUrl: "data:text/html,hi" }],
    };
    expect(collectSourcePrompts(maliciousSource, "", new Set())[0].sourceUrl).toBe(source.sourceUrl);
  });
});
