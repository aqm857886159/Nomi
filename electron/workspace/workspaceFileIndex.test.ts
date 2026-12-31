import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canCreateSymlink } from "../testSupport/canCreateSymlink";
import { listWorkspaceFiles, resolveWorkspaceFilePath } from "./workspaceFileIndex";

const tempRoots: string[] = [];
const canCreateDirSymlink = canCreateSymlink("dir");

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-workspace-file-index-test-"));
  tempRoots.push(dir);
  return dir;
}

function write(root: string, relativePath: string, content = "x"): void {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

describe("workspace file index", () => {
  it("classifies text image video and returns forward slash relative paths", () => {
    const root = makeTempDir();
    write(root, "notes/readme.md", "hello");
    write(root, "assets/generated/2026-05-31/image.png", "png");
    write(root, "exports/movie.mp4", "mp4");

    const tree = listWorkspaceFiles({ rootPath: root }).items;
    const notes = tree.find((node) => node.relativePath === "notes");
    const assets = tree.find((node) => node.relativePath === "assets");
    const exportsNode = tree.find((node) => node.relativePath === "exports");

    expect(notes?.kind).toBe("directory");
    expect(notes?.children?.[0]).toMatchObject({ name: "readme.md", relativePath: "notes/readme.md", kind: "text", contentType: "text/markdown" });
    expect(assets?.children?.[0].children?.[0].children?.[0]).toMatchObject({ name: "image.png", relativePath: "assets/generated/2026-05-31/image.png", kind: "image", contentType: "image/png" });
    expect(exportsNode?.children?.[0]).toMatchObject({ name: "movie.mp4", relativePath: "exports/movie.mp4", kind: "video", contentType: "video/mp4" });
  });

  it("classifies uploaded audio formats beyond mp3/wav (the silent-vanish bug)", () => {
    // 根因回归:此前 .m4a/.aac/.ogg/.flac 不在分类表 → kind "file" → 被素材池过滤 → 上传成功却消失。
    const root = makeTempDir();
    write(root, "audio/voice.m4a", "x");
    write(root, "audio/track.flac", "x");
    write(root, "audio/clip.aac", "x");
    write(root, "audio/loop.ogg", "x");

    const audioDir = listWorkspaceFiles({ rootPath: root }).items.find((n) => n.relativePath === "audio");
    const byName = Object.fromEntries((audioDir?.children || []).map((n) => [n.name, n]));
    expect(byName["voice.m4a"]).toMatchObject({ kind: "audio", contentType: "audio/mp4" });
    expect(byName["track.flac"]).toMatchObject({ kind: "audio", contentType: "audio/flac" });
    expect(byName["clip.aac"]).toMatchObject({ kind: "audio", contentType: "audio/aac" });
    expect(byName["loop.ogg"]).toMatchObject({ kind: "audio", contentType: "audio/ogg" });
  });

  it("classifies a legacy .bin video by its file header", () => {
    const root = makeTempDir();
    const target = path.join(root, "assets", "imported", "clip.bin");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.concat([
      Buffer.from([0, 0, 0, 0x10]),
      Buffer.from("ftypisom", "ascii"),
      Buffer.alloc(4),
    ]));

    const clip = listWorkspaceFiles({ rootPath: root }).items[0]?.children?.[0]?.children?.[0];
    expect(clip).toMatchObject({ name: "clip.bin", kind: "video", contentType: "video/mp4" });
  });

  it("skips .git node_modules .nomi/cache and hidden folders by default", () => {
    const root = makeTempDir();
    write(root, ".git/config");
    write(root, "node_modules/pkg/index.js");
    write(root, ".nomi/cache/blob.bin");
    write(root, ".hidden/file.txt");
    write(root, "visible.txt");

    const tree = listWorkspaceFiles({ rootPath: root }).items;

    expect(tree.map((node) => node.relativePath)).toEqual(["visible.txt"]);
  });

  it("keeps browser asset box files out of the generic workspace file index", () => {
    const root = makeTempDir();
    write(root, "assets/imported/2026-07-05/photo.png", "png");
    write(root, "assets/imported/2026-07-05/capture.png", "png");
    write(root, "assets/imported/2026-07-05/capture.png.meta", JSON.stringify({ kind: "browser-capture" }));
    write(root, "assets/imported/2026-07-05/box.png", "png");
    write(root, "assets/imported/2026-07-05/box.png.meta", JSON.stringify({ kind: "browser-upload" }));

    const paths: string[] = [];
    const walk = (nodes: ReturnType<typeof listWorkspaceFiles>["items"]): void => {
      for (const node of nodes) {
        paths.push(node.relativePath);
        if (node.children) walk(node.children);
      }
    };
    walk(listWorkspaceFiles({ rootPath: root }).items);

    expect(paths).toContain("assets/imported/2026-07-05/photo.png");
    expect(paths).not.toContain("assets/imported/2026-07-05/capture.png");
    expect(paths).not.toContain("assets/imported/2026-07-05/capture.png.meta");
    expect(paths).not.toContain("assets/imported/2026-07-05/box.png");
    expect(paths).not.toContain("assets/imported/2026-07-05/box.png.meta");
  });

  it("keeps derived canvas previews out of the index, same rule as the asset library list", () => {
    // 2026-10-24：项目素材把视频海报（.preview.jpg）当成一张图列出来，「全部素材」那份清单却不列。
    const root = makeTempDir();
    write(root, "assets/imported/shot.mp4", "mp4");
    write(root, "assets/imported/shot.mp4.preview.jpg", "jpg");
    write(root, "assets/imported/legacy.mp4", "mp4");
    write(root, "assets/imported/legacy.mp4.meta", JSON.stringify({ thumbnailRelativePath: "assets/imported/legacy.preview.jpg" }));
    write(root, "assets/imported/legacy.preview.jpg", "jpg");
    write(root, "assets/imported/client.preview.jpg", "jpg");
    write(root, "assets/generated/big.png", "png");
    write(root, "assets/generated/big.png.preview.png", "png");

    const paths: string[] = [];
    const walk = (nodes: ReturnType<typeof listWorkspaceFiles>["items"]): void => {
      for (const node of nodes) {
        paths.push(node.relativePath);
        if (node.children) walk(node.children);
      }
    };
    walk(listWorkspaceFiles({ rootPath: root }).items);

    expect(paths).toContain("assets/imported/shot.mp4");
    expect(paths).toContain("assets/imported/legacy.mp4");
    expect(paths).toContain("assets/imported/client.preview.jpg");
    expect(paths).toContain("assets/generated/big.png");
    expect(paths).not.toContain("assets/imported/shot.mp4.preview.jpg");
    expect(paths).not.toContain("assets/imported/legacy.preview.jpg");
    expect(paths).not.toContain("assets/generated/big.png.preview.png");
  });

  (canCreateDirSymlink ? it : it.skip)("does not follow symlinks outside workspace by default", () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    write(outside, "secret.txt", "secret");
    fs.symlinkSync(outside, path.join(root, "linked"));

    expect(listWorkspaceFiles({ rootPath: root }).items).toEqual([]);
  });

  it("limits large directory scans and reports truncated", () => {
    const root = makeTempDir();
    write(root, "a.txt");
    write(root, "b.txt");
    write(root, "c.txt");

    const result = listWorkspaceFiles({ rootPath: root, maxFiles: 2 });

    expect(result.truncated).toBe(true);
    expect(result.items).toHaveLength(2);
  });

  const canTestUnreadable = process.platform !== "win32" && typeof process.getuid === "function" && process.getuid() !== 0;
  (canTestUnreadable ? it : it.skip)("skips unreadable subdirectories instead of failing the whole listing", () => {
    const root = makeTempDir();
    write(root, "visible.txt");
    write(root, "locked/secret.txt", "secret");
    const lockedDir = path.join(root, "locked");
    fs.chmodSync(lockedDir, 0o000);
    try {
      const tree = listWorkspaceFiles({ rootPath: root }).items;
      const locked = tree.find((node) => node.relativePath === "locked");
      expect(tree.find((node) => node.relativePath === "visible.txt")).toBeTruthy();
      // The protected directory itself still appears, but its unreadable contents are skipped.
      expect(locked?.children).toEqual([]);
    } finally {
      fs.chmodSync(lockedDir, 0o755);
    }
  });

  (canCreateDirSymlink ? it : it.skip)("rejects reveal paths that are absolute malformed traversal or symlink escapes", () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    write(root, "safe/file.txt");
    write(outside, "secret.txt", "secret");
    fs.symlinkSync(outside, path.join(root, "linked"));

    expect(resolveWorkspaceFilePath(root, "safe/file.txt")).toBe(path.join(root, "safe", "file.txt"));
    expect(() => resolveWorkspaceFilePath(root, "../secret.txt")).toThrow(/relativePath/);
    expect(() => resolveWorkspaceFilePath(root, "/tmp/secret.txt")).toThrow(/relativePath/);
    expect(() => resolveWorkspaceFilePath(root, "C:/secret.txt")).toThrow(/relativePath/);
    expect(() => resolveWorkspaceFilePath(root, "//server/share.txt")).toThrow(/relativePath/);
    expect(() => resolveWorkspaceFilePath(root, "safe/./file.txt")).toThrow(/relativePath/);
    expect(() => resolveWorkspaceFilePath(root, "safe//file.txt")).toThrow(/relativePath/);
    expect(() => resolveWorkspaceFilePath(root, "safe/\0file.txt")).toThrow(/relativePath/);
    expect(() => resolveWorkspaceFilePath(root, "linked/secret.txt")).toThrow(/escapes/);
  });
});
