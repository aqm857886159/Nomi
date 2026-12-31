// V-1208-6 的兜底一半：进程退出 / 崩溃来不及收的暂存（.nomi-upload-*），下次打开项目时就收——
// 判据是「主人进程还在不在」，不是只看年龄（以前不足十分钟的残留要等下一次导入、而且只在导入入口才扫）。
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const opened = vi.hoisted(() => ({ root: "" }));
vi.mock("../projects/repository", async (importOriginal) => ({
  ...await importOriginal<object>(),
  projectDirById: () => opened.root || null,
  readProjectAsync: async (projectId: string) => ({ id: projectId }),
}));

const work = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-staging-sweep-"));
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

const { createUploadStagingDir, createUploadStagingDirSync, reapAbandonedUploadStaging, removeScratchAfterUse, removeScratchAfterUseSync, sweepAbandonedUploadStaging, writePhotoScratch } = await import("./scratchCleanup");
const { readProjectForOpening } = await import("../projects/projectOpenRead");

// A real allocator in another process. Hold its work open until the parent finishes both sweeps.
async function otherProcess(root: string, prepareVideo = false) {
  const child = spawn(process.execPath, ["--require", "tsx/cjs", "-e", [
    "const {createUploadStagingDirSync, prepareVideoOutput} = require('./electron/assets/scratchCleanup.ts')",
    "const dir = createUploadStagingDirSync(process.argv[1])",
    "require('node:fs').writeFileSync(require('node:path').join(dir, 'content'), 'partial')",
    "const ready = process.argv[2] === 'video' ? prepareVideoOutput(dir) : Promise.resolve()",
    "ready.then(() => process.send(dir), error => { console.error(error); process.exit(1) })",
    "process.once('message', () => { require('node:fs').appendFileSync(require('node:path').join(dir, 'content'), 'done'); process.disconnect() })",
  ].join("\n"), root, prepareVideo ? "video" : "upload"], {
    stdio: ["ignore", "ignore", "inherit", "ipc"], windowsHide: true,
    env: { ...process.env, ELECTRON_OVERRIDE_DIST_PATH: root },
  });
  const exited = once(child, "exit");
  const dir = await Promise.race([
    once(child, "message").then(([message]) => String(message)),
    exited.then(() => { throw new Error("staging helper exited before allocation"); }),
  ]);
  return { dir, pid: child.pid!, finish: async () => { child.send("finish"); expect((await exited)[0]).toBe(0); } };
}

// Backdating a directory on APFS can change birthtime and invalidate its real owner tag.
async function sweepAged(root: string, paths: string[]) {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const latest = Math.max(...paths.map(file => fs.lstatSync(file).mtimeMs));
    vi.setSystemTime(latest + 24 * 60 * 60_000);
    reapAbandonedUploadStaging(root);
    await sweepAbandonedUploadStaging(root);
  } finally { vi.useRealTimers(); }
}

function project(): string {
  return fs.mkdtempSync(path.join(work, "project-"));
}

function staged(root: string, name: string): string {
  const directory = path.join(root, name);
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, "content"), "partial");
  return directory;
}

