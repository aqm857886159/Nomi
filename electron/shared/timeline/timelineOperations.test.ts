import { describe, expect, it } from "vitest";
import { IN_APP_TIMELINE_OPERATIONS, refusalText, TIMELINE_REFUSAL_CODES } from "./timelineOperations";
import { TIMELINE_TOOLS } from "./timelineTools";

/** 拒收那句话的后半句：下一步怎么办。 */
const nextStep = (code: string, ...facts: unknown[]) => (refusalText as (code: string, fact: string, ...facts: unknown[]) => string)(code, "Fact", ...facts).slice("Fact. Next: ".length);
/** 有几句按数字分成几种说法：每一种都要看到。 */
const everyStep = (code: string) => [["id", { length: 2, total: 1, from: 9 }], ["id", { length: 1, total: 2, from: 0 }], [1, 2], [undefined, {}]].map((facts) => nextStep(code, ...facts)).join("\n");

describe("做不成时叫模型怎么办", () => {
  it.each([
    ["place_occupied", [90], "put it at frame 90, write layer 1 to play both, or shorten or remove that sound first"],
    ["replace_kind_mismatch", ["clip-b"], "use a source of the same kind, or remove clip-b and add this one"],
    // 整条素材 90 帧，这一段 120 帧。从头放还差 30 帧；从第 40 帧放只剩 50 帧；写到了素材外面，就从头放。
    ["replace_too_short", ["clip-b", { length: 120, total: 90, from: 0 }], "pick a longer source, or first shorten clip-b to 90 frames"],
    ["replace_too_short", ["clip-b", { length: 120, total: 90, from: 40 }], "pick a longer source, or first shorten clip-b to 50 frames"],
    ["replace_too_short", ["clip-b", { length: 120, total: 90, from: 400 }], "pick a longer source, or first shorten clip-b to 90 frames and write sourceStartFrame 0"],
    ["replace_too_short", ["clip-b", { length: 120, total: 300, from: 200 }], "write sourceStartFrame 180 or lower"],
    ["transition_non_visual", [], "use two pictures; sound fades in and out on its own clip"],
    ["clips_overlap", [], "move, shorten or remove one of the two"],
    ["text_layout_invalid", [], "write x and y from 0 to 1, and scale or fontFamily within their limits"],
    ["position_needs_picture", [30], "write startFrame 30 instead of beforeClipId"],
    ["before_needs_picture", [], "name a picture as beforeClipId"],
  ])("%s %j", (code, facts, step) => {
    expect(nextStep(code, ...facts)).toBe(step);
  });

  // 同一句话几个工具和外部客户端都会看到，点了其中一个的名字，另外几个就照着做不了。
  it("哪一句都不点工具名", () => {
    expect(TIMELINE_REFUSAL_CODES.length).toBeGreaterThan(40);
    for (const code of TIMELINE_REFUSAL_CODES) expect(everyStep(code), code).not.toMatch(/[a-z]_[a-z]/);
  });

  it("点到的字段，会触发它的那种操作真的有，会用到它的每个工具也填得了", () => {
    const fieldsOf = (schema: unknown, out = new Set<string>()): Set<string> => {
      const node = schema as { _zod?: { def?: { innerType?: unknown; element?: unknown; options?: unknown[]; in?: unknown } }; shape?: Record<string, unknown> } | undefined;
      if (!node?._zod?.def) return out;
      for (const [name, field] of Object.entries(node.shape ?? {})) { out.add(name); fieldsOf(field, out); }
      const def = node._zod.def;
      for (const inner of [def.innerType, def.element, def.in, ...(def.options ?? [])]) fieldsOf(inner, out);
      return out;
    };
    const cannot: string[] = [];
    for (const [kind, { forms, refusals, tools }] of Object.entries(IN_APP_TIMELINE_OPERATIONS)) {
      const fields = fieldsOf(undefined);
      forms.forEach((form) => fieldsOf(form, fields));
      const writable = [[kind, fields], ...tools.map((name) => [name, fieldsOf(TIMELINE_TOOLS[name].schema)])] as [string, Set<string>][];
      for (const code of Object.keys(refusals)) {
        const named = everyStep(code).match(/\b[a-z]+[A-Z]\w*/g) ?? [];
        for (const [name, has] of writable) if (named.some((field) => !has.has(field))) cannot.push(`${name} ${code}`);
      }
    }
    // add_clips 只往后接或给起点，从来不写「插在谁前面」，这一句它碰不到。
    expect(cannot).toEqual(["add_clips before_needs_picture"]);
  });
});
