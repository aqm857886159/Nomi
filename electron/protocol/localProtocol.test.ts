import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  protocol: { handle: vi.fn() },
  nativeImage: {
    createFromPath: vi.fn(() => ({
      isEmpty: () => false,
      getSize: () => ({ width: 1672, height: 941 }),
      resize: vi.fn(() => ({ toPNG: () => Buffer.from("resized-112") })),
    })),
  },
  net: {
    fetch: vi.fn(async (url: string) => {
      const filePath = new URL(url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
      const bytes = fs.readFileSync(decodeURIComponent(filePath));
      return new Response(bytes, { headers: { "Content-Type": filePath.endsWith(".bin") ? "application/octet-stream" : "video/mp4" } });
    }),
  },
}));

let projectRoot = "";
let assetPath = "";

vi.mock("../projects/repository", () => ({
  resolveProjectRelativePath: vi.fn((_projectId: string, relativePath: string) => path.join(projectRoot, relativePath)),
}));

const { appendEvents } = vi.hoisted(() => ({ appendEvents: vi.fn() }));
vi.mock("../events/eventLogRepository", () => ({ appendEvents }));

import { handleNomiLocalRequest } from "./localProtocol";
import { createArtifactProjection, getArtifactPreviewSecret } from "../productionRun/artifactProjection";
import { LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY } from "../contentSecurityPolicy";

beforeAll(() => {
  projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-local-protocol-"));
  assetPath = path.join(projectRoot, "assets", "generated", "clip.mp4");
  fs.mkdirSync(path.dirname(assetPath), { recursive: true });
  fs.writeFileSync(assetPath, Buffer.from("0123456789"));
  fs.writeFileSync(path.join(projectRoot, "assets", "generated", "clip.bin"), Buffer.concat([
    Buffer.from([0, 0, 0, 0x10]),
    Buffer.from("ftypisom", "ascii"),
    Buffer.alloc(4),
  ]));
});

afterAll(() => {
  if (projectRoot) fs.rmSync(projectRoot, { recursive: true, force: true });
});

function assetUrl(relativePath = "assets/generated/clip.mp4"): string {
  return `nomi-local://asset/project-a/${relativePath}`;
}

