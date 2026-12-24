// 重开项目不再重抽、缓存不堆积：走三个真实调用方和打开项目那一步；「重开」= vi.resetModules()（进程内的记忆全丢）。
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";

const mock = vi.hoisted(() => ({ root: "", spawns: [] as string[][], fail: false, handlers: new Map<string, (...args: unknown[]) => unknown>(), onSwept: (_: Record<string, string>) => {} }));
vi.mock("../logging/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../logging/logger")>()),
  logInfo: (_scope: string, event: string, fields: Record<string, string>) => {
    if (event === "legacy-cache-swept") mock.onSwept(fields);
  },
}));
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: (_bin: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    mock.spawns.push(args);
    setTimeout(() => {
      const out = args[args.length - 1];
      if (mock.fail) return void child.emit("close", 1);
      if (out === "-") child.stdout.emit("data", "frame:0    pts:20480   pts_time:2\nlavfi.scene_score=0.673689\n");
      else fs.writeFileSync(out, `made from ${fs.readFileSync(args[args.indexOf("-i") + 1], "utf8")}`);
      child.emit("close", 0);
    }, 5);
    return child;
  },
}));
vi.mock("../export/ffmpegRunner", () => ({ resolveFfmpegPath: () => "/isolated/ffmpeg" }));
vi.mock("../export/ensureExecutable", () => ({ ensureExecutable: () => undefined }));
vi.mock("../export/mediaProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../export/mediaProbe")>()),
  probeMediaMetadata: async () => ({ durationSeconds: 12, hasAudio: true, fps: 25 }),
}));
vi.mock("electron", () => ({
  app: { getPath: () => "/isolated/nomi-app-data", getAppPath: () => process.cwd(), getName: () => "Nomi" },
  ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => void mock.handlers.set(channel, handler) },
}));
vi.mock("../ipcSenderGuard", () => ({ assertTrustedSender: () => undefined }));

const payload = { videoUrl: "", projectId: "" };
const source = () => path.join(mock.root, "assets", "clip.mp4");
const cached = (bucket: string) => {
  const dir = path.join(mock.root, ".nomi", "cache", bucket);
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};
const readUrl = (url: string) => fs.readFileSync(path.join(mock.root, ...decodeURIComponent(url).split("/").slice(4)), "utf8");
async function reopened() {
  vi.resetModules();
  mock.spawns.length = 0;
  return {
    ...(await import("./extractVideoFrame")),
    ...(await import("./extractAudioTrack")),
    ...(await import("./detectShotCuts")),
  };
}

// 项目用真主人建（测试世界只从主人取）。
let world: World;
let restore: () => void;
beforeEach(() => {
  vi.resetModules();
  world = buildWorld({ builtinSeeds: false, projects: [{ name: "cache", payload: {} }] });
  restore = world.activate();
  const project = world.projects[0] as { id: string };
  mock.root = path.join(world.projectsDir, fs.readdirSync(world.projectsDir)[0]);
  payload.projectId = project.id;
  payload.videoUrl = `nomi-local://asset/${project.id}/assets/clip.mp4`;
  mock.fail = false;
  fs.mkdirSync(path.join(mock.root, "assets"), { recursive: true });
  fs.writeFileSync(source(), "first cut");
});
afterEach(() => {
  restore();
  world.cleanup();
});

