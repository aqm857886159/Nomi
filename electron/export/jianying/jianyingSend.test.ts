// 去剪映整条主进程链路：真 ffprobe / ffmpeg / capcut-cli compile，写进临时的假草稿文件夹。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const files = new Map<string, string>();
vi.mock("../../assets/localAssetFile", () => ({
  locateLocalAssets: async (urls: readonly unknown[]) => urls.map((url) => {
    const absolutePath = files.get(String(url));
    return absolutePath && fs.existsSync(absolutePath) ? { state: "present", absolutePath } : { state: "missing" };
  }),
}));
vi.mock("../../logging/logger", () => ({ logError: vi.fn(), logWarn: vi.fn() }));

import type { JianyingSendRequest } from "../../shared/contracts/jianyingTypes";
import { resolveFfmpegPath } from "../ffmpegRunner";
import { resolveFfprobePath } from "../mediaProbe";
import { assertDiskSpace, assertPublishable, capcutCompileRunner, claimDraftName, findJianying, recordOwned, removeRecordedLeftover, STAGING_PREFIX, type CompileRunner } from "./jianyingDraft";
import { cancelJianyingSend, sendToJianying } from "./jianyingSend";

const FPS = 30;
const NOW = new Date(2026, 11, 23, 14, 5);
let root: string;
let media: string;
let draftsDir: string;

const compile: CompileRunner = (input) =>
  capcutCompileRunner({
    execPath: process.execPath,
    cliPath: path.join(path.dirname(createRequire(import.meta.url).resolve("capcut-cli/package.json")), "dist/index.js"),
    ffprobePath: resolveFfprobePath(),
  })(input);

function make(name: string, args: string[]): string {
  const target = path.join(media, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  execFileSync(resolveFfmpegPath(), ["-loglevel", "error", "-y", ...args, target]);
  return target;
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-jianying-test-"));
  media = path.join(root, "素材 库");
  const video = (color: string, name: string): string =>
    make(name, ["-f", "lavfi", "-i", `color=c=${color}:s=640x360:r=30:d=4`, "-f", "lavfi", "-i", "sine=d=4", "-shortest", "-pix_fmt", "yuv420p"]);
  // 两个不同素材同名。
  files.set("nomi-local://a", video("red", "甲/clip.mp4"));
  files.set("nomi-local://b", video("blue", "乙/clip.mp4"));
  files.set("nomi-local://still", make("still.png", ["-f", "lavfi", "-i", "color=c=green:s=800x800", "-frames:v", "1"]));
  files.set("nomi-local://music", make("music.m4a", ["-f", "lavfi", "-i", "sine=d=12"]));
}, 60_000);