describe("handleNomiLocalRequest", () => {
  it("answers anonymous media preflights without opening a file and exposes range metadata", async () => {
    const preflight = await handleNomiLocalRequest(new Request(assetUrl("missing.mp4"), {
      method: "OPTIONS",
      headers: { Origin: "https://preview.example", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "range" },
    }));
    expect(preflight.status).toBe(204);
    expect(preflight.body).toBeNull();

    const head = await handleNomiLocalRequest(new Request(assetUrl(), { method: "HEAD" }));
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    const ranged = await handleNomiLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=1-3" } }));
    expect(ranged.status).toBe(206);
    expect(await ranged.text()).toBe("123");
    for (const { headers } of [preflight, head, ranged]) {
      expect(headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(headers.get("Access-Control-Allow-Methods")).toBe("GET, HEAD, OPTIONS");
      expect(headers.get("Access-Control-Allow-Headers")).toBe("Range, Content-Type");
      expect(headers.get("Access-Control-Expose-Headers")).toBe("Content-Range, Content-Length, Accept-Ranges");
      expect(headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");
      expect(headers.get("Accept-Ranges")).toBe("bytes");
      expect(headers.get("Content-Security-Policy")).toBe(LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY);
    }
  });

  // 这条原先钉的是「`Readable.toWeb` 被调用过」——那是钉实现、不是钉契约，
  // 换个等价实现就会假红。它真正要守的是：**别把裸 Node 流交给 protocol.handle**
  // （Chromium 的媒体请求会挂住）。现在直接钉那个契约本身。
  // 至于「流的关闭权在我们手里」，由 fileResponseStream.test.ts 覆盖。
  it("hands Electron a Web ReadableStream, never a raw Node stream", async () => {
    const response = await handleNomiLocalRequest(new Request(assetUrl()));

    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(response.body).not.toHaveProperty("pipe"); // Node Readable 的特征方法
    expect(await response.text()).toBe("0123456789");
  });

  it("serves full files without reopening an undici response stream", async () => {
    const fetchMock = vi.mocked((await import("electron")).net.fetch);
    fetchMock.mockRejectedValueOnce(new Error("net.fetch must not serve local files"));

    const response = await handleNomiLocalRequest(new Request(assetUrl()));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("0123456789");
  });

  // 类级不变量：nomi-local 是不受信内容离开磁盘的唯一出口——**每一条**响应都得带产物 CSP，
  // 不管它是 HTML 产物、SVG、还是视频分片。谁也别指望消费方各自记得加 sandbox。
  it("stamps the sandboxed artifact CSP on every nomi-local response", async () => {
    const full = await handleNomiLocalRequest(new Request(assetUrl()));
    expect(full.headers.get("Content-Security-Policy")).toBe(LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY);

    const ranged = await handleNomiLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=0-0" } }));
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("Content-Security-Policy")).toBe(LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY);

    // 产物出不去网，是这条头的全部意义：任何 https/http 白名单出现在这里都算破防。
    expect(full.headers.get("Content-Security-Policy")).not.toMatch(/https?:/);
  });

  it("emits 0 preview.local.response events on healthy 200/206 reads, logs 404/416 failures, and avoids sync fs.statSync", async () => {
    appendEvents.mockClear();
    const okFull = await handleNomiLocalRequest(new Request(assetUrl()));
    expect(okFull.status).toBe(200);
    await okFull.arrayBuffer();

    const okRange = await handleNomiLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=0-0" } }));
    expect(okRange.status).toBe(206);
    await okRange.arrayBuffer();

    expect(appendEvents).not.toHaveBeenCalled();

    const unsatisfiable = await handleNomiLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=20-30" } }));
    expect(unsatisfiable.status).toBe(416);
    expect(appendEvents).toHaveBeenCalledWith("project-a", [expect.objectContaining({
      type: "preview.local.response",
      payload: expect.objectContaining({ status: 416, method: "GET", range: true }),
    })]);

    appendEvents.mockClear();
    const missing = await handleNomiLocalRequest(new Request(assetUrl("assets/generated/does-not-exist.mp4")));
    expect(missing.status).toBe(404);
    expect(appendEvents).toHaveBeenCalledWith("project-a", [expect.objectContaining({
      type: "preview.local.response",
      payload: expect.objectContaining({ status: 404, method: "GET" }),
    })]);

    const source = fs.readFileSync(path.join(process.cwd(), "electron/protocol/localProtocol.ts"), "utf8");
    expect(source).not.toContain("statSync");
  });

  it("serves byte ranges for video playback", async () => {
    const response = await handleNomiLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=0-0" } }));

    expect(response.status).toBe(206);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("Content-Range")).toBe("bytes 0-0/10");
    expect(response.headers.get("Content-Length")).toBe("1");
    expect(await response.text()).toBe("0");
  });

  it("sniffs a legacy .bin video for ranged playback", async () => {
    const response = await handleNomiLocalRequest(new Request(assetUrl("assets/generated/clip.bin"), { headers: { Range: "bytes=0-0" } }));

    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Type")).toBe("video/mp4");
  });

  it("sniffs a legacy .bin video for full-file playback", async () => {
    const response = await handleNomiLocalRequest(new Request(assetUrl("assets/generated/clip.bin")));

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("video/mp4");
    await response.arrayBuffer();
  });

  it("serves suffix ranges", async () => {
    const response = await handleNomiLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=-3" } }));

    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 7-9/10");
    expect(await response.text()).toBe("789");
  });

  it("rejects unsatisfiable ranges", async () => {
    const response = await handleNomiLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=20-30" } }));

    expect(response.status).toBe(416);
    expect(response.headers.get("Content-Range")).toBe("bytes */10");
  });

  it("keeps full-file responses working", async () => {
    const response = await handleNomiLocalRequest(new Request(assetUrl()));

    expect(response.status).toBe(200);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.text()).toBe("0123456789");
  });

  it("requires a valid scoped preview token when a preview query is present", async () => {
    const projection = createArtifactProjection({
      projectRoot,
      run: { projectId: "project-a", runId: "run-a" },
      artifact: { artifactId: "artifact-a", stageId: "stage-a", kind: "video", status: "ready", projectRelativePath: "assets/generated/clip.mp4", createdAt: new Date().toISOString() },
      secret: getArtifactPreviewSecret(),
      nowMs: Date.now(),
      ttlMs: 60_000,
    });
    const valid = await handleNomiLocalRequest(new Request(projection.preview!.nomiUrl));
    expect(valid.status).toBe(200);
    await valid.arrayBuffer();
    const tampered = await handleNomiLocalRequest(new Request(`${projection.preview!.nomiUrl.slice(0, -1)}x`));
    expect(tampered.status).toBe(404);
  });

  it("fails closed when a production preview token is missing or stripped", async () => {
    const projection = createArtifactProjection({
      projectRoot,
      run: { projectId: "project-a", runId: "run-a" },
      artifact: { artifactId: "artifact-a", stageId: "stage-a", kind: "video", status: "ready", projectRelativePath: "assets/generated/clip.mp4", createdAt: new Date().toISOString() },
      secret: getArtifactPreviewSecret(),
      nowMs: Date.now(),
      ttlMs: 60_000,
    });
    const stripped = projection.preview!.nomiUrl.split("?")[0];
    const missing = await handleNomiLocalRequest(new Request(stripped));
    expect(missing.status).toBe(404);
    const forged = await handleNomiLocalRequest(new Request("nomi-local://production-preview/project-a/run-a/artifact-a/assets/generated/clip.mp4?preview=forged"));
    expect(forged.status).toBe(404);
  });
});

