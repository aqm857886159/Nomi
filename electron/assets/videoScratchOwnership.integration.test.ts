// Synthetic media only. Observe the actual process boundary, then decode the published receipt independently.
import { AsyncLocalStorage } from "node:async_hooks";
import { spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { resolveFfprobePath } from "../export/mediaProbe";
import { localAssetUrl } from "./assetPaths";
import { ensurePlayableAsset, importLocalFile } from "./localFileImport";
import { reapAbandonedUploadStaging, sweepAbandonedUploadStaging } from "./scratchCleanup";

// Either conversion can finish probing first. Abort only the child owned by this call.
const cancelAtSpawn = new AsyncLocalStorage<AbortController>();
function cancelConversion(payload: unknown, controller: AbortController) {
  return cancelAtSpawn.run(controller, () => ensurePlayableAsset(payload, { signal: controller.signal }));
}
const watch = vi.hoisted(() => ({
  home: "", outputs: [] as string[], plans: [] as string[], fail: false,
}));
vi.mock("electron", () => ({ app: { getPath: () => watch.home, getAppPath: () => process.cwd() } }));
vi.mock("./assetEvents", async original => ({ ...await original<object>(), broadcastAssetsUpdated: vi.fn() }));
vi.mock("node:child_process", async original => {
  const actual = await original<typeof import("node:child_process")>();
  const spawn = (command: string, argv: string[], options: object) => {
    const output = argv.at(-1) ?? "";
    // ffprobe also ends with this path when it inspects the result. Only FFmpeg writes it.
    if (!argv.includes("-c:v") || !output.endsWith("-playable.mp4")) return actual.spawn(command, argv, options);
    watch.outputs.push(output);
    const codec = argv[argv.indexOf("-c:v") + 1]!;
    watch.plans.push(codec);
    const args = watch.fail ? [...argv.slice(0, -1), "-f", "invalid_muxer", output] : argv;
    const child: ChildProcess = actual.spawn(command, args, options);
    const controller = cancelAtSpawn.getStore();
    child.once("spawn", () => {
      if (process.env.NOMI_368_TRACE) console.info("conversion", child.pid, codec, output, watch.fail, !!controller);
      controller?.abort();
    });
    return child;
  };
  return { ...actual, spawn, default: { ...actual, spawn } };
});

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-video-owner-")));
const root = path.join(base, "project");
let leave: (() => void) | undefined;
let projectId: string;
const ffmpeg = resolveFfmpegPath();
const probe = resolveFfprobePath();
type Result = { data: { absolutePath: string; url: string; originalRelativePath: string; playbackNormalizedFrom: string } };
function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { windowsHide: true, timeout: 15_000 });
  if (result.status !== 0) throw result.error ?? new Error(result.stderr.toString());
  return result.stdout;
}
function media(file: string, codec: string, pattern = "testsrc") {
  run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", pattern + "=duration=1:size=192x108:rate=12",
    "-c:v", codec, "-pix_fmt", "yuv420p", "-threads", "1", "-n", path.join(root, file)]);
}
beforeAll(() => {
  watch.home = fs.mkdtempSync(path.join(base, "app-"));
  fs.mkdirSync(root);
  const world = buildWorld({ rootDir: base, builtinSeeds: false, projects: [{ rootPath: root, name: "Synthetic", payload: {} }] });
  const restore = world.activate();
  leave = () => { restore(); world.cleanup(); };
  projectId = (world.projects[0] as { id: string }).id;
  media("input.mkv", "libx264");
  media("input.mov", "mpeg4");
  media("neighbor.mp4", "libx264", "color");
}, 30_000);
afterEach(() => {
  vi.restoreAllMocks();
  watch.outputs.length = watch.plans.length = 0;
  watch.fail = false;
});
afterAll(() => leave?.());