describe("重开项目用盘上那一份", () => {
  it("胶片条：第一次抽一次；重开后 FFmpeg 起 0 次、同一个地址、目录里还是 1 个", async () => {
    const first = await (await reopened()).extractVideoFilmstripToAsset(payload);
    expect(mock.spawns).toHaveLength(1);
    expect(readUrl(first.url)).toBe("made from first cut");
    const again = await (await reopened()).extractVideoFilmstripToAsset(payload);
    expect(mock.spawns).toHaveLength(0);
    expect(again.url).toBe(first.url);
    expect(cached("filmstrip")).toHaveLength(1);
  });

  it("声音：重开后 FFmpeg 起 0 次、1 个文件", async () => {
    const first = await (await reopened()).extractAudioTrack(payload);
    const again = await (await reopened()).extractAudioTrack(payload);
    expect(mock.spawns).toHaveLength(0);
    expect(again.url).toBe(first.url);
    expect(cached("audio-track")).toHaveLength(1);
  });

  it("切镜联系表：重开后只跑检测那一趟，联系表还是那 1 个", async () => {
    const first = await (await reopened()).detectShotCuts(payload);
    const again = await (await reopened()).detectShotCuts(payload);
    expect(mock.spawns).toHaveLength(1);
    expect(again.sheetUrl).toBe(first.sheetUrl);
    expect(cached("shot-cuts")).toHaveLength(1);
  });

  it("同名素材换了内容：重抽出新画面，旧的那份清掉", async () => {
    const first = await (await reopened()).extractVideoFilmstripToAsset(payload);
    fs.writeFileSync(source(), "second, longer cut");
    const next = await (await reopened()).extractVideoFilmstripToAsset(payload);
    expect(mock.spawns).toHaveLength(1);
    expect(next.url).not.toBe(first.url);
    expect(readUrl(next.url)).toBe("made from second, longer cut");
    expect(cached("filmstrip")).toHaveLength(1);
  });

  it("同时要同一份只抽一次；抽失败不留文件，下一次照常抽", async () => {
    const app = await reopened();
    mock.fail = true;
    await expect(app.extractVideoFilmstripToAsset(payload)).rejects.toThrow("ffmpeg");
    expect(cached("filmstrip")).toHaveLength(0);
    mock.fail = false;
    mock.spawns.length = 0;
    const [a, b] = await Promise.all([app.extractVideoFilmstripToAsset(payload), app.extractVideoFilmstripToAsset(payload)]);
    expect(mock.spawns).toHaveLength(1);
    expect(a.url).toBe(b.url);
  });
});

describe("旧版随机名缓存", () => {
  it("打开项目后清掉 20 个老文件；在用的缓存、别人的缓存、素材一个字节不动", async () => {
    const app = await reopened();
    const inUse = await app.extractVideoFilmstripToAsset(payload);
    const put = (relative: string) => {
      const target = path.join(mock.root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, relative);
      return target;
    };
    const legacy = Array.from({ length: 20 }, (_, i) => {
      const [bucket, ext] = ([["filmstrip", "jpg"], ["shot-cuts", "jpg"], ["audio-track", "mp3"]] as const)[i % 3];
      return put(`.nomi/cache/${bucket}/${bucket}-${(0xabc00000 + i).toString(16)}.${ext}`);
    });
    const kept = [put(".nomi/cache/transcripts/abc.json"), put(".nomi/cache/filmstrip/note.txt"), put("assets/filmstrip-abcdef01.jpg")];

    // eslint-disable-next-line no-restricted-syntax -- 模拟重开进程：要拿 resetModules 之后的新模块
    const { registerProjectsIpc } = await import("../projects/projectsIpc");
    const swept = new Promise<Record<string, string>>((resolve) => { mock.onSwept = resolve; });
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    registerProjectsIpc({
      registerSyncIpc: () => undefined, listProjects: async () => [], createProject: () => null,
      readProject: (id: string) => ({ id }), saveProject: () => null, deleteProject: async () => null,
      diagnoseProject: () => null, recoverProject: () => null,
    });
    expect(mock.handlers.get("nomi:projects:read-async")?.({}, payload.projectId)).toMatchObject({ id: payload.projectId });
    // 打开不等清扫。
    expect(legacy.every((file) => fs.existsSync(file))).toBe(true);
    await vi.advanceTimersByTimeAsync(3_000);
    vi.useRealTimers();
    expect((await swept).removed).toBe("20");
    expect(legacy.filter((file) => fs.existsSync(file))).toEqual([]);
    for (const file of kept) expect(fs.readFileSync(file, "utf8")).toBeTruthy();
    expect(readUrl(inUse.url)).toBe("made from first cut");
    expect(readUrl(payload.videoUrl)).toBe("first cut");
  });
});
