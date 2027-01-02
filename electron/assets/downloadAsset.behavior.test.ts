// downloadAssetToDisk 行为集成测（「下载改保存名闪退」根因修复的逻辑铁证）。
// 崩溃本身在 Windows 原生层、mac 复现不出；但根因修复的**逻辑分支**能在这里锁死：
//   ① 改名场景（对话框返回的 filePath ≠ 默认名）→ 写到用户改后的路径；
//   ② 父窗口：永不传（2026-08-12 根因——传父窗口=跨线程持有属主，搜狗输入法一打字整个 app 崩）；
//   ③ 单飞：对话框不再 modal，系统不替我们挡第二次点击，得自己挡，别开出两个原生对话框；
//   ④ 面包屑：进对话框前同步落盘，原生崩溃时日志最后一行就是崩点铁证；
//   ⑤ native/IO 异常 → 落 crashLog + 返回失败，绝不冒泡成 unhandledRejection；⑥ 取消不写盘。
// 「不许传父窗口」这条还有一条全仓扫描的结构闸：electron/nativeDialogParent.invariant.test.ts。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  getPath: vi.fn(),
  hardenedFetch: vi.fn(),
  logCrash: vi.fn(),
  logBreadcrumb: vi.fn(),
  remember: vi.fn(),
  writeFile: vi.fn(),
  readFile: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: mocks.getPath },
  dialog: { showSaveDialog: mocks.showSaveDialog },
}));
vi.mock("../hardenedFetch", () => ({ hardenedFetch: mocks.hardenedFetch, hardenedFetchDiagnostics: () => undefined }));
vi.mock("../crashLog", () => ({ logCrash: mocks.logCrash, logBreadcrumb: mocks.logBreadcrumb }));
vi.mock("../projects/repository", () => ({
  resolveProjectRelativePath: (p: string, r: string) => path.join(dir, "proj", p, r),
}));
vi.mock("./downloadPrefs", () => ({
  getLastDownloadDir: () => "",
  pickDownloadDir: (_last: string, downloads: string) => downloads,
  rememberDownloadDir: mocks.remember,
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    writeFile: (...args: Parameters<typeof actual.writeFile>) => mocks.writeFile(...args),
    readFile: (...args: Parameters<typeof actual.readFile>) => mocks.readFile(...args),
  };
});

import { desktopT } from "../desktopStrings";
import { downloadAssetToDisk, fetchAssetBytes } from "./downloadAsset";

let dir: string;