function snapshot(dir: string) {
  return fs.readdirSync(dir).sort().map(name => {
    const file = path.join(dir, name);
    const { ino, mtimeNs } = fs.statSync(file, { bigint: true });
    return [name, String(ino), String(mtimeNs), createHash("sha256").update(fs.readFileSync(file)).digest("hex")];
  });
}
function original(format: string) {
  const dir = fs.mkdtempSync(path.join(root, "footage-"));
  const source = path.join(dir, "shot." + format);
  fs.copyFileSync(path.join(root, "input." + format), source);
  fs.copyFileSync(path.join(root, "neighbor.mp4"), path.join(dir, "shot-playable.mp4"));
  fs.writeFileSync(source + ".playable", "not an app marker");
  const before = snapshot(dir);
  const relative = path.relative(root, source).replaceAll("\\", "/");
  const payload = { url: localAssetUrl(projectId, relative) };
  return {
    dir, source, relative, payload,
    check(codec: string) {
      const after = snapshot(dir);
      if (process.env.NOMI_368_TRACE) console.info("disk", JSON.stringify({ before, after }));
      expect(after).toEqual(before);
      expect(watch.plans.length).toBeGreaterThan(0);
      for (const plan of watch.plans) expect(plan).toBe(codec);
      for (const out of watch.outputs) {
        expect(path.dirname(path.dirname(out))).toBe(root);
        expect(path.basename(path.dirname(out))).toMatch(/^\.nomi-upload-/);
        expect(fs.existsSync(path.dirname(out))).toBe(false);
      }
    },
  };
}
function verify(result: Result, relative: string) {
  expect(result?.data.originalRelativePath).toBe(relative);
  const file = result.data.absolutePath;
  expect(path.relative(root, file).split(path.sep)[0]).toBe("assets");
  const info = run(probe, ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries",
    "stream=codec_name,nb_read_frames", "-of", "json", file]);
  const stream = JSON.parse(info.toString()).streams[0];
  if (process.env.NOMI_368_TRACE) console.info("readback", relative, result.data.playbackNormalizedFrom, stream, path.relative(root, file));
  expect(stream).toMatchObject({ codec_name: "h264", nb_read_frames: "12" });
  const decoded = (source: string) => run(ffmpeg, ["-v", "error", "-xerror", "-i", source, "-pix_fmt", "gray", "-f", "rawvideo", "-"]);
  const frames = decoded(file);
  const reference = decoded(path.join(root, relative));
  expect(frames.length).toBe(192 * 108 * 12);
  let difference = 0;
  for (let i = 0; i < frames.length; i++) difference += Math.abs(frames[i]! - reference[i]!);
  expect(difference / frames.length).toBeLessThan(relative.endsWith(".mkv") ? 0.001 : 5);
}

for (const [format, codec] of [["mkv", "copy"], ["mov", "libx264"]] as const) {
  it(format + " preserves neighbors, reuses a published copy and can rebuild it", async () => {
    const video = original(format);
    const result = await ensurePlayableAsset(video.payload) as Result;
    video.check(codec);
    verify(result, video.relative);
    expect((await ensurePlayableAsset(video.payload) as Result).data.url).toBe(result.data.url);
    expect(watch.outputs).toHaveLength(1);
    fs.unlinkSync(result.data.absolutePath);
    verify(await ensurePlayableAsset(video.payload) as Result, video.relative);
    video.check(codec);
  }, 30_000);

  it(format + " preserves neighbors on real FFmpeg failure before output creation", async () => {
    const video = original(format);
    watch.fail = true;
    await expect(ensurePlayableAsset(video.payload)).rejects.toThrow(/invalid_muxer|Invalid argument/i);
    video.check(codec);
  });
  it(format + " cancels only the requested conversion after spawn", async () => {
    const video = original(format);
    const controller = new AbortController();
    await expect(cancelConversion(video.payload, controller)).rejects.toMatchObject({ code: "cancelled" });
    expect(controller.signal.aborted).toBe(true);
    video.check(codec);
  });
  it(format + " isolates cancellation from a concurrent conversion", async () => {
    const video = original(format);
    const controller = new AbortController();
    const [other, cancelled] = await Promise.allSettled([
      ensurePlayableAsset(video.payload),
      cancelConversion(video.payload, controller),
    ]);
    expect(new Set(watch.outputs).size).toBe(2);
    expect(cancelled).toMatchObject({ status: "rejected", reason: { code: "cancelled" } });
    expect(other.status).toBe("fulfilled");
    video.check(codec);
    if (other.status === "fulfilled") verify(other.value as Result, video.relative);
  }, 30_000);
  it(format + " rolls back an interrupted library write", async () => {
    const video = original(format);
    const open = fs.openSync;
    let faults = 0;
    vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      if (flags === "wx" && String(file).endsWith(".mp4")) {
        faults++;
        throw new Error("synthetic library full");
      }
      return open(file, flags, mode);
    });
    await expect(ensurePlayableAsset(video.payload)).rejects.toThrow("synthetic library full");
    expect(faults).toBe(1);
    video.check(codec);
  });
  it(format + " isolates two concurrent repairs and publishes playable data", async () => {
    const video = original(format);
    const results = await Promise.all([ensurePlayableAsset(video.payload), ensurePlayableAsset(video.payload)]) as Result[];
    expect(new Set(watch.outputs).size).toBe(2);
    video.check(codec);
    expect(results[0]!.data.url).toBe(results[1]!.data.url);
    verify(results[1]!, video.relative);
  }, 30_000);
}
it("ownership recheck reuses a healthy copy and rebuilds after a nonempty replacement", async () => {
  const video = original("mkv");
  const first = await ensurePlayableAsset(video.payload) as Result;
  const file = first.data.absolutePath;
  expect(path.relative(root, file).split(path.sep)[0]).toBe("assets");
  expect(fs.lstatSync(file)).toMatchObject({ nlink: 1 });
  const sidecar = fs.readFileSync(file + ".meta");
  const cached = await ensurePlayableAsset(video.payload) as Result;
  expect(cached.data.url).toBe(first.data.url);
  expect(watch.outputs).toHaveLength(1);
  const held = path.join(root, "held.mp4");
  fs.renameSync(file, held);
  const broken = Buffer.from([1]);
  fs.writeFileSync(file, broken, { flag: "wx" });
  const time = new Date(Math.max(Date.now(), fs.statSync(video.source).mtimeMs) + 1_000);
  fs.utimesSync(file, time, time);
  const rebuilt = await ensurePlayableAsset(video.payload) as Result;
  expect(rebuilt.data.url).not.toBe(first.data.url);
  expect(watch.outputs).toHaveLength(2);
  expect(fs.readFileSync(file)).toEqual(broken);
  expect(fs.readFileSync(file + ".meta")).toEqual(sidecar);
  video.check("copy");
  verify(rebuilt, video.relative);
}, 30_000);

