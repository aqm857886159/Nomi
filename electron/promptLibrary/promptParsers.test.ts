import { describe, expect, it } from "vitest";
import { parseEvoLinkAI, parseImgEdify, parseYouMind, parseSeedance2, splitBlocks } from "./promptParsers";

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
