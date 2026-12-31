// 画布预览住在落盘边界：谁把图片/视频放进项目，谁就顺手派生一份 ≤1024 长边的预览
// （图片缩略 / 视频首帧 poster）。源文件原样保留；画布只挂预览，编辑/导出/大图仍读源。
// 真 ffmpeg/ffprobe（与生产同一条 resolveFfmpegPath），不 mock 探测——alpha 判定靠真实 pix_fmt。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { probeMediaMetadata } from "../export/mediaProbe";
import type { AssetRequestProgress } from "../shared/assets/assetLocalizationEvent";
import { readMemoryPreview, isStoredAssetPreviewPath, attachStoredAssetPreview, createStoredAssetPreview, pixelFormatHasAlpha, PREVIEW_LONG_EDGE_PX } from "./assetPreview";
import { readAssetSidecarMeta } from "./assetSidecar";

vi.mock("./assetEvents", () => ({ broadcastAssetsUpdated: vi.fn(), broadcastAssetLocalizationStarted: vi.fn(), broadcastAssetImportProgress: vi.fn() }));

const tempRoots: string[] = [];
let mockedDocumentsRoot = "";
let mockedUserDataRoot = "";
const decodePng = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  nativeImage: { createFromBuffer: decodePng },
  app: {
    getPath: (name: string) => (name === "documents" ? mockedDocumentsRoot : mockedUserDataRoot),
    getAppPath: () => process.cwd(),
  },
}));