it("does not create a marker, reuses a valid legacy one and leaves a playable original alone", async () => {
  const video = original("mov");
  fs.unlinkSync(video.source + ".playable");
  const result = await ensurePlayableAsset(video.payload) as Result;
  expect(fs.existsSync(video.source + ".playable")).toBe(false);
  const valid = JSON.stringify(result);
  fs.writeFileSync(video.source + ".playable", valid);
  expect(await ensurePlayableAsset(video.payload)).toEqual(result);
  expect(fs.readFileSync(video.source + ".playable", "utf8")).toBe(valid);
  expect(await ensurePlayableAsset({ url: localAssetUrl(projectId, "neighbor.mp4") })).toBeNull();
  expect(watch.outputs).toHaveLength(1);
});

it("rejects an equal-length replacement before reading a repaired legacy video", async () => {
  const video = original("mkv");
  const before = snapshot(video.dir);
  const held = path.join(root, "held-before-read.mp4");
  const assets = path.join(root, "assets");
  const published = () => !fs.existsSync(assets) ? [] : fs.readdirSync(assets, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => {
      const file = path.join(entry.parentPath, entry.name);
      return [path.relative(assets, file), createHash("sha256").update(fs.readFileSync(file)).digest("hex")];
    }).sort();
  const prior = published();
  const read = fs.promises.readFile;
  let replacement: fs.BigIntStats | undefined;
  const swap = vi.spyOn(fs.promises, "readFile").mockImplementation((file, options) => {
    const output = watch.outputs[0];
    if (!replacement && output && String(file) === output) {
      // Same playable bytes, different file. Swap after decoding and immediately before the real read.
      fs.renameSync(output, held);
      fs.copyFileSync(held, output, fs.constants.COPYFILE_EXCL);
      replacement = fs.lstatSync(output, { bigint: true });
    }
    return read(file, options);
  });
  const [outcome] = await Promise.allSettled([ensurePlayableAsset(video.payload)]).finally(() => swap.mockRestore());
  expect(watch.plans).toEqual(["copy"]);
  expect(replacement).toBeDefined();
  const owned = fs.lstatSync(held, { bigint: true });
  expect(owned.size).toBeGreaterThan(0n);
  expect(replacement!.size).toBe(owned.size);
  expect(replacement!.ino).not.toBe(owned.ino);
  const output = watch.outputs[0]!;
  expect(fs.lstatSync(output, { bigint: true }).ino).toBe(replacement!.ino);
  expect(fs.readFileSync(output).equals(fs.readFileSync(held))).toBe(true);
  expect(snapshot(video.dir)).toEqual(before);
  expect(outcome).toMatchObject({ status: "rejected", reason: { message: "Video scratch output changed" } });
  expect(published()).toEqual(prior);
}, 30_000);

