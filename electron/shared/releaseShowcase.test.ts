import { describe, expect, it } from "vitest";
import sample from "../../docs/release-notes/v0.25.1.showcase.json";
import {
  localizedAsset, publishedShowcase, releaseShowcaseSchema, showcaseFromVersionNotes,
} from "./releaseShowcase";
import { resolveWhatsNewReleases, showcaseForRelease, withReleaseShowcase, type VersionNotes } from "./updateReminder";

const valid = { ...sample, preview: undefined };
const legacy: VersionNotes = {
  version: "0.24.0", platforms: ["darwin"],
  zh: { title: "旧版", groups: [{ heading: null, items: ["修复导出"] }], hiddenGroups: 2, telemetryFixes: ["字幕"] },
  en: { title: "Before", groups: [], hiddenGroups: 0, telemetryFixes: ["Captions"] },
};

describe("release showcase contract", () => {
  it("resolves each screenshot in its own locale and keeps previews out of production", () => {
    const preview = releaseShowcaseSchema.parse({ ...sample, preview: true });
    expect(localizedAsset("v0.24.0/{locale}/canvas-shell.png", "zh")).toBe("v0.24.0/zh-CN/canvas-shell.png");
    expect(localizedAsset("v0.24.0/{locale}/canvas-shell.png", "en")).toBe("v0.24.0/en/canvas-shell.png");
    expect(publishedShowcase(preview, preview.version)).toBeUndefined();
    expect(publishedShowcase(valid, "0.25.0")).toBeUndefined();
    expect(publishedShowcase(valid, valid.version)?.hero).toEqual(valid.hero);
  });

  it.each([
    { highlights: sample.highlights.slice(0, 1) },
    { highlights: [...sample.highlights, ...sample.highlights, ...sample.highlights] },
    { hero: { ...sample.hero, en: undefined } },
    { hero: { ...sample.hero, zh: { ...sample.hero.zh, badge: "  " } } },
    { telemetryFixes: { zh: ["修复"], en: [] } },
    { improvements: { zh: [{ heading: "画布", items: ["剪辑"] }], en: [] } },
    { releasedAt: "2026-02-30" },
  ])("rejects incomplete releases", (change) => {
    expect(releaseShowcaseSchema.safeParse({ ...sample, ...change }).success).toBe(false);
  });

  it.each(["javascript:alert(1)", "http://nomiaqm.com/", "https://nomiaqm.com@other.com", "file:///tmp", "blob:https://nomiaqm.com/id", "https://github.com/elsewhere"])(
    "rejects unsafe action %s", (target) => {
      const action = { kind: "open-url", target, label: sample.hero.media.alt };
      expect(publishedShowcase({ ...valid, hero: { ...valid.hero, action } }, valid.version)).toBeUndefined();
    },
  );

  it("adapts legacy versions without placeholder assets or mutating their digest", () => {
    const view = showcaseFromVersionNotes(legacy);
    expect(view.hero.media).toBeUndefined();
    expect(view.highlights).toEqual([]);
    expect(view.hero.en.headline).toBe(legacy.en.title);
    expect(view.improvements.zh).toEqual(legacy.zh.groups);
    expect(view.hiddenGroups?.zh).toBe(2);
    expect(view.telemetryFixes.en).toEqual(["Captions"]);
    expect(showcaseForRelease("1.0.0", []).hero.zh.headline).toBe("");
  });

  it("merges skipped versions once, keeps platform filters, and can use metadata without Atom", () => {
    const current = { ...legacy, version: valid.version };
    const notes = withReleaseShowcase([current, legacy], valid.version, valid);
    expect(notes[0].platforms).toEqual(["darwin"]);
    expect(notes[0].zh.title).toEqual(valid.hero.zh.headline);
    const view = showcaseForRelease(valid.version, JSON.parse(JSON.stringify(notes)));
    expect(view.hero).toEqual(valid.hero);
    expect(view.improvements.zh).toEqual([...valid.improvements.zh, ...legacy.zh.groups]);
    expect(view.telemetryFixes.en).toEqual([...new Set([...valid.telemetryFixes.en, "Captions"])]);
    expect(withReleaseShowcase([], valid.version, valid)[0].showcase?.version).toBe(valid.version);
    expect(withReleaseShowcase([current], valid.version, { ...valid, preview: true })).toEqual([current]);
  });

  it("preserves pending telemetryFixes when upgrading a legacy version to a bundled showcase with empty telemetryFixes", () => {
    const emptyFixesShowcase = { ...valid, telemetryFixes: { zh: [], en: [] } };
    const current: VersionNotes = {
      version: valid.version,
      platforms: null,
      zh: { title: "旧摘要", groups: [], hiddenGroups: 0, telemetryFixes: ["切换设置页时保持窗口高度"] },
      en: { title: "Legacy", groups: [], hiddenGroups: 0, telemetryFixes: ["Keep the window height stable"] },
    };
    const bundled: VersionNotes = withReleaseShowcase([], valid.version, emptyFixesShowcase)[0];
    const attached = withReleaseShowcase([current, legacy], valid.version, emptyFixesShowcase);
    expect(attached[0].showcase?.telemetryFixes).toEqual({
      zh: ["切换设置页时保持窗口高度"],
      en: ["Keep the window height stable"],
    });
    expect(attached[0].zh.telemetryFixes).toEqual(["切换设置页时保持窗口高度"]);
    expect(attached[0].en.telemetryFixes).toEqual(["Keep the window height stable"]);
    expect(attached.some((entry) => entry.version === legacy.version)).toBe(true);

    const resolved = resolveWhatsNewReleases(valid.version, [current, legacy], bundled);
    const view = showcaseForRelease(valid.version, resolved);
    expect(view.telemetryFixes.zh).toEqual(["切换设置页时保持窗口高度", "字幕"]);
    expect(view.telemetryFixes.en).toEqual(["Keep the window height stable", "Captions"]);
    expect(resolved.some((entry) => entry.version === legacy.version)).toBe(true);
  });
});