function makeTempDir(name = "nomi-asset-preview-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function synthesize(source: string, args: string[]): Buffer {
  const result = spawnSync(resolveFfmpegPath(), [
    "-hide_banner", "-v", "error", "-f", "lavfi", "-i", source, ...args, "pipe:1",
  ], { maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`fixture synthesize failed: ${result.stderr}`);
  return result.stdout;
}

const BIG_JPEG = synthesize("color=c=blue:s=1600x900", ["-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg"]);
const BIG_RGBA_PNG = synthesize("color=c=red@0.5:s=1600x900,format=rgba", ["-frames:v", "1", "-f", "image2pipe", "-c:v", "png"]);
const SMALL_PNG = synthesize("color=c=green:s=640x360", ["-frames:v", "1", "-f", "image2pipe", "-c:v", "png"]);
const CLIP_MP4 = synthesize("testsrc2=s=1280x720:r=24", ["-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov"]);

beforeEach(() => {
  mockedDocumentsRoot = makeTempDir("nomi-asset-preview-documents-");
  mockedUserDataRoot = makeTempDir("nomi-asset-preview-user-data-");
  vi.stubEnv("NOMI_PROJECTS_DIR", undefined);
});

afterEach(() => {
  vi.stubEnv("NOMI_PROJECTS_DIR", undefined);
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("pixelFormatHasAlpha", () => {
  it("names the alpha-carrying ffprobe families, nothing else", () => {
    for (const format of ["rgba", "bgra", "argb", "abgr", "ya8", "ya16le", "yuva420p", "gbrap", "pal8", "rgba64le"]) expect(pixelFormatHasAlpha(format)).toBe(true);
    for (const format of ["rgb24", "yuv420p", "yuvj420p", "yuv420p10le", "gray", "gbrp", undefined, ""]) expect(pixelFormatHasAlpha(format)).toBe(false);
  });
});

describe("createStoredAssetPreview", () => {
  it("导入时只对实际解码尺寸相符的小静态 PNG 省掉进程探测", async () => {
    const file = path.join(makeTempDir(), "local.png");
    fs.writeFileSync(file, SMALL_PNG);
    const media = await import("../export/mediaProbe");
    const probe = vi.spyOn(media, "probeMediaMetadata");
    decodePng.mockReturnValue({ getSize: () => ({ width: 640, height: 360 }) });
    try {
      expect(await createStoredAssetPreview(file, "image/png", { localImport: true })).toEqual({ width: 640, height: 360 });
      expect(probe).not.toHaveBeenCalled();
      expect(decodePng).toHaveBeenCalledWith(SMALL_PNG);
      decodePng.mockReturnValue({ getSize: () => ({ width: 0, height: 0 }) });
      await createStoredAssetPreview(file, "image/png", { localImport: true });
      expect(probe).toHaveBeenCalledTimes(1);
      for (const bytes of [BIG_RGBA_PNG, BIG_JPEG, SMALL_PNG.subarray(0, 24), SMALL_PNG.subarray(0, 35), ...["acTL", "eXIf"].map(tag =>
        Buffer.concat([SMALL_PNG.subarray(0, 33), Buffer.from(tag), SMALL_PNG.subarray(33)]))]) {
        fs.writeFileSync(file, bytes);
        await createStoredAssetPreview(file, "image/png", { localImport: true });
      }
      expect(decodePng).toHaveBeenCalledTimes(2);
      expect(probe).toHaveBeenCalledTimes(7);
    } finally {
      probe.mockRestore();
      decodePng.mockReset();
    }
  });

  it("scales an oversized jpeg to a 1024 long-edge .preview.jpg next to the untouched source", async () => {
    const dir = makeTempDir();
    const source = path.join(dir, "big.jpg");
    fs.writeFileSync(source, BIG_JPEG);
    const preview = await createStoredAssetPreview(source, "image/jpeg");
    expect(preview.previewPath).toBe(path.join(dir, "big.jpg.preview.jpg"));
    expect(preview).toMatchObject({ width: 1600, height: 900 });
    expect(fs.readFileSync(source)).toEqual(BIG_JPEG);
    expect((await probeMediaMetadata(preview.previewPath!)).width).toBe(PREVIEW_LONG_EDGE_PX);
  });

  it("keeps alpha: an RGBA source derives .preview.png whose pixel format still carries alpha", async () => {
    const dir = makeTempDir();
    const source = path.join(dir, "cutout.png");
    fs.writeFileSync(source, BIG_RGBA_PNG);
    const preview = await createStoredAssetPreview(source, "image/png");
    expect(preview.previewPath).toBe(path.join(dir, "cutout.png.preview.png"));
    expect(pixelFormatHasAlpha((await probeMediaMetadata(preview.previewPath!)).pixelFormat)).toBe(true);
  });

  it("does not duplicate a source that already fits the preview edge (source is the preview)", async () => {
    const dir = makeTempDir();
    const source = path.join(dir, "small.png");
    fs.writeFileSync(source, SMALL_PNG);
    const preview = await createStoredAssetPreview(source, "image/png");
    expect(preview.previewPath).toBeUndefined();
    expect(preview).toMatchObject({ width: 640, height: 360 });
    expect(fs.readdirSync(dir)).toEqual(["small.png"]);
  });

  it("extracts a first-frame poster for video so the canvas can mount an <img> before any <video>", async () => {
    const dir = makeTempDir();
    const source = path.join(dir, "clip.mp4");
    fs.writeFileSync(source, CLIP_MP4);
    const preview = await createStoredAssetPreview(source, "video/mp4");
    expect(preview.previewPath).toBe(path.join(dir, "clip.mp4.preview.jpg"));
    expect(preview).toMatchObject({ width: 1280, height: 720 });
    expect(preview.durationSeconds).toBeGreaterThan(0.5);
    expect((await probeMediaMetadata(preview.previewPath!)).width).toBe(PREVIEW_LONG_EDGE_PX);
  });

  it("returns no preview (never throws) for formats ffprobe cannot decode, e.g. svg", async () => {
    const dir = makeTempDir();
    const source = path.join(dir, "vector.svg");
    fs.writeFileSync(source, "<svg xmlns='http://www.w3.org/2000/svg' width='2000' height='2000'></svg>");
    expect(await createStoredAssetPreview(source, "image/svg+xml")).toEqual({});
    expect(fs.readdirSync(dir)).toEqual(["vector.svg"]);
  });
});

describe("attachStoredAssetPreview", () => {
  function storedRecord(dir: string, fileName: string, bytes: Buffer, contentType: string) {
    const projectDir = path.join(dir, "project");
    fs.mkdirSync(path.join(projectDir, "assets", "generated"), { recursive: true });
    const absolutePath = path.join(projectDir, "assets", "generated", fileName);
    fs.writeFileSync(absolutePath, bytes);
    return {
      id: "asset-1",
      projectId: "project-1",
      data: { url: `nomi-local://asset/project-1/assets/generated/${fileName}`, relativePath: `assets/generated/${fileName}`, absolutePath, contentType },
    };
  }

  it("adds thumbnailRelativePath / thumbnailUrl / width / height and persists them in the sidecar", async () => {
    const record = storedRecord(makeTempDir(), "render.jpg", BIG_JPEG, "image/jpeg");
    const attached = await attachStoredAssetPreview(record);
    expect(attached.data).toMatchObject({
      thumbnailRelativePath: "assets/generated/render.jpg.preview.jpg",
      thumbnailUrl: "nomi-local://asset/project-1/assets/generated/render.jpg.preview.jpg",
      width: 1600,
      height: 900,
    });
    expect(readAssetSidecarMeta(record.data.absolutePath)).toMatchObject({ thumbnailRelativePath: "assets/generated/render.jpg.preview.jpg", width: 1600, height: 900 });
  });

  it("reuses the sidecar registration on the second call instead of re-encoding", async () => {
    const record = storedRecord(makeTempDir(), "render.jpg", BIG_JPEG, "image/jpeg");
    const first = await attachStoredAssetPreview(record);
    const previewPath = path.join(path.dirname(record.data.absolutePath), "render.jpg.preview.jpg");
    const mtime = fs.statSync(previewPath).mtimeMs;
    const second = await attachStoredAssetPreview(record);
    expect(second.data.thumbnailRelativePath).toBe(first.data.thumbnailRelativePath);
    expect(fs.statSync(previewPath).mtimeMs).toBe(mtime);
  });

  it("leaves non-stored records (nomi-local reference stubs, audio) untouched", async () => {
    const stub = { id: "ref", projectId: "project-1", data: { url: "nomi-local://asset/project-1/x.png", kind: "local" } };
    expect(await attachStoredAssetPreview(stub)).toEqual(stub);
    const audio = storedRecord(makeTempDir(), "voice.wav", Buffer.alloc(64), "audio/wav");
    expect((await attachStoredAssetPreview(audio)).data.thumbnailUrl).toBeUndefined();
  });
});

describe("import boundaries derive the same preview", () => {
  it("rechecks the committed project copy for this attempt and never follows a foreign source", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const { unverifiedLocalUploads } = await import("./localAssetFile");
    const rootPath = makeTempDir();
    const project = createProject({ rootPath, name: "Paused drop", payload: {} });
    const source = path.join(makeTempDir(), "proof.jpg");
    fs.writeFileSync(source, BIG_JPEG);
    const { data } = await importLocalFile({
      projectId: project.id, ownerNodeId: "card-1", importAttemptId: "drop-1", fileName: "proof.jpg",
      sourcePath: source, contentType: "image/jpeg",
    }, { allowSourcePath: true }) as { data: { absolutePath: string; url: string } };
    expect(readAssetSidecarMeta(data.absolutePath)).toMatchObject({ ownerNodeId: "card-1", importAttemptId: "drop-1" });
    const foreign = data.url.replace(encodeURIComponent(project.id), "another-project");
    expect(await unverifiedLocalUploads(project.id, [data.url, foreign, source])).toEqual([foreign, source]);
    expect(path.relative(rootPath, data.absolutePath).split(path.sep).slice(0, 3)).toEqual(["assets", "imported", "sha256"]);
    // Change one byte without changing length. The source and its project copy are separate files.
    const changed = Buffer.from(BIG_JPEG);
    changed[32] = changed[32]! ^ 1;
    fs.writeFileSync(data.absolutePath, changed);
    expect(await unverifiedLocalUploads(project.id, [data.url])).toEqual([data.url]);
    fs.writeFileSync(data.absolutePath, BIG_JPEG.subarray(0, 24));
    expect(await unverifiedLocalUploads(project.id, [data.url])).toEqual([data.url]);
    expect(fs.readFileSync(source)).toEqual(BIG_JPEG);
  });

  it("导入开始后替换同名原件，不拿旧图预览发布新文件", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const { listProjectAssets } = await import("./projectAssetStore");
    const projectRoot = makeTempDir();
    const project = createProject({ rootPath: projectRoot, name: "Replaced source", payload: {} });
    const source = path.join(makeTempDir(), "take.png");
    const retained = source + ".old";
    fs.writeFileSync(source, SMALL_PNG);
    const send = vi.fn(() => {
      if (fs.existsSync(retained)) return;
      fs.renameSync(source, retained);
      fs.writeFileSync(source, SMALL_PNG);
    });
    await expect(importLocalFile({
      projectId: project.id, sourcePath: source, fileName: "take.png", contentType: "image/png",
    }, { allowSourcePath: true, requestProgress: { requestId: "replaced", send } }))
      .rejects.toThrow("source file is unavailable");
    expect(send).toHaveBeenCalled();
    expect(fs.readFileSync(retained)).toEqual(SMALL_PNG);
    expect(fs.readFileSync(source)).toEqual(SMALL_PNG);
    expect(listProjectAssets({ projectId: project.id }).items).toHaveLength(0);
    expect(fs.readdirSync(projectRoot).some(file => file.startsWith(".nomi-upload-"))).toBe(false);
  });

  it("预览探测只打开项目快照，用户在探测前换件不会改变封面或入库原件", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const media = await import("../export/mediaProbe");
    const root = makeTempDir();
    const project = createProject({ rootPath: root, name: "Snapshot preview", payload: {} });
    const source = path.join(makeTempDir(), "take.jpg");
    fs.writeFileSync(source, BIG_JPEG);
    const send = vi.fn();
    const read = media.probeMediaMetadata;
    const probe = vi.spyOn(media, "probeMediaMetadata").mockImplementation(async (file, options) => {
      if (!fs.existsSync(source + ".old")) {
        fs.renameSync(source, source + ".old");
        fs.writeFileSync(source, SMALL_PNG);
      }
      return read(file, options);
    });
    try {
      const [result] = await Promise.allSettled([importLocalFile({
        projectId: project.id, sourcePath: source, fileName: "take.jpg", contentType: "image/jpeg",
      }, { allowSourcePath: true, requestProgress: { requestId: "pick-jpg", send } })]);
      expect(probe).toHaveBeenCalledOnce();
      expect(path.relative(root, probe.mock.calls[0]![0]).split(path.sep)[0]).toMatch(/^\.nomi-upload-/);
      expect(result).toMatchObject({ status: "fulfilled", value: { data: { width: 1600, height: 900, previewState: "ready" } } });
      const stored = (result as PromiseFulfilledResult<{ data: { absolutePath: string } }>).value.data;
      expect(fs.readFileSync(stored.absolutePath).equals(BIG_JPEG)).toBe(true);
      expect(fs.readFileSync(source + ".old").equals(BIG_JPEG)).toBe(true);
      expect(fs.readFileSync(source).equals(SMALL_PNG)).toBe(true);
      expect(send.mock.calls.filter(([event]) => event.previewUrl)).toHaveLength(1);
      expect(fs.readdirSync(root).some(file => file.startsWith(".nomi-upload-"))).toBe(false);
    } finally {
      probe.mockRestore();
    }
  });

  it("无节点的大视频在允许写入主资产前即可交出一张封面和时长，失败清空暂存", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const { broadcastAssetImportProgress } = await import("./assetEvents");
    const runtime = await import("../runtime");
    const root = makeTempDir();
    const project = createProject({ rootPath: root, name: "Import request", payload: {} });
    const source = path.join(makeTempDir(), "private.mp4");
    fs.writeFileSync(source, CLIP_MP4);
    vi.mocked(broadcastAssetImportProgress).mockClear();
    const stop = new AbortController();
    const blocked = new Error("stop before publication");
    let countAtPoster: number | undefined;
    const send = vi.fn((event: AssetRequestProgress) => {
      if (!event.previewUrl) return;
      countAtPoster = runtime.listProjectAssets({ projectId: project.id }).items.length;
      stop.abort(blocked);
    });
    await expect(importLocalFile({
      projectId: project.id, sourcePath: source, fileName: "private.mp4", contentType: "application/octet-stream",
    }, { allowSourcePath: true, signal: stop.signal, requestProgress: { requestId: "pick-A", send } })).rejects.toBe(blocked);
    expect(countAtPoster).toBe(0);
    const events = send.mock.calls.map(([event]) => event);
    expect(events[0]).toEqual({
      projectId: project.id, nodeId: "", requestId: "pick-A", phase: "preparing", totalBytes: CLIP_MP4.length,
    });
    const facts = events.findIndex(event => (event.durationSeconds ?? 0) > 0.5);
    const copied = events.findIndex(event => event.phase === "copying" && event.ratio === 1);
    expect(copied).toBeGreaterThan(0);
    expect(facts).toBeGreaterThan(copied);
    expect(events[facts]).toMatchObject({ width: 1280, height: 720 });
    expect(events.findIndex(event => event.previewUrl)).toBeGreaterThan(facts);
    expect(events.filter(event => event.previewUrl).map(event => event.previewUrl)).toEqual([
      expect.stringMatching(/^data:image\/jpeg;base64,/),
    ]);
    expect(JSON.stringify(events)).not.toMatch(/private\.mp4|previewPath|absolutePath|sourcePath|\.nomi-upload-|copiedBytes/);
    expect(broadcastAssetImportProgress).not.toHaveBeenCalled();
    expect(fs.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => file.includes(".nomi-upload-"))).toEqual([]);
    expect(runtime.listProjectAssets({ projectId: project.id }).items).toHaveLength(0);
    expect(fs.readFileSync(source)).toEqual(CLIP_MP4);
  });

  it("keeps the announced frame readable after adoption and repeat imports; cleans every prepared file", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const { broadcastAssetImportProgress } = await import("./assetEvents");
    const { handleNomiLocalRequest } = await import("../protocol/localProtocol");
    const projectRoot = makeTempDir();
    const project = createProject({ rootPath: projectRoot, name: "Preview lifetime", payload: {} });
    const source = path.join(makeTempDir(), "photo.jpg");
    fs.writeFileSync(source, BIG_JPEG);
    const getPreview = (url: string) => url.startsWith("nomi-local:")
      ? handleNomiLocalRequest(new Request(url))
      : fetch(url);
    for (let attempt = 0; attempt < 2; attempt++) {
      vi.mocked(broadcastAssetImportProgress).mockClear();
      const record = await importLocalFile({
        projectId: project.id, ownerNodeId: "node-1", fileName: "photo.jpg",
        sourcePath: source, contentType: "image/jpeg",
      }, { allowSourcePath: true }) as { data: { thumbnailUrl: string } };
      const urls = vi.mocked(broadcastAssetImportProgress).mock.calls.flatMap(([event]) => event.previewUrl ? [event.previewUrl] : []);
      expect(urls.length).toBeGreaterThan(0);
      const progressImage = await getPreview(urls[0]!);
      expect(progressImage.status).toBe(200);
      const finalImage = await getPreview(record.data.thumbnailUrl);
      expect(finalImage.status).toBe(200);
      const bytes = Buffer.from(await progressImage.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(0);
      expect(Buffer.from(await finalImage.arrayBuffer())).toEqual(bytes);
      expect(urls).toHaveLength(1);
      const files = fs.readdirSync(projectRoot, { recursive: true, encoding: "utf8" });
      expect(files.filter(file => file.split(path.sep).some(part => part.startsWith(".nomi-upload-") || part === ".import-previews"))).toEqual([]);
    }
  });

  it("rejects header-only PNGs before publication in a mixed native batch and on paste, leaving all source files intact", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const { importLocalFilePaths } = await import("./localFileCopy");
    const { listProjectAssets } = await import("./projectAssetStore");
    const decoder = await import("./generatedMediaDecode");
    const project = createProject({ rootPath: makeTempDir(), name: "Import", payload: {} });
    const incoming = makeTempDir();
    const cut = SMALL_PNG.subarray(0, 24);
    expect(cut.toString("hex")).toBe("89504e470d0a1a0a0000000d494844520000028000000168");
    const originals = [SMALL_PNG, cut, BIG_RGBA_PNG];
    const paths = originals.map((bytes, index) => {
      const source = path.join(incoming, "shot-" + index + ".png");
      fs.writeFileSync(source, bytes);
      return source;
    });
    const inspect = vi.spyOn(decoder, "inspectMediaDecode");
    try {
      const batch = await importLocalFilePaths(project.id, paths);
      expect(batch.rejected).toEqual([{ fileName: "shot-1.png", rejection: { reason: "decode-failed" } }]);
      expect(batch.failedCount).toBe(0);
      expect(batch.created).toHaveLength(2);
      expect(inspect).toHaveBeenCalledOnce();
      const checked = inspect.mock.calls[0]![0];
      expect(checked).toMatchObject({ kind: "image", byteLength: cut.length });
      expect(paths).not.toContain(checked.stagedPath);
      expect(fs.existsSync(checked.stagedPath)).toBe(false);

      await expect(importLocalFile({ projectId: project.id, bytes: cut, fileName: "paste.png", contentType: "image/png" }))
        .rejects.toMatchObject({ name: "MediaImportRejectedError", rejection: { reason: "decode-failed" } });
      expect(listProjectAssets({ projectId: project.id }).items.map((item) => item.name).sort()).toEqual(["shot-0.png", "shot-2.png"]);
      paths.forEach((source, index) => expect(fs.readFileSync(source)).toEqual(originals[index]));
      expect(fs.readdirSync(incoming).sort()).toEqual(["shot-0.png", "shot-1.png", "shot-2.png"]);
    } finally {
      inspect.mockRestore();
    }
  });

  it("checks an empty native decode against the actual snapshot, even with intact IEND, without treating an unavailable decoder as a verdict", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const { listProjectAssets } = await import("./projectAssetStore");
    const project = createProject({ rootPath: makeTempDir(), name: "Confirm", payload: {} });
    const decoder = await import("./generatedMediaDecode");
    const inspect = vi.spyOn(decoder, "inspectMediaDecode");
    const input = { projectId: project.id, fileName: "source.png", contentType: "image/png" };
    // Real PNG chunks with a valid IHDR and IEND, but no image data.
    const noPixels = Buffer.concat([SMALL_PNG.subarray(0, 33), SMALL_PNG.subarray(-12)]);
    const sourcePath = path.join(makeTempDir(), input.fileName);
    fs.writeFileSync(sourcePath, noPixels);
    decodePng.mockReturnValue({ isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) });
    const rejected = { rejection: { reason: "decode-failed" } };
    try {
      await expect(importLocalFile({ ...input, bytes: noPixels })).rejects.toMatchObject(rejected);
      await expect(importLocalFile({ ...input, sourcePath, ownerNodeId: "card" }, { allowSourcePath: true })).rejects.toMatchObject(rejected);
      await expect(importLocalFile({ ...input, sourcePath }, { allowSourcePath: true })).rejects.toMatchObject(rejected);
      expect(inspect).toHaveBeenCalledTimes(3);
      expect(inspect.mock.calls.every(([request]) => request.stagedPath !== sourcePath)).toBe(true);
      expect(fs.readFileSync(sourcePath)).toEqual(noPixels);
      expect(listProjectAssets({ projectId: project.id }).items).toHaveLength(0);

      // The native decoder can itself be wrong. A real frame from FFmpeg wins.
      await expect(importLocalFile({ ...input, bytes: SMALL_PNG })).resolves.toMatchObject({ data: { contentType: "image/png" } });
      expect(inspect).toHaveBeenCalledTimes(4);
      decodePng.mockImplementation(() => { throw new Error("native decoder offline"); });
      await expect(importLocalFile({ ...input, bytes: SMALL_PNG })).resolves.toMatchObject({ data: { contentType: "image/png" } });
      expect(inspect).toHaveBeenCalledTimes(4);
    } finally {
      inspect.mockRestore();
      decodePng.mockReset();
    }
  });

  it("requires a negative image verdict, even if a preview fails or there are extra bytes after IEND", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const project = createProject({ rootPath: makeTempDir(), name: "Import", payload: {} });
    const media = await import("../export/mediaProbe");
    const decoder = await import("./generatedMediaDecode");
    const probe = vi.spyOn(media, "probeMediaMetadata").mockRejectedValue(new Error("temporarily unavailable"));
    const inspect = vi.spyOn(decoder, "inspectMediaDecode").mockResolvedValueOnce({ verdict: "unverified", reason: "timeout", message: "" });
    try {
      const upload = (fileName: string, contentType: string, bytes: Buffer) =>
        importLocalFile({ projectId: project.id, fileName, contentType, bytes });
      for (const suffix of ["A", "B"]) {
        const bytes = Buffer.concat([SMALL_PNG, Buffer.from(suffix)]);
        await expect(upload(suffix + ".png", "image/png", bytes)).resolves.toMatchObject({ data: { contentType: "image/png" } });
      }
      expect(inspect).toHaveBeenCalledTimes(2);
      expect(probe).toHaveBeenCalled();
      await expect(upload("drawing.svg", "image/svg+xml", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>')))
        .resolves.toMatchObject({ data: { contentType: "image/svg+xml" } });
      const gif = synthesize("testsrc2=s=32x32:r=2", ["-frames:v", "2", "-f", "gif"]);
      await expect(upload("motion.gif", "image/gif", gif)).resolves.toMatchObject({ data: { contentType: "image/gif" } });
      expect(inspect).toHaveBeenCalledTimes(2);
    } finally {
      inspect.mockRestore();
      probe.mockRestore();
    }
  });

  it("publishes bounded local PNG dimensions with the original and still repairs old records", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const sidecar = await import("./assetSidecar");
    const project = createProject({ rootPath: makeTempDir(), name: "Preview", payload: {} });
    const upload = () => importLocalFile({
      projectId: project.id, bytes: SMALL_PNG, fileName: "photo.png", contentType: "image/png",
    }) as Promise<{ id: string; data: { absolutePath: string } }>;
    const read = vi.spyOn(sidecar, "readAssetSidecarMeta");
    const merge = vi.spyOn(sidecar, "mergeAssetSidecarMeta");
    const dimensions = { width: 640, height: 360 };
    decodePng.mockReturnValue({ getSize: () => dimensions });
    try {
      const { id, data } = await upload();
      expect(data).toMatchObject({ ...dimensions, previewState: "source" });
      expect(read).not.toHaveBeenCalled();
      expect(merge).not.toHaveBeenCalled();
      const file = data.absolutePath + ".meta";
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      expect(saved).toMatchObject(dimensions);
      delete saved.width;
      delete saved.height;
      fs.writeFileSync(file, JSON.stringify(saved));
      expect(await upload()).toMatchObject({ id, data: { ...dimensions, previewState: "source" } });
      expect(merge).toHaveBeenCalledOnce();
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ ...saved, ...dimensions });
    } finally {
      decodePng.mockReset();
      read.mockRestore();
      merge.mockRestore();
    }
  });

  it("importLocalFile (bytes) and localizeTaskAsset (remote) both hand the canvas a distinct preview", async () => {
    const { createProject } = await import("../projects/repository");
    const { importLocalFile } = await import("./localFileImport");
    const { listProjectAssets } = await import("./projectAssetStore");
    const project = createProject({ rootPath: makeTempDir("nomi-asset-preview-project-"), name: "Preview", payload: {} });
    const record = (await importLocalFile({ projectId: project.id, bytes: BIG_RGBA_PNG, fileName: "photo.png", contentType: "image/png" })) as {
      data: { url: string; thumbnailUrl?: string; width?: number; height?: number };
    };
    expect(record.data.thumbnailUrl).toMatch(/photo\.png\.preview\.png$/);
    expect(record.data.thumbnailUrl).not.toBe(record.data.url);
    expect(record.data).toMatchObject({ width: 1600, height: 900 });
    const video = (await importLocalFile({ projectId: project.id, bytes: CLIP_MP4, fileName: "clip.mp4", contentType: "video/mp4" })) as {
      data: { url: string; thumbnailUrl?: string; durationSeconds?: number };
    };
    expect(video.data.thumbnailUrl).toMatch(/clip\.mp4\.preview\.jpg$/);
    expect(video.data.durationSeconds).toBeGreaterThan(0.5);
    // 预览是派生物，不进素材库列表；源两份都在。
    const listed = listProjectAssets({ projectId: project.id }).items.map((item) => item.name);
    expect(listed.some((name) => name.includes(".preview."))).toBe(false);
    expect(listed).toEqual(expect.arrayContaining(["photo.png", "clip.mp4"]));
  });
});

it("keeps preview-named originals visible and gives each video its own poster", async () => {
  const dir = makeTempDir();
  expect(isStoredAssetPreviewPath(path.join(dir, "campaign.preview.final.mp4"))).toBe(false);
  const files = ["shot.mp4", "shot.mov"].map(name => path.join(dir, name));
  for (const file of files) fs.writeFileSync(file, CLIP_MP4);
  const posters = await Promise.all(files.map(file => createStoredAssetPreview(file, "video/mp4")));
  expect(posters.map(p => p.previewPath)).toEqual(files.map(file => file + ".preview.jpg"));
  for (const poster of posters) expect(isStoredAssetPreviewPath(poster.previewPath!)).toBe(true);
});

it("retries an unchanged file after a transient probe failure", async () => {
  const file = path.join(makeTempDir(), "try.jpg");
  fs.writeFileSync(file, BIG_JPEG);
  const probe = vi.spyOn(await import("../export/mediaProbe"), "probeMediaMetadata").mockRejectedValueOnce(new Error("busy"));
  try {
    expect((await readMemoryPreview(file, "image/jpeg")).previewState).toBe("missing");
    expect((await readMemoryPreview(file, "image/jpeg")).previewState).toBe("ready");
  } finally { probe.mockRestore(); }
});