it("keeps an equal-length replacement between reading the repair and its first cleanup", async () => {
  const video = original("mkv");
  const before = snapshot(video.dir);
  const held = path.join(root, "held-before-release.mp4");
  const open = fs.openSync;
  let replacement: fs.BigIntStats | undefined;
  const intercept = vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
    if (!replacement && flags === "wx" && String(file).endsWith(".mp4") && watch.outputs.length === 1) {
      const output = watch.outputs[0]!;
      fs.renameSync(output, held);
      fs.copyFileSync(held, output, fs.constants.COPYFILE_EXCL);
      replacement = fs.lstatSync(output, { bigint: true });
    }
    return open(file, flags, mode);
  });
  let result: Result;
  try { result = await ensurePlayableAsset(video.payload) as Result; }
  finally { intercept.mockRestore(); }
  expect(replacement).toBeDefined();
  expect(replacement!.ino).not.toBe(fs.lstatSync(held, { bigint: true }).ino);
  expect(watch.outputs).toHaveLength(1);
  const output = watch.outputs[0]!;
  const check = () => {
    expect(fs.lstatSync(output, { bigint: true }).ino).toBe(replacement!.ino);
    expect(fs.readFileSync(output).equals(fs.readFileSync(held))).toBe(true);
  };
  check();
  reapAbandonedUploadStaging(root);
  await sweepAbandonedUploadStaging(root);
  check();
  expect(snapshot(video.dir)).toEqual(before);
  verify(result, video.relative);

  // Normal import moves the scratch output into assets via rename, before the allocator's finally.
  // If another file appears at that scratch name right after rename, cleanup must leave it untouched.
  const plain = original("mov");
  const prior = snapshot(plain.dir);
  const linked = path.join(root, "held-after-link.mp4");
  const rename = fs.promises.rename.bind(fs.promises);
  let changed: fs.BigIntStats | undefined;
  const swap = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
    await rename(from, to);
    if (changed || !watch.outputs.includes(String(from))) return;
    fs.copyFileSync(to, linked, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(linked, from, fs.constants.COPYFILE_EXCL);
    changed = fs.lstatSync(from, { bigint: true });
  });
  let imported: Result;
  try {
    imported = await importLocalFile({ projectId, bytes: fs.readFileSync(plain.source), contentType: "video/quicktime", fileName: "shot.mov" }) as Result;
  } finally { swap.mockRestore(); }
  expect(changed).toBeDefined();
  const staged = watch.outputs.at(-1)!;
  expect(changed!.ino).not.toBe(fs.lstatSync(linked, { bigint: true }).ino);
  expect(fs.lstatSync(staged, { bigint: true }).ino).toBe(changed!.ino);
  reapAbandonedUploadStaging(root);
  await sweepAbandonedUploadStaging(root);
  expect(fs.lstatSync(staged, { bigint: true }).ino).toBe(changed!.ino);
  expect(fs.readFileSync(staged).equals(fs.readFileSync(linked))).toBe(true);
  expect(snapshot(plain.dir)).toEqual(prior);
  check();
  verify(imported, imported.data.originalRelativePath);
}, 30_000);

it("keeps the published result when releasing its own output fails", async () => {
  const video = original("mkv");
  const unlink = fs.unlinkSync;
  let faults = 0;
  const fail = vi.spyOn(fs, "unlinkSync").mockImplementation(target => {
    if (watch.outputs.includes(String(target))) {
      faults++;
      throw Object.assign(new Error("synthetic busy"), { code: "EBUSY" });
    }
    unlink(target);
  });
  try {
    verify(await ensurePlayableAsset(video.payload) as Result, video.relative);
    expect(faults).toBeGreaterThan(0);
    expect(fs.existsSync(watch.outputs[0]!)).toBe(true);
  } finally { fail.mockRestore(); }
  await sweepAbandonedUploadStaging(root);
  video.check("copy");
}, 30_000);

it("keeps a normal import separate from a workspace repair", async () => {
  const video = original("mkv");
  const bytes = fs.readFileSync(video.source);
  const [repaired, imported] = await Promise.all([
    ensurePlayableAsset(video.payload),
    importLocalFile({ projectId, bytes, contentType: "video/x-matroska", fileName: "shot.mkv" }),
  ]) as Result[];
  expect(new Set(watch.outputs).size).toBe(2);
  video.check("copy");
  verify(repaired!, video.relative);
  const linked = imported!.data.originalRelativePath;
  expect(linked).not.toBe(video.relative);
  expect(fs.readFileSync(path.join(root, linked)).equals(bytes)).toBe(true);
  verify(imported!, linked);
}, 30_000);

it("leaves an unrelated old upload-prefixed file alone during import", () => {
  const file = path.join(root, ".nomi-upload-ordinary-file");
  fs.writeFileSync(file, "other");
  fs.utimesSync(file, 1, 1);
  reapAbandonedUploadStaging(root);
  expect(fs.existsSync(file)).toBe(true);
});
