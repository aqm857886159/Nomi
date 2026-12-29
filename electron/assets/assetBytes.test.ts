import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { contentHashForFile, hashSnapshot, parseDataUrl, PNG_END, PNG_HEADER } from "./assetBytes";

it("checks a PNG snapshot in the same pass as its original content hash", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-png-snapshot-"));
  const file = path.join(root, "local.png");
  const read = vi.spyOn(fs, "createReadStream");
  try {
    // The terminator crosses a 64 KiB chunk boundary. The markers alone never prove a good frame.
    const prefix = Buffer.concat([PNG_HEADER, Buffer.alloc(65536 - PNG_HEADER.length - 5)]);
    fs.writeFileSync(file, Buffer.concat([prefix, PNG_END]));
    const snapshot = await hashSnapshot(file, undefined, true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(snapshot.checkFrame).toBe(false);
    expect(snapshot.hash).toBe(await contentHashForFile(file));
    fs.writeFileSync(file, prefix.subarray(0, 24));
    expect((await hashSnapshot(file, undefined, true)).checkFrame).toBe(true);
    expect((await hashSnapshot(file)).checkFrame).toBe(false);
    await expect(hashSnapshot(file, AbortSignal.abort(), true)).rejects.toMatchObject({ name: "AbortError" });
  } finally {
    read.mockRestore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("parseDataUrl", () => {
  it("decodes a base64 data URL", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const parsed = parseDataUrl(`data:image/png;base64,${png.toString("base64")}`);
    expect(parsed.contentType).toBe("image/png");
    expect(parsed.bytes.equals(png)).toBe(true);
  });

  it("decodes a percent-encoded `;utf8` SVG data URL instead of throwing (regression: cutover localizer choked on seeded SVG thumbnails)", () => {
    const svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"/>";
    const parsed = parseDataUrl(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
    expect(parsed.contentType).toBe("image/svg+xml");
    expect(parsed.bytes.toString("utf8")).toBe(svg);
  });

  it("decodes a `;charset=utf-8` parameter form", () => {
    const parsed = parseDataUrl("data:text/plain;charset=utf-8,hello%20world");
    expect(parsed.contentType).toBe("text/plain");
    expect(parsed.bytes.toString("utf8")).toBe("hello world");
  });

  it("handles a bare (no-parameter) text payload", () => {
    const parsed = parseDataUrl("data:image/gif,rawtext");
    expect(parsed.contentType).toBe("image/gif");
    expect(parsed.bytes.toString("utf8")).toBe("rawtext");
  });

  it("falls back to the default content type when the media type is omitted", () => {
    const parsed = parseDataUrl("data:,plain");
    expect(parsed.contentType).toBe("application/octet-stream");
    expect(parsed.bytes.toString("utf8")).toBe("plain");
  });

  it("keeps a literal payload when it is not valid percent-encoding", () => {
    // A stray `%` would make decodeURIComponent throw; the payload must survive verbatim.
    const parsed = parseDataUrl("data:text/plain,100%25% done");
    expect(parsed.bytes.toString("utf8")).toContain("100%");
  });

  it("throws on a string that is not a data URL", () => {
    expect(() => parseDataUrl("https://example.com/x.png")).toThrow("Invalid data URL");
  });
});