function seedLocalAsset(relativePath: string, content: Buffer | string): string {
  const full = path.join(dir, "proj", "p", relativePath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-save-result-"));
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.writeFile.mockImplementation((...args: Parameters<typeof fs.promises.writeFile>) => fs.promises.writeFile(...args));
  mocks.readFile.mockImplementation((...args: Parameters<typeof fs.promises.readFile>) => fs.promises.readFile(...args));
  mocks.hardenedFetch.mockResolvedValue({ bytes: Buffer.from([1, 2, 3, 4]) });
  mocks.getPath.mockReturnValue(dir);
  seedLocalAsset("assets/generated/rain-3.svg", "本地素材");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("downloadAssetToDisk — 下载改名闪退根因修复的逻辑分支", () => {
  it("没有系统下载目录时保留文件名，只有用户选择位置后才写出所选版本", async () => {
    const target = path.join(dir, "version.svg");
    mocks.getPath.mockImplementation(() => { throw new Error("Downloads folder unavailable"); });
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: true })
      .mockResolvedValueOnce({ canceled: false, filePath: target });
    const payload = { url: "nomi-local://asset/p/assets/generated/rain-3.svg", suggestedName: "rain" };
    await expect(downloadAssetToDisk(payload)).resolves.toEqual({ ok: false, canceled: true });
    expect(mocks.showSaveDialog).toHaveBeenCalledWith({ defaultPath: "rain.svg" });
    expect(fs.existsSync(target)).toBe(false);
    await expect(downloadAssetToDisk(payload)).resolves.toEqual({ ok: true, path: target });
    expect(fs.readFileSync(target, "utf8")).toBe("本地素材");
  });

  it("改名场景：写到用户改后的路径（filePath ≠ 默认名），不崩", async () => {
    const target = path.join(dir, "我改的名.png");
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });
    const r = await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "默认名" });
    expect(fs.readFileSync(target)).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(r).toEqual({ ok: true, path: target });
  });

  it("根因：永不给保存对话框传父窗口——只收一个 options 参数（跨线程属主=搜狗输入法闪退源）", async () => {
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: path.join(dir, "a.png") });
    await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "a" });
    const call = mocks.showSaveDialog.mock.calls[0];
    expect(call).toHaveLength(1);
    expect(call[0]).toHaveProperty("defaultPath");
  });

  it("面包屑：进对话框前先落盘 open，返回后落 closed（原生崩溃时最后一行=崩点）", async () => {
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: path.join(dir, "a.png") });
    await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "a" });
    const details = mocks.logBreadcrumb.mock.calls.map((c) => String(c[1]));
    expect(details[0]).toContain("save-dialog:open");
    expect(details[1]).toContain("save-dialog:closed");
  });

  // 对话框「还停在原生层没返回」的那一刻，正是真实闪退发生的时刻。用一个可控 deferred 停在那里，
  // 断言完再放行——不能让它永不 resolve，否则单飞闸会漏进后面的用例（模块级状态）。
  it("原生崩溃场景：对话框还没返回时 open 面包屑就已落盘 + 此时再点下载被单飞闸挡住", async () => {
    const target = path.join(dir, "a.png");
    let release: ((value: { canceled: boolean; filePath?: string }) => void) | undefined;
    mocks.showSaveDialog.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const first = downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "a" });
    await vi.waitFor(() => expect(mocks.showSaveDialog).toHaveBeenCalledOnce());

    // 崩点铁证：进程若在此刻消失，日志里已经有 open 这一行。
    expect(String(mocks.logBreadcrumb.mock.calls[0][1])).toContain("save-dialog:open");
    expect(mocks.logBreadcrumb.mock.calls.map((c) => String(c[1]))).not.toContain(
      expect.stringContaining("save-dialog:closed"),
    );

    const second = await downloadAssetToDisk({ url: "https://x.com/b.png", suggestedName: "b" });
    expect(second).toEqual({ ok: false, canceled: true });
    expect(mocks.showSaveDialog).toHaveBeenCalledOnce();

    release?.({ canceled: false, filePath: target });
    await expect(first).resolves.toEqual({ ok: true, path: target });
  });

  it("单飞闸用完即放：上一次结束后还能再下载（别把功能永久锁死）", async () => {
    mocks.showSaveDialog.mockResolvedValue({ canceled: true });
    await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "a" });
    await downloadAssetToDisk({ url: "https://x.com/b.png", suggestedName: "b" });
    expect(mocks.showSaveDialog).toHaveBeenCalledTimes(2);
  });

  it("对话框 native 异常 → 落 crashLog + 返回失败，绝不冒泡", async () => {
    mocks.showSaveDialog.mockRejectedValue(new Error("native crash"));
    const r = await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "a" });
    expect(mocks.logCrash).toHaveBeenCalledWith("assets:download", expect.any(Error));
    expect(r).toEqual({ ok: false });
  });

  it("用户取消 → {ok:false,canceled:true}，不写盘", async () => {
    const target = path.join(dir, "canceled.png");
    mocks.showSaveDialog.mockResolvedValue({ canceled: true });
    const r = await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "a" });
    expect(r).toEqual({ ok: false, canceled: true });
    expect(fs.existsSync(target)).toBe(false);
  });

  it("覆盖遇盘满保留旧件逐字节完整、清理暂存，下一次覆盖成功且权限照普通文件", async () => {
    const outDir = path.join(dir, "out");
    fs.mkdirSync(outDir);
    const target = path.join(outDir, "交付.png");
    const refFile = path.join(dir, "normal-ref.txt");
    fs.writeFileSync(refFile, "x");
    const normalMode = fs.statSync(refFile).mode & 0o777;
    fs.writeFileSync(target, "旧成品-完整字节");
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });
    const enospc = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });

    // 旧实现直接 fs.promises.writeFile 覆写 target；新实现走 atomically 调 fs.write 写同目录暂存。两路都拦以复现真盘满。
    mocks.writeFile.mockImplementationOnce(async (file: fs.PathLike) => {
      await fs.promises.writeFile(file, Buffer.from([1]));
      throw enospc;
    });
    const writeSpy = vi.spyOn(fs, "write").mockImplementationOnce(((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: NodeJS.ErrnoException | null) => void;
      process.nextTick(() => cb(enospc));
    }) as typeof fs.write);

    const failed = await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "交付" });
    writeSpy.mockRestore();

    expect(failed).toEqual({ ok: false });
    expect(fs.readFileSync(target, "utf8")).toBe("旧成品-完整字节");
    expect(fs.readdirSync(outDir)).toEqual(["交付.png"]);
    expect(mocks.remember).not.toHaveBeenCalled();

    const succeeded = await downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "交付" });
    expect(succeeded).toEqual({ ok: true, path: target });
    expect(fs.readFileSync(target)).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(fs.readdirSync(outDir)).toEqual(["交付.png"]);
    expect(mocks.remember).toHaveBeenCalledOnce();
    if (process.platform !== "win32") {
      expect(fs.statSync(target).mode & 0o777).toBe(normalMode);
      expect(fs.statSync(target).mode & 0o777).not.toBe(0o600);
    }
  });

  it("本地大视频流式写出不整份 readFile 进内存，权限照普通文件", async () => {
    const payload = Buffer.alloc(256 * 1024, 0x5a);
    seedLocalAsset("assets/generated/movie.mp4", payload);
    const outDir = path.join(dir, "video-out");
    fs.mkdirSync(outDir);
    const target = path.join(outDir, "movie.mp4");
    const refFile = path.join(dir, "normal-video-ref.txt");
    fs.writeFileSync(refFile, "x");
    const normalMode = fs.statSync(refFile).mode & 0o777;
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });

    const res = await downloadAssetToDisk({ url: "nomi-local://asset/p/assets/generated/movie.mp4", suggestedName: "movie" });

    expect(res).toEqual({ ok: true, path: target });
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(fs.readFileSync(target).equals(payload)).toBe(true);
    if (process.platform !== "win32") {
      expect(fs.statSync(target).mode & 0o777).toBe(normalMode);
    }
  });

  it("取回中连点只发一次，取回失败留住旧件并放闸，下一次能再存", async () => {
    const outDir = path.join(dir, "slow-out");
    fs.mkdirSync(outDir);
    const target = path.join(outDir, "结果.png");
    fs.writeFileSync(target, "原件不动");
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });
    let fail!: (reason: Error) => void;
    mocks.hardenedFetch.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));

    const first = downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "结果" });
    await vi.waitFor(() => expect(mocks.hardenedFetch).toHaveBeenCalledTimes(1));
    const duplicate = downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "结果" });
    fail(new Error("offline"));

    expect(await Promise.all([first, duplicate])).toEqual([
      { ok: false },
      { ok: false, canceled: true },
    ]);
    expect(mocks.hardenedFetch).toHaveBeenCalledTimes(1);
    expect(fs.readFileSync(target, "utf8")).toBe("原件不动");
    expect(fs.readdirSync(outDir)).toEqual(["结果.png"]);

    await expect(downloadAssetToDisk({ url: "https://x.com/a.png", suggestedName: "结果" }))
      .resolves.toEqual({ ok: true, path: target });
    expect(fs.readFileSync(target)).toEqual(Buffer.from([1, 2, 3, 4]));
  });

  it("第一份写到一半时，第二个地址照常能开框写成；同一地址再点不开第二个框也不重来", async () => {
    const firstTarget = path.join(dir, "大片.mp4");
    const secondTarget = path.join(dir, "第二张.png");
    mocks.showSaveDialog
      .mockResolvedValueOnce({ canceled: false, filePath: firstTarget })
      .mockResolvedValueOnce({ canceled: false, filePath: secondTarget });
    let finishFirst!: (value: { bytes: Buffer }) => void;
    mocks.hardenedFetch
      .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
      .mockResolvedValueOnce({ bytes: Buffer.from("图2字节") });

    const first = downloadAssetToDisk({ url: "https://x.com/big-video.mp4", suggestedName: "大片" });
    try {
      await vi.waitFor(() => expect(mocks.hardenedFetch).toHaveBeenCalledTimes(1));

      // 同一个地址正在写：再点不开第二个框，不发第二次请求。
      await expect(downloadAssetToDisk({ url: "https://x.com/big-video.mp4", suggestedName: "大片" }))
        .resolves.toEqual({ ok: false, canceled: true });
      expect(mocks.showSaveDialog).toHaveBeenCalledTimes(1);
      expect(mocks.hardenedFetch).toHaveBeenCalledTimes(1);

      // 另一个地址：照常开框、照常写完。
      await expect(downloadAssetToDisk({ url: "https://x.com/second.png", suggestedName: "第二张" }))
        .resolves.toEqual({ ok: true, path: secondTarget });
      expect(mocks.showSaveDialog).toHaveBeenCalledTimes(2);
      expect(fs.readFileSync(secondTarget, "utf8")).toBe("图2字节");
    } finally {
      finishFirst({ bytes: Buffer.from("大片字节") });
      await first;
    }
    await expect(first).resolves.toEqual({ ok: true, path: firstTarget });
    expect(fs.readFileSync(firstTarget, "utf8")).toBe("大片字节");
  });

  it("回包被上限截断（truncated: true）时拒绝落盘，旧件不动、新目标不建、自动另存取字节也拒", async () => {
    const outDir = path.join(dir, "trunc-out");
    fs.mkdirSync(outDir);
    const existing = path.join(outDir, "已有.mp4");
    const fresh = path.join(outDir, "新建.mp4");
    fs.writeFileSync(existing, "完整原件");
    mocks.hardenedFetch.mockImplementation(async (_url: string, opts?: { onChunk?: (c: Uint8Array) => Promise<void> }) => {
      if (opts?.onChunk) await opts.onChunk(new Uint8Array([9, 8, 7]));
      return { bytes: Buffer.from([9, 8, 7]), truncated: true };
    });

    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: existing });
    await expect(downloadAssetToDisk({ url: "https://x.com/huge.mp4", suggestedName: "已有" }))
      .resolves.toEqual({ ok: false });
    expect(fs.readFileSync(existing, "utf8")).toBe("完整原件");
    expect(fs.readdirSync(outDir)).toEqual(["已有.mp4"]);

    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: fresh });
    await expect(downloadAssetToDisk({ url: "https://x.com/huge2.mp4", suggestedName: "新建" }))
      .resolves.toEqual({ ok: false });
    expect(fs.existsSync(fresh)).toBe(false);
    expect(fs.readdirSync(outDir)).toEqual(["已有.mp4"]);

    await expect(fetchAssetBytes("https://x.com/huge3.mp4")).rejects.toThrow(/truncated/i);
  });

  it("不支持的资源地址与本地非文件源统一走 desktopT 报错", async () => {
    await expect(fetchAssetBytes("ftp://example.com/a.png")).rejects.toThrow(desktopT("assets.unsupportedAddress"));
    await expect(downloadAssetToDisk({ url: "ftp://example.com/a.png", suggestedName: "bad" }))
      .resolves.toEqual({ ok: false });
    expect(mocks.logCrash).toHaveBeenCalledWith(
      "assets:download",
      expect.objectContaining({ message: desktopT("assets.unsupportedAddress") }),
    );

    const folderAsAsset = path.join(dir, "proj", "p", "assets", "generated", "dir-not-file");
    fs.mkdirSync(folderAsAsset, { recursive: true });
    mocks.logCrash.mockClear();
    await expect(downloadAssetToDisk({ url: "nomi-local://asset/p/assets/generated/dir-not-file", suggestedName: "dir" }))
      .resolves.toEqual({ ok: false });
    expect(mocks.logCrash).toHaveBeenCalledWith(
      "assets:download",
      expect.objectContaining({ message: desktopT("assets.sourceMissing") }),
    );
  });
});