beforeEach(() => {
  draftsDir = path.join(fs.mkdtempSync(path.join(root, "home ")), "com.lveditor.draft");
  fs.mkdirSync(path.join(draftsDir, "别人的草稿"), { recursive: true });
  fs.writeFileSync(path.join(draftsDir, "root_meta_info.json"), "{\"keep\":true}");
  vi.stubEnv("NOMI_JIANYING_DRAFTS_DIR", draftsDir);
  vi.stubEnv("NOMI_SETTINGS_DIR", fs.mkdtempSync(path.join(root, "settings-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const clip = (id: string, assetId: string, startFrame: number, endFrame: number, extra: Record<string, unknown> = {}) =>
  ({ id, assetId, startFrame, endFrame, sourceStartFrame: 0, sourceEndFrame: endFrame - startFrame, ...extra });

function request(overrides: { video?: unknown[]; image?: unknown[]; transitions?: unknown[] } = {}): JianyingSendRequest {
  const video = overrides.video ?? [
    clip("v1", "a", 0, 60, { sourceStartFrame: 15 }),
    clip("v2", "b", 60, 120),
    // v3 复用素材 a；前面留 1 秒空隙。
    clip("v3", "a", 150, 210),
  ];
  const image = overrides.image ?? [clip("i1", "still", 210, 240)];
  return {
    projectId: "p1",
    title: "雨夜/追车: 终版",
    textLayers: [
      { id: "t1", row: 0, startFrame: 0, endFrame: 60, text: "第一句", box: { fontSizePx: 56, centerX: 960, centerY: 950, rotation: 0 }, color: "rgb(29, 29, 31)", backdrop: "rgba(248, 247, 243, 0.86)" },
    ],
    manifest: {
      version: 1,
      projectId: "p1",
      createdAt: NOW.toISOString(),
      timeline: {
        fps: FPS,
        durationFrames: 270,
        range: { startFrame: 0, endFrame: 270 },
        tracks: [
          { id: "image", type: "image", clips: image },
          { id: "video", type: "video", clips: video },
          { id: "audio", type: "audio", clips: [clip("m1", "music", 0, 270, { audio: { gainDb: -10.4576, muted: false, fadeInFrames: 15, fadeOutFrames: 30 } })] },
        ],
        transitions: overrides.transitions ?? [{ fromClipId: "v1", toClipId: "v2", type: "dissolve", durationFrames: 15 }],
      },
      profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute", width: 1920, height: 1080, fps: FPS, pixelFormat: "yuv420p", quality: "standard" },
      assets: Object.fromEntries(
        (["a", "b", "still", "music"] as const).map((id) => [
          id,
          { id, kind: id === "still" ? "image" : id === "music" ? "audio" : "video", url: `nomi-local://${id}` },
        ]),
      ),
    },
  };
}

type Segment = { material_id: string; volume: number; target_timerange: { start: number; duration: number }; source_timerange: { start: number } };
type Draft = {
  tracks: Array<{ type: string; segments: Segment[] }>;
  materials: { videos: Array<{ id: string; path: string }>; audios: Array<{ id: string; path: string }> };
};

const allFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? allFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
  );

const leftovers = (): string[] => fs.readdirSync(path.dirname(draftsDir)).filter((name) => name.startsWith(STAGING_PREFIX));
const newDrafts = (): string[] => fs.readdirSync(draftsDir).filter((name) => name !== "别人的草稿" && name !== "root_meta_info.json");

describe("sendToJianying", () => {
  it("writes one self-contained draft whose timing matches the timeline", async () => {
    const result = await sendToJianying(request(), { compile, now: NOW });
    expect(result).toMatchObject({ ok: true, draftName: "雨夜 追车 终版 12-23 1405" });
    if (!result.ok) return;
    const draftDir = path.join(fs.realpathSync(draftsDir), result.draftName);
    expect(newDrafts()).toEqual([result.draftName]);
    expect(leftovers()).toEqual([]);
    expect(fs.readFileSync(path.join(draftsDir, "root_meta_info.json"), "utf8")).toBe("{\"keep\":true}");

    for (const file of allFiles(draftDir).filter((name) => name.endsWith(".json"))) {
      expect(fs.readFileSync(file, "utf8")).not.toContain(STAGING_PREFIX);
    }
    const meta = JSON.parse(fs.readFileSync(path.join(draftDir, "draft_meta_info.json"), "utf8")) as { draft_fold_path: string };
    expect(meta.draft_fold_path).toBe(draftDir);

    const draft = JSON.parse(fs.readFileSync(path.join(draftDir, "draft_info.json"), "utf8")) as Draft;
    const materials = new Map([...draft.materials.videos, ...draft.materials.audios].map((m) => [m.id, m.path]));
    for (const target of materials.values()) {
      expect(target.startsWith(draftDir + path.sep)).toBe(true);
      expect(fs.existsSync(target)).toBe(true);
    }
    const [main] = draft.tracks.filter((track) => track.type === "video");
    const frames = (us: number): number => Math.round((us / 1_000_000) * FPS);
    // 主轨首尾相接：空隙和结尾都是黑场。
    expect(main.segments.map((s) => [frames(s.target_timerange.start), frames(s.target_timerange.duration)])).toEqual([
      [0, 60], [60, 60], [120, 30], [150, 60], [210, 30], [240, 30],
    ]);
    expect(frames(main.segments[0].source_timerange.start)).toBe(15);
    const names = main.segments.map((s) => path.basename(materials.get(s.material_id) ?? ""));
    // 复用的素材一份，同名的两个素材两份。
    expect(names[0]).toBe(names[3]);
    expect(names[0]).not.toBe(names[1]);
    expect(allFiles(path.join(draftDir, "assets")).filter((name) => name.endsWith(".mp4"))).toHaveLength(2);

    const [audio] = draft.tracks.filter((track) => track.type === "audio");
    expect(audio.segments[0].volume).toBeCloseTo(0.3, 3);
    expect(draft.tracks.filter((track) => track.type === "text")[0].segments).toHaveLength(1);
    expect(result.differences.map((d) => d.code).sort()).toEqual(["captionPlacement", "dissolve"]);
    expect(result.differences.find((d) => d.code === "dissolve")?.clipIds).toEqual(["v2"]);
  }, 60_000);

  it("writes a long caption so that JianYing wraps it by width", async () => {
    const input = request();
    input.textLayers[0].text = "门开着，地是湿的——她站了很久，才发现柜台后面那张收据。";
    const result = await sendToJianying(input, { compile, now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const file = path.join(fs.realpathSync(draftsDir), result.draftName, "draft_info.json");
    const [caption] = (JSON.parse(fs.readFileSync(file, "utf8")) as { materials: { texts: Array<Record<string, unknown> & { content: string }> } }).materials.texts;
    // 剪映专业版里实看过：只有这个组合会换行；写了 fixed_width 像素宽，反而一行到底。
    expect(caption).toMatchObject({ type: "text", force_apply_line_max_width: true, line_max_width: 0.82, fixed_width: -1 });
    expect(JSON.parse(caption.content).text).toBe(input.textLayers[0].text);
  }, 60_000);

  it("puts two captions of the same moment on two text tracks, the lower timeline row below", async () => {
    const input = request();
    const [first] = input.textLayers;
    // 先来的那条在上面一层：照时间轴的层排，不照谁先开始。
    input.textLayers = [{ ...first, row: 1 }, { ...first, id: "t2", row: 0, startFrame: 30, endFrame: 90, text: "第二句" }, { ...first, id: "t3", row: 0, startFrame: 90, endFrame: 120, text: "第三句" }];
    const result = await sendToJianying(input, { compile, now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const draft = JSON.parse(fs.readFileSync(path.join(fs.realpathSync(draftsDir), result.draftName, "draft_info.json"), "utf8")) as { materials: { texts: Array<{ id: string; content: string }> }; tracks: Array<{ type: string; segments: Array<{ material_id: string }> }> };
    const said = new Map(draft.materials.texts.map((text) => [text.id, (JSON.parse(text.content) as { text: string }).text]));
    expect(draft.tracks.filter((track) => track.type === "text").map((track) => track.segments.map((segment) => said.get(segment.material_id)))).toEqual([["第二句", "第三句"], ["第一句"]]);
  }, 60_000);

  it("never overwrites: a second run makes a second draft", async () => {
    await sendToJianying(request(), { compile, now: NOW });
    const second = await sendToJianying(request(), { compile, now: NOW });
    expect(second).toMatchObject({ ok: true, draftName: "雨夜 追车 终版 12-23 1405 2" });
    expect(newDrafts()).toHaveLength(2);
  }, 60_000);

  it("treats a broken link at the draft's name as taken and leaves it alone", async () => {
    const taken = path.join(draftsDir, "雨夜 追车 终版 12-23 1405");
    fs.symlinkSync(path.join(draftsDir, "nowhere"), taken, process.platform === "win32" ? "junction" : "dir");
    await expect(sendToJianying(request(), { compile, now: NOW })).resolves.toMatchObject({ ok: true, draftName: "雨夜 追车 终版 12-23 1405 2" });
    expect(fs.lstatSync(taken).isSymbolicLink()).toBe(true);
  }, 60_000);

  it("keeps what someone else put under the name while the draft was being written", async () => {
    const theirs = path.join(draftsDir, "雨夜 追车 终版 12-23 1405", "their.txt");
    const result = await sendToJianying(request(), {
      compile: async (input) => {
        await compile(input);
        fs.mkdirSync(path.dirname(theirs), { recursive: true });
        fs.writeFileSync(theirs, "theirs");
      },
      now: NOW,
    });
    expect(result).toMatchObject({ ok: false, code: "failed" });
    expect(fs.readdirSync(path.dirname(theirs))).toEqual(["their.txt"]);
  }, 60_000);

  it("reports layering, framing, lost video fade and a short source", async () => {
    const result = await sendToJianying(
      request({
        video: [
          clip("v1", "a", 0, 150, {
            transform: { fit: "cover", scale: 1.2, offsetX: 0.1, offsetY: 0 },
            audio: { gainDb: 0, muted: false, fadeInFrames: 10, fadeOutFrames: 0 },
          }),
        ],
        image: [clip("i1", "still", 30, 90)],
        transitions: [],
      }),
      { compile, now: NOW },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.differences.map((d) => d.code).sort()).toEqual(["captionPlacement", "framing", "imageLayer", "sourceShort", "videoAudioFade"]);
  }, 60_000);

  it("says a short music source goes silent instead of turning black", async () => {
    const input = request();
    const manifest = input.manifest as { timeline: { tracks: Array<{ id: string; clips: Array<{ endFrame: number }> }> } };
    manifest.timeline.tracks.find((track) => track.id === "audio")!.clips[0].endFrame = 900;
    const result = await sendToJianying(input, { compile, now: NOW });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.differences.find((d) => d.code === "audioShort")?.clipIds).toEqual(["m1"]);
    if (result.ok) expect(result.differences.map((d) => d.code)).not.toContain("sourceShort");
  }, 60_000);

  it("treats transitions the MP4 also ignores as plain cuts, not as differences", async () => {
    const result = await sendToJianying(
      request({
        transitions: [
          { fromClipId: "v1", toClipId: "v2", type: "cut", durationFrames: 15 },
          // v2 和 v3 之间有空隙，成片里这个叠化不生效。
          { fromClipId: "v2", toClipId: "v3", type: "dissolve", durationFrames: 15 },
        ],
      }),
      { compile, now: NOW },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.differences.map((d) => d.code)).toEqual(["captionPlacement"]);
  }, 60_000);

  it("refuses the whole thing when a media file is gone, naming the clips", async () => {
    const original = files.get("nomi-local://b") as string;
    files.delete("nomi-local://b");
    try {
      expect(await sendToJianying(request(), { compile, now: NOW })).toEqual({ ok: false, code: "asset_missing", clipIds: ["v2"] });
      expect(newDrafts()).toEqual([]);
    } finally {
      files.set("nomi-local://b", original);
    }
  });

  it("leaves nothing behind when cancelled or when the writer fails", async () => {
    const cancelled = await sendToJianying(request(), {
      now: NOW,
      compile: (input) => {
        const running = compile(input);
        cancelJianyingSend();
        return running;
      },
    });
    expect(cancelled).toEqual({ ok: false, code: "cancelled" });
    const failed = await sendToJianying(request(), { now: NOW, compile: async () => { throw new Error("boom"); } });
    expect(failed).toMatchObject({ ok: false, code: "failed" });
    expect(newDrafts()).toEqual([]);
    expect(leftovers()).toEqual([]);
  }, 60_000);

  it("says how much is missing when the disk is full, and leaves nothing behind", async () => {
    const full = vi.spyOn(fs.promises, "statfs").mockResolvedValue({ bavail: 0, bsize: 4096 } as never);
    try {
      const bytes = [...new Set(files.values())].reduce((sum, file) => sum + fs.statSync(file).size, 0);
      const missingMb = 100 + (process.platform === "darwin" ? 0 : Math.ceil(bytes / (1024 * 1024)));
      expect(await sendToJianying(request(), { compile, now: NOW })).toEqual({ ok: false, code: "disk_full", missingMb });
      expect(newDrafts()).toEqual([]);
      expect(leftovers()).toEqual([]);
    } finally {
      full.mockRestore();
    }
  });

  // 假的用户目录：装着剪映、有默认草稿文件夹；globalSetting 里写什么由用例定。
  const fakeHome = (setting: string | null, platform: "darwin" | "win32" = "darwin", local?: string) => {
    const home = fs.mkdtempSync(path.join(root, "user "));
    const windows = platform === "win32";
    const base = windows ? local ?? path.join(home, "AppData/Local") : path.join(home, "Movies");
    const data = path.join(base, "JianyingPro/User Data");
    const defaultDir = path.join(data, "Projects/com.lveditor.draft");
    fs.mkdirSync(defaultDir, { recursive: true });
    const appPath = windows ? path.join(base, "JianyingPro/Apps/JianyingPro.exe") : path.join(home, "Applications/VideoFusion-macOS.app");
    if (windows) {
      fs.mkdirSync(path.dirname(appPath), { recursive: true });
      fs.writeFileSync(appPath, "test marker only");
    } else fs.mkdirSync(appPath, { recursive: true });
    const config = path.join(data, "Config/globalSetting");
    if (setting !== null) {
      fs.mkdirSync(path.dirname(config), { recursive: true });
      fs.writeFileSync(config, `\uFEFF[General]\r\nother=1\r\n${setting}\r\n`);
    }
    return { home, defaultDir, appPath, config, locate: () => findJianying({ LOCALAPPDATA: local }, home, platform) };
  };

  it.runIf(process.platform === "win32")("finds Windows Jianying and sends to the entire custom path without running anything from settings", async () => {
    const local = fs.mkdtempSync(path.join(root, "本地 数据-"));
    const moved = path.join(root, "用户 甲", "可删 = 剪辑", "notes");
    fs.mkdirSync(moved, { recursive: true });
    const { defaultDir, appPath, config, locate } = fakeHome(
      `executable=${moved}\r\ncurrentCustomDraftPath=${moved.replaceAll("\\", "\\\\")}`, "win32", local);
    const location = { state: "ready", draftsDir: moved, appPath };
    expect(await locate()).toEqual(location);
    const result = await sendToJianying({ ...request(), title: "可删" }, { compile, now: NOW, locate });
    expect(result).toMatchObject({ ok: true, draftName: "可删 12-23 1405" });
    expect(fs.readdirSync(moved)).toEqual(["可删 12-23 1405"]);
    expect(fs.readdirSync(defaultDir)).toEqual([]);
    for (const value of [`"${moved}"`, moved.replaceAll("\\", "/")]) {
      fs.writeFileSync(config, `currentCustomDraftPath=${value}`);
      expect(await locate()).toEqual(location);
    }
  }, 60_000);

  it.runIf(process.platform === "win32")("rejects a draft path from an unrelated Windows settings section", async () => {
    const other = fs.mkdtempSync(path.join(root, "unrelated-"));
    const key = "currentCustomDraftPath=" + other;
    const { config, locate, appPath } = fakeHome("[Other]\r\n" + key, "win32");
    expect(await locate()).toEqual({ state: "drafts_unavailable" });
    fs.writeFileSync(config, "[Other]\r\nunused=1\r\n[General]\r\n" + key);
    expect(await locate()).toEqual({ state: "ready", draftsDir: other, appPath });
  });

  it.runIf(process.platform === "win32")("finds Windows Jianying under home and never falls back over an unavailable custom folder", async () => {
    const { defaultDir, appPath, config, locate } = fakeHome(null, "win32");
    expect(await locate()).toEqual({ state: "ready", draftsDir: defaultDir, appPath });
    fs.mkdirSync(path.dirname(config), { recursive: true });
    for (const value of [path.join(root, "offline"), "D:relative", "\\current-drive", '"unterminated']) {
      fs.writeFileSync(config, `currentCustomDraftPath=${value}`);
      expect(await sendToJianying(request(), { compile, locate })).toEqual({ ok: false, code: "drafts_unavailable" });
    }
    expect(fs.readdirSync(defaultDir)).toEqual([]);
    fs.renameSync(config, config + ".old");
    fs.mkdirSync(config);
    expect(await locate()).toEqual({ state: "drafts_unavailable" });
    fs.renameSync(appPath, appPath + ".old");
    expect(await locate()).toEqual({ state: "not_installed" });
  });

  it("writes into the folder Jianying says it uses and leaves the default one untouched", async () => {
    const moved = path.join(fs.mkdtempSync(path.join(root, "disk ")), "外接 硬盘", "剪映 草稿");
    fs.mkdirSync(moved, { recursive: true });
    const { defaultDir, locate } = fakeHome(`currentCustomDraftPath=${moved}`);
    expect(await sendToJianying(request(), { compile, now: NOW, locate })).toMatchObject({ ok: true });
    expect(fs.readdirSync(moved)).toEqual(["雨夜 追车 终版 12-23 1405"]);
    expect(fs.readdirSync(defaultDir)).toEqual([]);
  }, 60_000);

  it("asks for the drive when the recorded folder is gone, and writes nowhere", async () => {
    const { defaultDir, locate } = fakeHome(`currentCustomDraftPath=${path.join(root, "unplugged", "drafts")}`);
    expect(await sendToJianying(request(), { compile, locate })).toEqual({ ok: false, code: "drafts_unavailable" });
    expect(fs.readdirSync(defaultDir)).toEqual([]);
    expect(fs.existsSync(path.join(root, "unplugged"))).toBe(false);
  });

  it("uses the default folder when nothing is recorded", async () => {
    for (const setting of [null, "currentCustomDraftPath="]) {
      const { defaultDir, locate } = fakeHome(setting);
      expect(await locate()).toMatchObject({ state: "ready", draftsDir: defaultDir });
    }
  });

  it("says so when Jianying is not there", async () => {
    vi.stubEnv("NOMI_JIANYING_DRAFTS_DIR", path.join(root, "nowhere"));
    expect(await sendToJianying(request(), { compile })).toEqual({ ok: false, code: "not_installed" });
    expect(await findJianying({}, path.join(root, "empty-home"), "win32")).toEqual({ state: "not_installed" });
    // 装了还没打开过：默认草稿文件夹还没建出来。
    const { home, defaultDir, config, locate } = fakeHome(null);
    fs.rmSync(defaultDir, { recursive: true });
    expect(await locate()).toEqual({ state: "not_installed" });
    expect(home).toBeTruthy();
    // 显式记录默认位置，目录还未建立时也应提示先打开一次。
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, `currentCustomDraftPath=${defaultDir}`);
    expect(await locate()).toEqual({ state: "not_installed" });
  });
});

// 补丁（patches/capcut-cli）没装上时成片草稿一样能出，只是每份素材整份拷一遍（实测 2.2GB）。这里断言行为，不看补丁文件在不在。
describe("cancel and cleanup", () => {
  const exists = (file: string): boolean => fs.existsSync(file);

  it("does not publish when cancelled during the last checks", async () => {
    const realReadFile = fs.promises.readFile.bind(fs.promises);
    const spy = vi.spyOn(fs.promises, "readFile").mockImplementation((async (file: string, ...rest: never[]) => {
      if (String(file).endsWith("draft_info.json") && String(file).includes("work")) cancelJianyingSend();
      return realReadFile(file, ...rest);
    }) as typeof fs.promises.readFile);
    await expect(sendToJianying(request(), { compile, now: NOW })).resolves.toMatchObject({ ok: false, code: "cancelled" });
    spy.mockRestore();
    expect(newDrafts()).toEqual([]);
  }, 60_000);

  it("keeps a published draft as success when cleaning up fails, and is not busy afterwards", async () => {
    const realRm = fs.promises.rm.bind(fs.promises);
    const spy = vi.spyOn(fs.promises, "rm").mockImplementation(async (target, options) => {
      if (path.basename(String(target)).startsWith(STAGING_PREFIX)) throw Object.assign(new Error("EBUSY: locked"), { code: "EBUSY" });
      return realRm(target, options);
    });
    await expect(sendToJianying(request(), { compile, now: NOW })).resolves.toMatchObject({ ok: true });
    await expect(sendToJianying(request(), { compile, now: NOW })).resolves.toMatchObject({ ok: true });
    spy.mockRestore();
    expect(newDrafts()).toHaveLength(2);
  }, 60_000);

  it("waits for a cancelled writer to be gone before cleaning up", async () => {
    const script = path.join(root, "slow writer.js");
    const pidFile = path.join(root, "writer.pid");
    fs.writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); process.on("SIGTERM", () => {}); setTimeout(() => process.exit(1), 200_000);`);
    const controller = new AbortController();
    const run = capcutCompileRunner({ execPath: process.execPath, cliPath: script, ffprobePath: resolveFfprobePath() })({ specPath: "s", outDir: "o", homeDir: root, signal: controller.signal });
    // 这个假写手不理 SIGTERM：用例红了或超时也要把它收掉（worker 整个没了时靠它自己到点退出）。
    onTestFinished(() => { try { process.kill(Number(fs.readFileSync(pidFile, "utf8")), "SIGKILL"); } catch { /* 已经退了 */ } });
    while (!exists(pidFile)) await new Promise((done) => setTimeout(done, 20));
    controller.abort();
    await expect(run).rejects.toThrow();
    expect(() => process.kill(Number(fs.readFileSync(pidFile, "utf8")), 0)).toThrow();
  });

  it("settles when the writer cannot start at all", async () => {
    const run = capcutCompileRunner({ execPath: path.join(root, "no-such-binary"), cliPath: "x", ffprobePath: resolveFfprobePath() });
    await expect(run({ specPath: "s", outDir: "o", homeDir: root, signal: new AbortController().signal })).rejects.toThrow(/ENOENT/);
  });
});

describe("a disk that fills up", () => {
  const full = () => Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });

  it.each([
    ["writing", () => { vi.spyOn(fs.promises, "writeFile").mockRejectedValueOnce(full()); return compile; }],
    ["copying or compiling", () => async () => { throw new Error("capcut compile exited 1: Error: ENOSPC: no space left on device, copyfile"); }],
  ] as Array<[string, () => CompileRunner]>)("says the disk is full when it fills while %s", async (_step, inject) => {
    const writer = inject();
    const result = await sendToJianying(request(), { compile: writer, now: NOW });
    vi.restoreAllMocks();
    expect(result).toEqual({ ok: false, code: "disk_full" });
    expect(newDrafts()).toEqual([]);
  }, 60_000);
});

describe("media checks before writing", () => {
  const draftOf = (): Draft => JSON.parse(fs.readFileSync(path.join(draftsDir, newDrafts()[0], "draft_info.json"), "utf8")) as Draft;
  const videoSegments = (draft: Draft) => draft.tracks.filter((track) => track.type === "video").flatMap((track) => track.segments);

  it.each([2, 40])("holds the last frame like the MP4 when a video is %i frames short, and says so", async (short) => {
    const result = await sendToJianying(
      request({
        video: [clip("v1", "a", 0, 120 + short), clip("v2", "b", 120 + short, 180 + short)],
        image: [],
        transitions: [{ fromClipId: "v1", toClipId: "v2", type: "dissolve", durationFrames: 15 }],
      }),
      { compile, now: NOW },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.differences.find((d) => d.code === "sourceShort")?.clipIds).toEqual(["v1"]);
    const draft = draftOf();
    const pathOf = new Map(draft.materials.videos.map((material) => [material.id, material.path]));
    const [head, hold] = videoSegments(draft);
    expect(path.basename(pathOf.get(hold.material_id)!)).toContain("nomi-last-");
    expect(hold.target_timerange.start).toBe(head.target_timerange.start + head.target_timerange.duration);
    expect(head.target_timerange.duration + hold.target_timerange.duration).toBeCloseTo(((120 + short) / FPS) * 1_000_000, -3);
  }, 60_000);

  it("takes the picture's length, not the container's, when the sound runs much longer", async () => {
    files.set("nomi-local://shortpicture", make("short-picture.mp4", ["-f", "lavfi", "-i", "color=c=red:s=320x180:r=30:d=0.75", "-f", "lavfi", "-i", "sine=d=2", "-pix_fmt", "yuv420p"]));
    const input = request({ video: [clip("v1", "shortpicture", 0, 60)], image: [], transitions: [] });
    (input.manifest as { assets: Record<string, unknown> }).assets.shortpicture = { id: "shortpicture", kind: "video", url: "nomi-local://shortpicture" };
    const result = await sendToJianying(input, { compile, now: NOW });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.differences.map((d) => d.code)).toEqual(expect.arrayContaining(["sourceShort", "audioShort"]));
  }, 60_000);

  it("refuses a video that has no picture", async () => {
    const input = request();
    (input.manifest as { assets: Record<string, { url: string }> }).assets.a.url = "nomi-local://music";
    await expect(sendToJianying(input, { compile, now: NOW })).resolves.toEqual({ ok: false, code: "asset_unreadable", clipIds: ["v1", "v3"] });
    expect(newDrafts()).toEqual([]);
  });

  it("blames the component, not the files, when the probe cannot start", async () => {
    // A folder never starts on any system; Linux runs an empty file as a script and calls it a success.
    const broken = path.join(root, "not-a-program");
    fs.mkdirSync(broken);
    vi.stubEnv("NOMI_FFPROBE_PATH", broken);
    const result = await sendToJianying(request(), { compile, now: NOW });
    expect(result).toMatchObject({ ok: false, code: "failed" });
    expect(!result.ok && result.sentence).toContain("重新安装");
  });

  it("refuses a clip that points at no media instead of leaving it out", async () => {
    const orphan = { id: "v2", startFrame: 60, endFrame: 120, sourceStartFrame: 0, sourceEndFrame: 60 };
    await expect(sendToJianying(request({ video: [clip("v1", "a", 0, 60), orphan], transitions: [] }), { compile, now: NOW }))
      .resolves.toEqual({ ok: false, code: "asset_missing", clipIds: ["v2"] });
  });

  it("does not call it done when the draft holds fewer segments than the timeline", async () => {
    const result = await sendToJianying(request(), {
      compile: async (input) => {
        await compile(input);
        const file = path.join(input.outDir, "draft_info.json");
        const info = JSON.parse(fs.readFileSync(file, "utf8")) as Draft;
        info.tracks[0].segments.pop();
        fs.writeFileSync(file, JSON.stringify(info));
      },
      now: NOW,
    });
    expect(result).toMatchObject({ ok: false, code: "failed" });
    expect(newDrafts()).toEqual([]);
  }, 60_000);
});

describe("caption colors", () => {
  it("writes the same ink and backdrop as the MP4 captions", async () => {
    await sendToJianying(request(), { compile, now: NOW });
    const info = fs.readFileSync(path.join(draftsDir, newDrafts()[0], "draft_info.json"), "utf8");
    for (const value of ["#1D1D1F", "#F8F7F3"]) expect(info.toUpperCase()).toContain(value);
  }, 60_000);

  it("writes white text with a black outline and no bar for an outlined caption", async () => {
    const input = request();
    input.textLayers[0] = { ...input.textLayers[0], color: "#ffffff", outline: { color: "#000000", width: 0.09 }, backdrop: undefined };
    await sendToJianying(input, { compile, now: NOW });
    const [text] = JSON.parse(fs.readFileSync(path.join(draftsDir, newDrafts()[0], "draft_info.json"), "utf8")).materials.texts;
    expect(text).toMatchObject({ text_color: "#FFFFFF", has_border: true, border_color: "#000000", border_width: 0.09 });
    expect(text.background_color || "").toBe("");
  }, 60_000);
});

describe("what a run may delete", () => {
  const folder = (dir: string): string => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "keep.txt"), "x");
    return dir;
  };

  it("never touches a folder it did not record, even one that carries our prefix", async () => {
    const sibling = folder(path.join(path.dirname(draftsDir), `${STAGING_PREFIX}someone-else`));
    const prefixed = folder(path.join(path.dirname(draftsDir), `${STAGING_PREFIX}root`, "drafts"));
    const root = folder(path.join(path.dirname(draftsDir), `${STAGING_PREFIX}my-drafts`));
    for (const target of [draftsDir, root]) {
      vi.stubEnv("NOMI_JIANYING_DRAFTS_DIR", target);
      await expect(sendToJianying(request(), { compile, now: NOW })).resolves.toMatchObject({ ok: true });
    }
    for (const kept of [sibling, prefixed, root]) expect(fs.existsSync(path.join(kept, "keep.txt"))).toBe(true);
  });

  it("removes the leftover it recorded when an earlier run never cleaned up", async () => {
    const leftover = folder(path.join(path.dirname(fs.realpathSync(draftsDir)), `${STAGING_PREFIX}crashed`));
    const claim = path.join(draftsDir, "上次占下的名字");
    fs.mkdirSync(claim);
    await recordOwned({ staging: leftover, claim }, path.join(process.env.NOMI_SETTINGS_DIR!, "jianying-staging.json"));
    await expect(sendToJianying(request(), { compile, now: NOW })).resolves.toMatchObject({ ok: true });
    expect(fs.existsSync(leftover)).toBe(false);
    expect(fs.existsSync(claim)).toBe(false);
  });
});

describe("installed capcut-cli copies media the way our patch says", () => {
  type CopyAsset = (source: string, assetsDir: string, fallbackName: string) => string;
  const load = async (): Promise<CopyAsset> => {
    const packageDir = path.dirname(createRequire(import.meta.url).resolve("capcut-cli/package.json"));
    return ((await import(pathToFileURL(path.join(packageDir, "dist/factory.js")).href)) as { copyAssetDeduped: CopyAsset }).copyAssetDeduped;
  };
  const source = (name: string): string => {
    const target = path.join(fs.mkdtempSync(path.join(root, "clone-")), name);
    fs.writeFileSync(target, "original bytes");
    return target;
  };

  it("copies one source once per run", async () => {
    const copy = await load();
    const from = source("once.bin");
    const assets = path.join(path.dirname(from), "assets");
    const first = copy(from, assets, "once.bin");
    fs.appendFileSync(from, " changed afterwards");
    expect(copy(from, assets, "once.bin")).toBe(first);
    expect(fs.readdirSync(assets)).toEqual(["once.bin"]);
  });

  // CI 跑在 Linux，没有 APFS：在子进程里把平台当成 macOS、截住 execFileSync，看那一步调的是不是克隆。
  it("asks macOS to clone instead of copying", () => {
    const from = source("call.bin");
    const assets = path.join(path.dirname(from), "assets");
    const factory = pathToFileURL(path.join(path.dirname(createRequire(import.meta.url).resolve("capcut-cli/package.json")), "dist/factory.js")).href;
    const probe = `
      import childProcess from "node:child_process";
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const calls = [];
      childProcess.execFileSync = (file, args) => { calls.push([file, ...args]); fs.copyFileSync(args.at(-2), args.at(-1)); };
      syncBuiltinESMExports();
      Object.defineProperty(process, "platform", { value: "darwin" });
      const { copyAssetDeduped } = await import(${JSON.stringify(factory)});
      const to = copyAssetDeduped(${JSON.stringify(from)}, ${JSON.stringify(assets)}, "call.bin");
      process.stdout.write(JSON.stringify({ calls, to }));
    `;
    const seen = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", probe], { encoding: "utf8" })) as { calls: string[][]; to: string };
    expect(seen.calls).toEqual([["/bin/cp", "-c", from, seen.to]]);
  });

  // 克隆（APFS clonefile）连修改时间一起带过去，整份拷贝的修改时间是当下。
  it.runIf(process.platform === "darwin")("clones on macOS instead of writing the bytes again", async () => {
    const copy = await load();
    const from = source("clone.bin");
    const old = new Date(2001, 0, 1);
    fs.utimesSync(from, old, old);
    const to = copy(from, path.join(path.dirname(from), "assets"), "clone.bin");
    expect(fs.statSync(to).mtime.getTime()).toBe(old.getTime());
  });
});

// 耗时与磁盘量具（设计卡 ★7）：NOMI_PERF=1 才跑，会写约 200MB 到临时目录。机器负载低于 10 时的数才算。
describe.skipIf(!process.env.NOMI_PERF)("performance: 30 segments over 20 files, about 10 MB each", () => {
  it("prints elapsed time and disk growth", async () => {
    const assets: string[] = [];
    const base = files.get("nomi-local://a") as string;
    for (let index = 0; index < 20; index += 1) {
      const target = path.join(media, `perf-${index}.mp4`);
      fs.copyFileSync(base, target);
      // 尾部接一个 MP4 `free` 盒子：文件仍能正常探测，体积是真写出来的。
      const size = 10 * 1024 * 1024;
      const header = Buffer.alloc(8);
      header.writeUInt32BE(size, 0);
      header.write("free", 4);
      fs.appendFileSync(target, header);
      const block = Buffer.alloc(1024 * 1024, index + 1);
      for (let written = 8; written < size; written += block.length) fs.appendFileSync(target, block.subarray(0, Math.min(block.length, size - written)));
      files.set(`nomi-local://perf${index}`, target);
      assets.push(`perf${index}`);
    }
    const value = request({
      video: Array.from({ length: 30 }, (_, index) => clip(`p${index}`, `perf${index % 20}`, index * 60, index * 60 + 60)),
      image: [],
      transitions: [],
    });
    const manifest = value.manifest as { timeline: { durationFrames: number; range: { endFrame: number }; tracks: Array<{ id: string }> }; assets: Record<string, unknown> };
    manifest.timeline.durationFrames = manifest.timeline.range.endFrame = 1800;
    manifest.timeline.tracks = manifest.timeline.tracks.filter((track) => track.id !== "audio");
    manifest.assets = Object.fromEntries(assets.map((id) => [id, { id, kind: "video", url: `nomi-local://${id}` }]));
    const free = (): number => { const volume = fs.statfsSync(draftsDir); return volume.bavail * volume.bsize; };
    // 刚写的素材要先落盘，否则延迟分配会在做草稿那几秒里扣空闲空间、记到草稿头上。
    const settle = async (): Promise<void> => { execFileSync("/bin/sync"); await new Promise((done) => setTimeout(done, 8_000)); };
    await settle();
    const before = free();
    const started = performance.now();
    const result = await sendToJianying(value, { compile, now: NOW });
    const seconds = (performance.now() - started) / 1000;
    await settle();
    process.stdout.write(`[jianying-perf] elapsed=${seconds.toFixed(2)}s diskGrowth=${((before - free()) / 1048576).toFixed(0)}MB load=${os.loadavg()[0].toFixed(1)}\n`);
    expect(result.ok).toBe(true);
  }, 600_000);
});

describe("draft safety checks", () => {
  it("rejects a draft that still points at the staging folder or outside itself", async () => {
    const staged = fs.mkdtempSync(path.join(root, "staged-"));
    const final = path.join(draftsDir, "x");
    const write = (target: string): void =>
      fs.writeFileSync(path.join(staged, "draft_info.json"), JSON.stringify({ materials: { videos: [{ path: target }] } }));
    write(path.join(staged, "assets/a.mp4"));
    await expect(assertPublishable(staged, staged, final, 0)).rejects.toThrow(/staging/);
    write("/elsewhere/a.mp4");
    await expect(assertPublishable(staged, path.join(root, "unused-staging"), final, 0)).rejects.toThrow(/outside/);
  });

  it("keeps folder names free of separators and colons", async () => {
    expect(await claimDraftName("../a:b\\c", NOW, draftsDir)).toBe("a b c 12-23 1405");
    expect(fs.readdirSync(draftsDir).includes("a b c 12-23 1405")).toBe(process.platform !== "win32");
  });
});

describe("Windows draft publication", () => {
  it.runIf(process.platform === "win32")("publishes both mirrors once and includes same-volume copies in the budget", async () => {
    const full = vi.spyOn(fs.promises, "statfs").mockResolvedValue({ bavail: 100, bsize: 1024 * 1024 } as never);
    try {
      await expect(assertDiskSpace([files.get("nomi-local://a")!], draftsDir)).rejects.toMatchObject({ missingMb: 1 });
    } finally {
      full.mockRestore();
    }
    const result = await sendToJianying({ ...request(), title: "可删 $() & ' 中文" }, { compile, now: NOW });
    expect(result).toMatchObject({ ok: true, draftName: "可删 $() & ' 中文 12-23 1405" });
    if (!result.ok) return;
    const target = path.join(draftsDir, result.draftName);
    const read = (name: string): Draft => JSON.parse(fs.readFileSync(path.join(target, name), "utf8"));
    const content = read("draft_content.json");
    expect(content.tracks).toEqual(read("draft_info.json").tracks);
    expect(content.materials.videos.length).toBeGreaterThan(0);
    for (const item of [...content.materials.videos, ...content.materials.audios]) {
      expect(item.path.startsWith(target + path.sep)).toBe(true);
      expect(fs.statSync(item.path).isFile()).toBe(true);
    }
    expect(leftovers()).toEqual([]);
  }, 60_000);

  it.runIf(process.platform === "win32")("never replaces a file that appears at publication time", async () => {
    const target = path.join(draftsDir, "雨夜 追车 终版 12-23 1405");
    const result = await sendToJianying(request(), {
      now: NOW,
      compile: async (input) => {
        await compile(input);
        fs.writeFileSync(target, "already here", { flag: "wx" });
      },
    });
    expect(result).toMatchObject({ ok: false, code: "failed" });
    expect(fs.readFileSync(target, "utf8")).toBe("already here");
    expect(leftovers()).toEqual([]);
  }, 60_000);

  it.runIf(process.platform === "win32").each(["directory", "junction"])(
    "keeps an empty %s created at publication time",
    async (kind) => {
      const target = path.join(draftsDir, "雨夜 追车 终版 12-23 1405");
      const missing = path.join(root, "never-created");
      const result = await sendToJianying(request(), {
        now: NOW,
        compile: async (input) => {
          await compile(input);
          if (kind === "junction") fs.symlinkSync(missing, target, "junction");
          else fs.mkdirSync(target);
        },
      });
      expect(result).toMatchObject({ ok: false, code: "failed" });
      if (kind === "junction") {
        expect(fs.lstatSync(target).isSymbolicLink()).toBe(true);
        expect(fs.existsSync(missing)).toBe(false);
      } else {
        expect(fs.readdirSync(target)).toEqual([]);
      }
      expect(leftovers()).toEqual([]);
    },
    60_000,
  );

  it("rejects a decoded staging path left only in the other timeline mirror", async () => {
    const staged = fs.mkdtempSync(path.join(root, "可删镜像-"));
    const target = path.join(draftsDir, "可删");
    fs.writeFileSync(path.join(staged, "draft_info.json"), JSON.stringify({ tracks: [] }));
    fs.writeFileSync(path.join(staged, "draft_content.json"), JSON.stringify({ tracks: [], draft_fold_path: staged }));
    await expect(assertPublishable(staged, staged, target, 0)).rejects.toThrow(/staging/);
  });

  it("preserves another directory that has taken over a recorded staging path", async () => {
    const record = path.join(process.env.NOMI_SETTINGS_DIR!, "jianying-staging.json");
    const staging = fs.mkdtempSync(path.join(path.dirname(draftsDir), STAGING_PREFIX));
    await recordOwned({ staging }, record);
    fs.renameSync(staging, staging + "-original");
    fs.mkdirSync(staging);
    const other = path.join(staging, "keep.txt");
    fs.writeFileSync(other, "unchanged", { flag: "wx" });
    await removeRecordedLeftover(record);
    expect(fs.readFileSync(other, "utf8")).toBe("unchanged");
  });
});
