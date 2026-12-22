import { describe, expect, it, vi } from "vitest";
import { parseCopyFilesPayload, parseCopyProjectAssetPayload } from "./assetsIpc";
import { readClipboardFilePaths } from "./clipboardFilePaths";

describe("assets IPC contracts", () => {
  it("reads the native Finder URL before the plain text in the same clipboard item", async () => {
    const raw = 'electron application/osclipboard;format="public.file-url"';
    const getType = vi.fn(async (type: string) =>
      new Blob([type === raw ? "file:///fixtures/hero.png\0" : "/fixtures/wrong.png"]),
    );
    const read = vi.fn(async () => [{ types: ["text/plain", raw], getType }]);

    await expect(readClipboardFilePaths({ read })).resolves.toEqual(["/fixtures/hero.png"]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(getType).toHaveBeenCalledExactlyOnceWith(raw);
  });

  it("prefers native file lists, deduplicates across items and never requests unrelated formats", async () => {
    const requested: string[] = [];
    const paths = await readClipboardFilePaths({ read: async () => [
      {
        types: ["image/png", "text/plain", "text/uri-list", 'electron application/osclipboard;format="public.file-url"'],
        getType: async (type) => {
          requested.push(type);
          return new Blob(["file:///fixtures/a%20b.png\r\nhttps://example.org/remote\r\nfile:///fixtures/c.png"]);
        },
      },
      { types: ["text/plain"], getType: async () => new Blob(["/fixtures/c.png\nrelative.png\n/fixtures/d.png"]) },
      { types: ["electron application/bookmark"], getType: async (type) => { requested.push(type); throw Error(); } },
    ] });
    expect(paths).toEqual(["/fixtures/a b.png", "/fixtures/c.png", "/fixtures/d.png"]);
    expect(requested).toEqual(["text/uri-list"]);
  });

  it("preserves raw Windows bytes and handles a format disappearing during a read", async () => {
    const raw = 'electron application/osclipboard;format="FileNameW"';
    const paths = await readClipboardFilePaths({ read: async () => [{
      types: [raw, "text/uri-list"],
      getType: async (type) => {
        if (type !== raw) throw new Error("clipboard changed");
        return new Blob([new Uint8Array(Buffer.from("C:\\素材\\a.png\0\0", "utf16le"))]);
      },
    }] });
    expect(paths).toEqual(["C:\\素材\\a.png"]);
  });

  it("distinguishes a failed read from an empty clipboard", async () => {
    await expect(readClipboardFilePaths({ read: async () => [] })).resolves.toEqual([]);
    await expect(readClipboardFilePaths({ read: async () => [{
      types: ["text/plain"],
      getType: async () => { throw new Error("clipboard unavailable"); },
    }] })).rejects.toThrow("clipboard unavailable");
  });

  it("normalizes copy-files payloads and rejects invalid values", () => {
    expect(parseCopyFilesPayload({ projectId: "p1", paths: ["/fixtures/a.png", "/fixtures/a.png", 3] })).toEqual({
      projectId: "p1",
      paths: ["/fixtures/a.png"],
    });
    expect(parseCopyFilesPayload({ projectId: "", paths: ["/fixtures/a.png"] })).toBeNull();
    expect(parseCopyFilesPayload({ projectId: "p1", paths: [] })).toBeNull();
  });

  it("accepts only project-scoped relative asset copy requests", () => {
    expect(parseCopyProjectAssetPayload({ sourceProjectId: "source", targetProjectId: "target", relativePath: "assets/ref.png" })).toEqual({
      sourceProjectId: "source",
      targetProjectId: "target",
      relativePath: "assets/ref.png",
    });
    expect(parseCopyProjectAssetPayload({ sourceProjectId: "source", targetProjectId: "target", relativePath: "../outside" })).toBeNull();
    expect(parseCopyProjectAssetPayload({ sourceProjectId: "source", targetProjectId: "target", relativePath: "" })).toBeNull();
  });
});
