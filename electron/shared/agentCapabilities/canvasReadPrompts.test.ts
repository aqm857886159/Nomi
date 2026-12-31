import { describe, expect, it } from "vitest";

import { projectCanvasRead } from "./canvasRead";
import { MAX_CANVAS_PROMPT_CHARACTERS, projectCanvasForAgent } from "./canvasReadCompact";

// 一场戏拆成九镜，提示词开头是同一套人物和画风，台词写在后半截。
const LOOK = `@[asset:${encodeURIComponent("nomi-local://asset/p1/assets/generated/hero-front-view.png")}] 晴朗的海边小站，穿黄雨衣的女孩和灰色小狗，手绘水彩质感，柔和逆光，三十五毫米镜头，画面干净，`;
const LINES = ["末班车走了吗", "它说还有一班", "那我们等等看", "你带伞了没有", "伞在你手上", "风把帽子吹跑了", "小狗追上去了", "车灯亮了", "上车吧"];
const shot = (index: number) => ({
  id: `shot-${index + 1}`, kind: "video", title: `镜头 ${index + 1}`, position: { x: index * 10, y: 0 },
  prompt: `${LOOK}动作${index + 1}：女孩${"慢慢转过身，".repeat(12)}她说：「${LINES[index]}」`,
  result: { id: `take-${index + 1}`, url: `nomi-local://asset/p1/assets/take-${index + 1}.mp4` },
});
const canvas = (options: { selected?: string[]; extra?: Record<string, unknown>[] } = {}) =>
  projectCanvasRead({ nodes: [...LINES.map((_, index) => shot(index)), ...(options.extra ?? [])], edges: [], selectedNodeIds: options.selected ?? [] });
const rowsOf = (text: string) => text.split("\n").filter((line) => line.startsWith("- "));
const promptOf = (row: string) => /\| prompt: ([^|]*)/.exec(row)?.[1]?.trim() ?? "";

describe("看画布：同一场戏的九张卡分得开，点名就给整句", () => {
  it("总表里相同的开头只写一次，九行提示词两两不同，素材地址不占那 60 字", () => {
    const rows = rowsOf(projectCanvasForAgent(canvas()).text);
    const prompts = rows.map(promptOf);
    expect(prompts).toHaveLength(9);
    expect(new Set(prompts).size).toBe(9);
    prompts.forEach((prompt, index) => expect(prompt).toContain(`动作${index + 1}：`));
    expect(prompts.filter((prompt) => prompt.includes("海边小站"))).toEqual([prompts[0]]);
    expect(prompts.join("")).not.toContain("asset:");
  });

  it("点名九张：每张整句原样，一句台词不落，也不带没点到的卡", () => {
    const wanted = LINES.map((_, index) => `shot-${index + 1}`);
    const other = { id: "other", kind: "image", title: "别的", prompt: "没点到的那张", position: { x: 0, y: 0 } };
    const { text } = projectCanvasForAgent(canvas({ extra: [other], selected: ["shot-2", "other"] }), wanted);
    LINES.forEach((_, index) => expect(text).toContain(shot(index).prompt));
    expect(rowsOf(text)).toHaveLength(9);
    expect(text).not.toContain("没点到的那张");
    expect(text.length).toBeLessThanOrEqual(MAX_CANVAS_PROMPT_CHARACTERS);
  });

  it("放不下的、画布上没有的都报编号；再点一次放不下的就拿得到", () => {
    const long = (index: number) => ({ id: `long-${index}`, kind: "text", title: `长 ${index}`, prompt: `${"写满一整段".repeat(900)}尾${index}`, position: { x: 0, y: 0 } });
    const result = canvas({ extra: [1, 2, 3, 4].map(long) });
    const { text } = projectCanvasForAgent(result, ["long-1", "long-2", "long-3", "long-4", "gone"]);
    expect(text.length).toBeLessThanOrEqual(MAX_CANVAS_PROMPT_CHARACTERS);
    expect(text).toContain("画布上没有这些编号: gone");
    const left = /这次没放下，再点名读一次: (.*)/.exec(text)![1].split(", ");
    expect(left.length).toBeGreaterThan(0);
    for (const index of [1, 2, 3, 4]) expect(text.includes(`尾${index}`)).toBe(!left.includes(`long-${index}`));
    expect(projectCanvasForAgent(result, left.slice(0, 1)).text).toContain(`尾${left[0].at(-1)}`);
  });

  it("点名读过的正文算读过，后面才改得了；没给全的只算读了一段", () => {
    const text = (id: string, body: string) => ({ id, kind: "text", title: id, prompt: body, position: { x: 0, y: 0 } });
    const result = canvas({ extra: [text("short", "第一场，雨夜。"), text("long", "写满一整段".repeat(2_000))] });
    const seen = (ids: string[]) => projectCanvasForAgent(result, ids).observed?.fields?.map((field) => [field.target[1], field.coverage]);
    expect(seen(["short", "shot-1"])).toEqual([["short", "full"]]);
    expect(seen(["long"])).toEqual([["long", "partial"]]);
  });

  it("开头碰巧相同一小截、提示词短、两张卡一字不差：照原样写，不省", () => {
    const card = (id: string, prompt: string) => ({ id, kind: "image", title: id, prompt, position: { x: 0, y: 0 } });
    const tail = "，".padEnd(70, "远处有灯");
    const nodes = [card("a", `雨夜，街口${tail}一`), card("b", `雨夜，车站${tail}二`), card("c", "雨夜，街口"), card("d", `同一句${tail}`), card("e", `同一句${tail}`)];
    const prompts = rowsOf(projectCanvasForAgent(projectCanvasRead({ nodes, edges: [] })).text).map(promptOf);
    expect(prompts.map((prompt) => prompt.startsWith("…"))).toEqual([false, false, false, false, false]);
    expect(prompts[2]).toBe("雨夜，街口");
    expect(prompts[3]).toBe(prompts[4]);
  });
});

describe("看画布：点名读时说得出用哪一档", () => {
  const card = (archetype: Record<string, unknown>) => canvas({ extra: [{ id: "tier", kind: "video", title: "档", prompt: "一句", position: { x: 0, y: 0 },
    meta: { modelKey: "doubao-seedance-2.0", modelVendor: "apimart", archetype } }] });
  const read = (archetype: Record<string, unknown>) => projectCanvasForAgent(card(archetype), ["tier"]).text;

  it("没人点过报默认档并说明；点过的只报那一档", () => {
    expect(read({ id: "seedance-2-apimart", modeId: "t2v" })).toContain("档: fast（默认档，卡上没点过）");
    const picked = read({ id: "seedance-2-apimart", modeId: "t2v", variantId: "mini" });
    expect(picked).toContain("档: mini");
    expect(picked).not.toContain("默认档");
  });
});