describe("curated media protocol", () => {
  it("streams the actual declared media bytes independently of the renderer base URL", async () => {
    const store = await import("../skills/skillStore");
    const { discoverSkillRecords } = await import("../agentLane/laneSkillCatalog.mjs");
    const records = (await discoverSkillRecords([{ path: path.resolve(__dirname, "../../skills"), origin: "builtin" }])).records;
    const record = records.find((item) => item.directoryName === "curated-candle-mood")!;
    // 协议层每次请求都 `await readSkillRecords()`（目录 async）；这里把桥换成真目录。
    const spy = vi.spyOn(store, "readSkillRecords").mockResolvedValue(records);
    try {
      const response = await handleNomiLocalRequest(new Request("nomi-local://skill-preview/curated-candle-mood"));
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(fs.readFileSync(path.join(path.dirname(record.filePath), record.curation!.preview!.path)));
      const resized = await handleNomiLocalRequest(new Request("nomi-local://skill-preview/effect-character-three-view?w=112"));
      expect(resized.status).toBe(200);
      expect(resized.headers.get("Content-Type")).toBe("image/png");
      expect(Buffer.from(await resized.arrayBuffer()).equals(Buffer.from("resized-112"))).toBe(true);
      for (const name of ["unknown", `${record.directoryName}/${record.curation!.preview!.path}`, "%2e%2e%2fprivate"]) {
        expect((await handleNomiLocalRequest(new Request(`nomi-local://skill-preview/${name}`))).status).toBe(404);
      }
    } finally { spy.mockRestore(); }
  });

  it("serves bundled onboarding-demo runtime assets with exact MIME types and blocks traversal", async () => {
    const poster = await handleNomiLocalRequest(new Request("nomi-local://runtime/onboarding-demo/seedance-2.0-poster.jpg"));
    expect(poster.status).toBe(200);
    expect(poster.headers.get("Content-Type")).toBe("image/jpeg");
    expect(Buffer.from(await poster.arrayBuffer()).byteLength).toBeGreaterThan(10_000);

    for (const bad of [
      "nomi-local://runtime/onboarding-demo/../../package.json",
      "nomi-local://runtime/onboarding-demo/%2e%2e%2fpackage.json",
      "nomi-local://runtime/onboarding-demo/nonexistent.mp4",
      "nomi-local://runtime/onboarding-demo/readme.txt",
    ]) {
      expect((await handleNomiLocalRequest(new Request(bad))).status).toBe(404);
    }
  });
});
