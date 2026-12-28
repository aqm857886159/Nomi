import { collectInputAspectRatios } from "../../../../electron/shared/canvas/videoAspectSeed";
import { describe, it, expect } from "vitest";
import { commonRatioSortKey, isAspectInputEdgeMode, readNodeAspectRatio } from "./aspectRatio";
import { preferredVideoAspect } from "../../../../electron/shared/aspectRatioValue";
import { readAspect } from "../../generation/list/generationListMediaFacts";
import { ASPECT_RATIO_META_KEYS, normalizeAspectRatioToWH, parseAspectRatioValue } from "../../../../electron/shared/aspectRatioValue";
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode } from "../model/generationCanvasTypes";

describe("parseAspectRatioValue", () => {
  it("解析标准 W:H 比例", () => {
    expect(parseAspectRatioValue("16:9")).toBeCloseTo(16 / 9);
    expect(parseAspectRatioValue("9:16")).toBeCloseTo(9 / 16);
    expect(parseAspectRatioValue("1:1")).toBe(1);
    expect(parseAspectRatioValue("21:9")).toBeCloseTo(21 / 9);
    expect(parseAspectRatioValue("4:3")).toBeCloseTo(4 / 3);
  });

  it("支持中文冒号与首尾空格", () => {
    expect(parseAspectRatioValue(" 16：9 ")).toBeCloseTo(16 / 9);
  });

  // ComfyUI 工作流的比例枚举常带说明后缀。尾部锚死会把整条判成非比例，卡片就不跟着改尺寸。
  it("带说明后缀的枚举标签同样认（ComfyUI 常见写法）", () => {
    expect(parseAspectRatioValue("16:9 (宽屏)")).toBeCloseTo(16 / 9);
    expect(parseAspectRatioValue("4:3（标准）")).toBeCloseTo(4 / 3);
    expect(parseAspectRatioValue("9:16 (portrait)")).toBeCloseTo(9 / 16);
  });

  it("非比例值返回 null", () => {
    for (const v of ["adaptive", "auto", "2K", "4K", "basic", "high", "", "16:", ":9", "0:1", "16:0"]) {
      expect(parseAspectRatioValue(v)).toBeNull();
    }
  });

  it("非字符串返回 null", () => {
    expect(parseAspectRatioValue(undefined)).toBeNull();
    expect(parseAspectRatioValue(16 / 9)).toBeNull();
    expect(parseAspectRatioValue(null)).toBeNull();
  });
});

// 回归（2026-06-27 用户报「尺寸显示成 440」）：像素尺寸串绝不能被当成比例。
// AgentPlanCard 的「比例」chip 用这个判定——返回 null 就不显示比例 chip，不会把 448x1024 误标成「比例」。
describe("normalizeAspectRatioToWH — 像素串绝不当比例（440 误显回归）", () => {
  it("真比例（含 named bucket）→ 规范化 W:H", () => {
    expect(normalizeAspectRatioToWH("16:9")).toBe("16:9");
    expect(normalizeAspectRatioToWH(" 9：16 ")).toBe("9：16");
    expect(normalizeAspectRatioToWH("landscape_16_9")).toBe("16:9");
  });

  // 写进 meta.aspect_ratio 的必须是裸 W:H：带着标签存下去，别处按字面量比对就对不上了。
  it("带说明后缀 → 只剥掉后缀，冒号字面量不动", () => {
    expect(normalizeAspectRatioToWH("16:9 (宽屏)")).toBe("16:9");
    expect(normalizeAspectRatioToWH("4:3（标准）")).toBe("4:3");
    expect(normalizeAspectRatioToWH("9：16 (竖屏)")).toBe("9：16");
  });

  it("像素尺寸串 / 非比例值 → null（不显示为比例）", () => {
    for (const v of ["448x1024", "720x1280", "1024*1024", "2048x2048", "2K", "auto", "", 448]) {
      expect(normalizeAspectRatioToWH(v as unknown)).toBeNull();
    }
  });
});

function nodeWithMeta(meta: Record<string, unknown>): GenerationCanvasNode {
  return { id: "n1", kind: "image", meta } as unknown as GenerationCanvasNode;
}

describe("readNodeAspectRatio", () => {
  it("从 aspect_ratio 读", () => {
    expect(readNodeAspectRatio(nodeWithMeta({ aspect_ratio: "9:16" }))).toBeCloseTo(9 / 16);
  });

  it("回退到 size key（imagen4/qwen）", () => {
    expect(readNodeAspectRatio(nodeWithMeta({ size: "4:3" }))).toBeCloseTo(4 / 3);
  });

  it("跳过非比例的 size 值，继续找其他 key", () => {
    expect(readNodeAspectRatio(nodeWithMeta({ size: "2K", ratio: "1:1" }))).toBe(1);
  });

  it("无比例参数返回 null", () => {
    expect(readNodeAspectRatio(nodeWithMeta({ resolution: "1080p" }))).toBeNull();
    expect(readNodeAspectRatio(nodeWithMeta({}))).toBeNull();
  });
});