describe("abandoned upload staging needs proof of ownership and release", () => {
  it.each(["open", "import"])("%s protects a live foreign job, then reclaims only its abandoned work", async mode => {
    const root = project();
    const job = await otherProcess(root);
    const impostor = staged(root, path.basename(job.dir).replace(/-[0-9a-f]{12}$/, "-0123456789ab"));
    const ordinary = path.join(root, ".nomi-upload-ordinary");
    fs.writeFileSync(ordinary, "keep");
    const unknown = [ordinary, impostor, staged(root, ".nomi-upload-legacy"), staged(root, ".nomi-upload-p" + process.pid + "-released")];
    const own = await createUploadStagingDir(root);
    const forgedFile = path.join(root, ".nomi-upload-p" + job.pid + "-aabbccddeeff");
    fs.writeFileSync(forgedFile, "keep");
    unknown.push(forgedFile);
    try {
      await sweepAged(root, [...unknown, own, job.dir]);
      for (const name of [...unknown, own, job.dir]) expect(fs.existsSync(name)).toBe(true);
      if (process.env.NOMI_368_TRACE) console.info("staging", mode, "active aged owner", job.pid, "preserved", path.basename(job.dir));
    } finally {
      await job.finish();
      await removeScratchAfterUse(own);
    }
    expect(fs.existsSync(own)).toBe(false);
    expect(fs.readFileSync(path.join(job.dir, "content"), "utf8")).toBe("partialdone");
    // Test a fresh directory without changing its identity or timing the test.
    vi.useFakeTimers({ toFake: ["Date"], now: fs.lstatSync(job.dir).mtimeMs });
    const kill = process.kill;
    const unknownOwner = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      if (pid === job.pid && signal === 0) throw Object.assign(new Error("unknown"), { code: "EIO" });
      return kill(pid, signal);
    });
    try {
      reapAbandonedUploadStaging(root);
      await sweepAbandonedUploadStaging(root);
      expect(unknownOwner).toHaveBeenCalledWith(job.pid, 0);
      expect(fs.existsSync(job.dir)).toBe(true);
    } finally { unknownOwner.mockRestore(); vi.useRealTimers(); }
    if (mode === "open") {
      opened.root = root;
      await expect(readProjectForOpening("project-1")).resolves.toMatchObject({ id: "project-1" });
      expect(fs.existsSync(job.dir)).toBe(true);
      await vi.waitFor(() => expect(fs.existsSync(job.dir)).toBe(false));
    } else {
      reapAbandonedUploadStaging(root);
      expect(fs.existsSync(job.dir)).toBe(false);
    }
    if (process.env.NOMI_368_TRACE) console.info("staging", mode, "owner exited", job.pid, "reclaimed", path.basename(job.dir));
    for (const name of unknown) expect(fs.existsSync(name)).toBe(true);
    expect(fs.readFileSync(ordinary, "utf8")).toBe("keep");
  });

  it.each(["marked", "prepared"])("%s: does not unlink a video still being written after its allocator exits", async mode => {
    const root = project();
    const prepared = mode === "prepared";
    const job = await otherProcess(root, prepared);
    const isMarker = (name: string) => name.startsWith(".nomi-owner-");
    const output = path.join(job.dir, "source-playable.mp4");
    // Hold the actual writer open across the allocator's exit, independent of OS delete sharing.
    let writer: number | undefined;
    try {
      try {
        // The real allocator must withdraw its proof before the encoder even creates the file.
        expect(fs.readdirSync(job.dir).filter(isMarker)).toHaveLength(prepared ? 0 : 1);
        writer = fs.openSync(output, "wx");
        fs.writeSync(writer, "start");
        await sweepAged(root, [job.dir]);
        expect(fs.readFileSync(output, "utf8")).toBe("start");
      } finally { await job.finish(); }
      const children = fs.readdirSync(job.dir);
      const markers = children.filter(isMarker);
      expect(markers).toHaveLength(prepared ? 0 : 1);
      expect(children.sort()).toEqual(["content", path.basename(output), ...markers].sort());
      const proof = prepared ? null : path.join(job.dir, markers[0]!);
      const scan = vi.spyOn(fs, "readdirSync");
      const unlink = vi.spyOn(fs, "unlinkSync");
      try {
        for (const sweep of [reapAbandonedUploadStaging, sweepAbandonedUploadStaging]) {
          scan.mockClear();
          await sweep(root);
          // Only clean() scans the validated empty proof. A bad tag must fail this test.
          if (proof) expect(scan).toHaveBeenCalledWith(proof, { withFileTypes: true });
          expect(unlink).not.toHaveBeenCalledWith(output);
          expect(unlink).not.toHaveBeenCalledWith(path.join(job.dir, "content"));
        }
      } finally { unlink.mockRestore(); scan.mockRestore(); }
      fs.writeSync(writer, "end");
      expect(fs.readFileSync(output, "utf8")).toBe("startend");
    } finally { if (writer !== undefined) fs.closeSync(writer); }
    // Same dead owner and directory. With the video moved aside only the marked upload is reclaimable.
    const retained = path.join(root, "retained.mp4");
    fs.renameSync(output, retained);
    await sweepAbandonedUploadStaging(root);
    expect(fs.existsSync(job.dir)).toBe(prepared);
    if (prepared) expect(fs.readFileSync(path.join(job.dir, "content"), "utf8")).toBe("partialdone");
    expect(fs.readFileSync(retained, "utf8")).toBe("startend");
  });

  it("ownership recheck preserves a replaced file after a busy release in both sweeps", async () => {
    for (const mode of ["open", "import"]) {
      const root = project();
      const original = createUploadStagingDirSync(root);
      const changed = createUploadStagingDirSync(root);
      const old = path.join(original, "content");
      const file = path.join(changed, "content");
      const identity = (name: string) => fs.lstatSync(name, { bigint: true }).ino;
      const proof = path.join(changed, fs.readdirSync(changed).find(name => name.startsWith(".nomi-owner-"))!);
      const receipt = identity(proof);
      const directoryId = identity(changed);
      const failed = new Set<string>();
      const unlink = fs.unlinkSync;
      for (const name of [old, file]) fs.writeFileSync(name, "partial", { flag: "wx" });
      const busy = vi.spyOn(fs, "unlinkSync").mockImplementation(target => {
        if (target !== old && target !== file) return unlink(target);
        failed.add(target);
        throw Object.assign(new Error("held by another program"), { code: "EBUSY" });
      });
      try {
        removeScratchAfterUseSync(original);
        removeScratchAfterUseSync(changed);
      } finally { busy.mockRestore(); }
      expect(failed).toEqual(new Set([old, file]));
      const held = path.join(root, "held");
      fs.renameSync(file, held);
      fs.writeFileSync(file, "keep this replacement", { flag: "wx" });
      const replacement = fs.lstatSync(file, { bigint: true });
      expect(replacement.ino).not.toBe(identity(held));
      expect(identity(changed)).toBe(directoryId);
      expect(identity(proof)).toEqual(receipt);
      const calls = vi.spyOn(fs, "unlinkSync");
      try {
        if (mode === "open") await sweepAbandonedUploadStaging(root);
        else reapAbandonedUploadStaging(root);
        expect(fs.existsSync(original)).toBe(false);
        expect.soft(calls, mode).not.toHaveBeenCalledWith(file);
        expect.soft(fs.existsSync(file), mode).toBe(true);
        if (fs.existsSync(file)) {
          expect(fs.lstatSync(file, { bigint: true })).toMatchObject({ ino: replacement.ino, mtimeNs: replacement.mtimeNs });
          expect(fs.readFileSync(file, "utf8")).toBe("keep this replacement");
          expect(fs.existsSync(proof)).toBe(false);
        }
      } finally { calls.mockRestore(); }
    }
  });

  it("preserves a same-name replacement after the busy owner exits before the first sweep", async () => {
    for (const mode of ["open", "import"]) {
      const root = project();
      const child = spawn(process.execPath, ["--require", "tsx/cjs", "-e", [
        "const fs = require('node:fs'), path = require('node:path')",
        "const { createUploadStagingDirSync, removeScratchAfterUseSync } = require('./electron/assets/scratchCleanup.ts')",
        "const directories = [0, 1].map(() => createUploadStagingDirSync(process.argv[1]))",
        "const files = directories.map(dir => path.join(dir, 'content'))",
        "for (const file of files) fs.writeFileSync(file, 'owned', {flag:'wx'})",
        "const saved = fs.unlinkSync, held = new Set()",
        "fs.unlinkSync = file => {",
        "  if (!files.includes(file)) return saved(file)",
        "  held.add(file); throw Object.assign(new Error('held'), {code: 'EBUSY'})",
        "}",
        "try { for (const dir of directories) removeScratchAfterUseSync(dir) } finally { fs.unlinkSync = saved }",
        "if (held.size !== 2 || !files.every(file => fs.existsSync(file))) throw Error('busy release not reached')",
        "process.send(directories, () => process.disconnect())",
      ].join("\n"), root], {
        stdio: ["ignore", "ignore", "inherit", "ipc"], windowsHide: true,
        env: { ...process.env, ELECTRON_OVERRIDE_DIST_PATH: root, NOMI_SETTINGS_DIR: path.join(root, "app") },
      });
      const exited = once(child, "exit");
      const [kept, changed] = await Promise.race([
        once(child, "message").then(([dirs]) => dirs as [string, string]),
        exited.then(() => { throw new Error("busy owner exited before handing off"); }),
      ]);
      expect(await exited).toEqual([0, null]);
      for (const dir of [kept, changed]) {
        expect(path.dirname(dir)).toBe(root);
        expect(fs.lstatSync(dir).isSymbolicLink()).toBe(false);
        expect(fs.readFileSync(path.join(dir, "content"), "utf8")).toBe("owned");
      }

      // Preserve the old file to prevent inode reuse. Same name and length, different identity.
      const file = path.join(changed, "content");
      const moved = path.join(root, "moved");
      fs.renameSync(file, moved);
      fs.writeFileSync(file, "other", { flag: "wx" });
      const incoming = fs.lstatSync(file, { bigint: true });
      expect(incoming.ino).not.toBe(fs.lstatSync(moved, { bigint: true }).ino);
      const unlink = vi.spyOn(fs, "unlinkSync");
      try {
        if (mode === "open") await sweepAbandonedUploadStaging(root);
        else reapAbandonedUploadStaging(root);
        expect(fs.existsSync(kept)).toBe(false);
        expect.soft(unlink, mode).not.toHaveBeenCalledWith(file);
        expect.soft(fs.existsSync(file), mode).toBe(true);
        if (fs.existsSync(file)) {
          expect(fs.lstatSync(file, { bigint: true })).toMatchObject({ ino: incoming.ino, mtimeNs: incoming.mtimeNs });
          expect(fs.readFileSync(file, "utf8")).toBe("other");
        }
        expect(fs.readFileSync(moved, "utf8")).toBe("owned");
      } finally { unlink.mockRestore(); }
    }
  });

  it("does not claim existing photos or unrelated children in a photo conversion", async () => {
    const root = project();
    const ordinary = await createUploadStagingDir(root);
    const original = path.join(ordinary, "photo.jpg");
    fs.writeFileSync(original, "original");
    await removeScratchAfterUse(ordinary);
    const mixed = await createUploadStagingDir(root);
    const { file } = await writePhotoScratch(mixed, "pixels.rgba", (_, handle) => handle.writeFile("pixels"));
    fs.writeFileSync(path.join(mixed, "photo.heic"), "not ours");
    await expect(writePhotoScratch(mixed, "photo.heic", (_, handle) => handle.writeFile("oops"))).rejects.toMatchObject({ code: "EEXIST" });
    await removeScratchAfterUse(mixed);
    await sweepAbandonedUploadStaging(root);
    expect(fs.readFileSync(original, "utf8")).toBe("original");
    expect(fs.readFileSync(path.join(mixed, "photo.heic"), "utf8")).toBe("not ours");
    expect(fs.readFileSync(file, "utf8")).toBe("pixels");
  });

  it("releases a photo whose final write time becomes visible on writer close", async () => {
    const directory = await createUploadStagingDir(project());
    const { file } = await writePhotoScratch(directory, "photo.jpg", async (_, handle) => {
      await handle.writeFile("mine");
      if (process.platform !== "win32") return;
      const close = handle.close.bind(handle);
      vi.spyOn(handle, "close").mockImplementationOnce(async () => {
        try { await handle.utimes(1_700_000_000, 1_700_000_000); }
        finally { await close(); }
      });
    });
    if (process.platform === "win32") expect(fs.statSync(file).mtimeMs).toBe(1_700_000_000_000);
    await removeScratchAfterUse(directory);
    expect(fs.existsSync(directory)).toBe(false);
  });

  it("keeps a photo exchanged after conversion, before the first cleanup snapshot", async () => {
    const root = project();
    const directory = await createUploadStagingDir(root);
    const { file } = await writePhotoScratch(directory, "photo.jpg", (_, handle) => handle.writeFile("mine"));
    const moved = path.join(root, "moved.jpg");
    fs.renameSync(file, moved);
    fs.writeFileSync(file, "keep", { flag: "wx" });
    await removeScratchAfterUse(directory);
    reapAbandonedUploadStaging(root);
    await sweepAbandonedUploadStaging(root);
    expect(fs.readFileSync(moved, "utf8")).toBe("mine");
    expect(fs.readFileSync(file, "utf8")).toBe("keep");
  });

  it("does not release a replacement, an untracked directory, or a directory with an unknown child", async () => {
    const root = project();
    const target = createUploadStagingDirSync(root);
    fs.renameSync(target, path.join(root, "moved"));
    staged(root, path.basename(target));
    removeScratchAfterUseSync(target);
    const unknown = staged(root, ".nomi-upload-uncertain");
    await removeScratchAfterUse(unknown);
    const mixed = await createUploadStagingDir(root);
    fs.writeFileSync(path.join(mixed, "keep"), "untouched");
    await removeScratchAfterUse(mixed);
    await sweepAbandonedUploadStaging(root);
    expect(fs.readFileSync(path.join(mixed, "keep"), "utf8")).toBe("untouched");
    for (const dir of [unknown, target]) expect(fs.readFileSync(path.join(dir, "content"), "utf8")).toBe("partial");
  });

  it("does not traverse or unlink a same-prefix directory junction", async () => {
    const root = project();
    const neighbor = staged(root, "neighbor");
    const link = path.join(root, ".nomi-upload-p" + process.pid + "-0123456789ab");
    fs.symlinkSync(neighbor, link, "junction");
    reapAbandonedUploadStaging(root);
    await sweepAbandonedUploadStaging(root);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(neighbor, "content"), "utf8")).toBe("partial");
  });
});