// 2026-10-24：列表 / 指向元素 / 付费卡摘要上印的比例（readAspect）以前只认 aspect_ratio，比例放在 size / ratio 上的模型
// （Seedance 一类）卡上就漏印了。现在两边读同一个值（nodeAspectRatioValue）；这里按承载键逐个钉，新加一个键两边一起跟。
describe("节点比例只有一个读法：印出来的字和画布节点形状读的是同一个值", () => {
  it.each(ASPECT_RATIO_META_KEYS.map((key) => [key]))("比例放在 %s 上：两边都读得到、是同一个比例", (key) => {
    const node = nodeWithMeta({ [key]: "9:16" });
    expect(readNodeAspectRatio(node)).toBeCloseTo(9 / 16);
    expect(readAspect(node)).toBe("9:16");
  });

  it("具名档印成它的比例；不是比例的值两边都读不出", () => {
    expect(readAspect(nodeWithMeta({ image_size: "landscape_16_9" }))).toBe("16:9");
    expect(readNodeAspectRatio(nodeWithMeta({ image_size: "landscape_16_9" }))).toBeCloseTo(16 / 9);
    for (const meta of [{ size: "2K" }, { size: "2048x2048" }, { aspect_ratio: "auto" }, {}]) {
      expect(readAspect(nodeWithMeta(meta)), JSON.stringify(meta)).toBeNull();
      expect(readNodeAspectRatio(nodeWithMeta(meta)), JSON.stringify(meta)).toBeNull();
    }
    expect(readAspect(nodeWithMeta({ size: "2K", ratio: "1:1" }))).toBe("1:1");
  });
});

describe("preferredVideoAspect（2026-07-17：视频首选 16:9，输入全竖才 9:16）", () => {
  it("无输入 → 16:9", () => {
    expect(preferredVideoAspect([])).toBe("16:9");
  });
  it("输入全竖 → 9:16", () => {
    expect(preferredVideoAspect([0.5625, 0.75])).toBe("9:16");
  });
  it("混合（有横有竖）→ 16:9", () => {
    expect(preferredVideoAspect([0.5625, 1.777])).toBe("16:9");
  });
  it("全横 → 16:9；方图（=1）不算竖 → 16:9", () => {
    expect(preferredVideoAspect([1.777])).toBe("16:9");
    expect(preferredVideoAspect([1])).toBe("16:9");
  });
});

describe("commonRatioSortKey（常用比例排最前）", () => {
  const sort = (items: Array<{ v: string; l: string }>) =>
    [...items].sort((a, b) => commonRatioSortKey(a.v, a.l) - commonRatioSortKey(b.v, b.l)).map((x) => x.l);
  it("16:9 领头、9:16 次之；auto 恒最前；未知殿后", () => {
    const items = [
      { v: "2:3", l: "2:3" },
      { v: "adaptive", l: "adaptive" },
      { v: "9:16", l: "9:16" },
      { v: "weird", l: "weird" },
      { v: "16:9", l: "16:9" },
    ];
    expect(sort(items)).toEqual(["adaptive", "16:9", "9:16", "2:3", "weird"]);
  });
  it("像素值靠 label 归一参与排序（value=1024x1024 label=1:1）", () => {
    const items = [
      { v: "1536x1024", l: "3:2" },
      { v: "1024x1024", l: "1:1" },
      { v: "1024x1536", l: "9:16" },
    ];
    expect(sort(items)).toEqual(["9:16", "1:1", "3:2"]);
  });
});

// 比例规则「看哪些输入」只有一个判据：采集上游比例（collectInputAspectRatios）和连线时要不要重算（store/canvasConnectDerivations）
// 都问 isAspectInputEdgeMode。两边不许各列一张清单——这里逐个边语义核它们数的是同一批。
describe("isAspectInputEdgeMode（比例规则会数的输入边：首帧 / 尾帧 / 参考）", () => {
  const MODES: ReadonlyArray<GenerationCanvasEdgeMode | undefined> = [
    "reference", "first_frame", "last_frame", "style_ref", "character_ref", "composition_ref", undefined,
  ];
  const src = { id: "src", kind: "image", meta: { aspect_ratio: "9:16" } } as unknown as GenerationCanvasNode;
  const dst = { id: "dst", kind: "video", meta: {} } as unknown as GenerationCanvasNode;

  it.each(MODES.map((mode) => [mode ?? "(没有 mode)", mode] as const))("边语义 %s：collectInputAspectRatios 数它 ⟺ isAspectInputEdgeMode 认它", (_label, mode) => {
    const edge = { id: "e", source: "src", target: "dst", ...(mode ? { mode } : {}) } as GenerationCanvasEdge;
    expect(collectInputAspectRatios("dst", [edge], [src, dst]).length === 1).toBe(isAspectInputEdgeMode(mode));
  });

  it("认的恰好是首帧 / 尾帧 / 参考；角色参考、风格参考、构图参考、没有 mode 都不认", () => {
    expect(MODES.filter((mode) => isAspectInputEdgeMode(mode))).toEqual(["reference", "first_frame", "last_frame"]);
  });
});
