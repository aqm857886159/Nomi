import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
import { LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY } from "../shared/localArtifactPolicy";
import { FIRST_FILM_FILE_NAMES, firstFilmRuntimeUrl } from "../shared/firstFilm";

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

function expectAssetHeaders(headers: Headers, origin: string | null, preflight = false): void {
  expect(headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");
  expect(headers.get("Accept-Ranges")).toBe("bytes");
  expect(headers.get("Content-Security-Policy")).toBe(LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY);
  if (origin === null) {
    expect([...headers.keys()].filter(name => name.startsWith("access-control-"))).toEqual([]);
    return;
  }
  expect(headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(headers.get("Vary")).toBe("Origin");
  expect(headers.get("Access-Control-Expose-Headers")).toBe("Content-Range, Content-Length, Accept-Ranges");
  expect(headers.get("Access-Control-Allow-Methods")).toBe(preflight ? "GET, HEAD" : null);
  expect(headers.get("Access-Control-Allow-Headers")).toBe(preflight ? "Range" : null);
}

describe("local asset CORS", () => {
  const dev = "http://127.0.0.1:5273";
  const vite = "http://localhost:6400/studio/";
  const nomi = "https://renderer.example:8443/index.html";

  afterEach(() => { vi.unstubAllEnvs(); });

  it.each([
    { origin: dev, allowed: true },
    { origin: "file://", allowed: true },
    { origin: "http://localhost:6400", vite, nomi, allowed: true },
    { origin: "https://renderer.example:8443", nomi, allowed: true },
    { origin: "file://", nomi, allowed: true },
    { origin: dev, vite, allowed: false },
    { origin: "https://renderer.example:8443", vite, nomi, allowed: false },
    { origin: "https://evil.example", allowed: false },
    { origin: "https://preview.example", allowed: false },
    { origin: "http://127.0.0.1:9999", allowed: false },
    { origin: `${dev}/`, allowed: false },
    { origin: "null", allowed: false },
    { origin: "null", vite: "data:text/plain,opaque", allowed: false },
    { origin: null, allowed: false },
  ])("checks reads and preflights for $origin (vite=$vite, nomi=$nomi)", async (scenario) => {
    vi.stubEnv("VITE_DEV_SERVER_URL", scenario.vite);
    vi.stubEnv("NOMI_RENDERER_URL", scenario.nomi);
    const headers = new Headers();
    if (scenario.origin !== null) headers.set("Origin", scenario.origin);
    const expected = scenario.allowed ? scenario.origin : null;
    for (const [method, range, status, body] of [
      ["GET", "", 200, "0123456789"],
      ["HEAD", "", 200, null],
      ["GET", "bytes=1-3", 206, "123"],
      ["HEAD", "bytes=1-3", 206, null],
      ["GET", "bytes=20-30", 416, null],
    ] as const) {
      const request = new Request(assetUrl(), { method, headers });
      if (range) request.headers.set("Range", range);
      const response = await handleNomiLocalRequest(request);
      expect(response.status).toBe(status);
      if (body === null) expect(response.body).toBeNull();
      else expect(await response.text()).toBe(body);
      expectAssetHeaders(response.headers, expected);
    }
    for (const method of ["GET", "HEAD"]) {
      const request = new Request(assetUrl("missing.mp4"), { method: "OPTIONS", headers });
      request.headers.set("Access-Control-Request-Method", method);
      request.headers.set("Access-Control-Request-Headers", "Range");
      const response = await handleNomiLocalRequest(request);
      expect(response.status).toBe(scenario.allowed ? 204 : 403);
      expect(response.body).toBeNull();
      expectAssetHeaders(response.headers, expected, true);
    }
  });

  it.each([
    [undefined, undefined, 204],
    [" head ", " Range, rAnGe ", 204],
    ["POST", "Range", 403],
    ["OPTIONS", "Range", 403],
    ["", "Range", 403],
    ["GET", "Content-Type", 403],
    ["GET", "range, content-type", 403],
    ["GET", "range,", 403],
    ["HEAD", "", 403],
  ] as const)("checks preflight method %s and headers %s", async (method, names, status) => {
    const headers = new Headers({ Origin: "file://" });
    if (method !== undefined) headers.set("Access-Control-Request-Method", method);
    if (names !== undefined) headers.set("Access-Control-Request-Headers", names);
    const response = await handleNomiLocalRequest(new Request(assetUrl("missing.mp4"), { method: "OPTIONS", headers }));
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
    expectAssetHeaders(response.headers, status === 204 ? "file://" : null, true);
  });
});

describe("handleNomiLocalRequest", () => {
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
    expectAssetHeaders(response.headers, null);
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
      const headers = { Origin: "file://" };
      const response = await handleNomiLocalRequest(new Request("nomi-local://skill-preview/curated-candle-mood", { headers }));
      expect(response.status).toBe(200);
      expectAssetHeaders(response.headers, headers.Origin);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(fs.readFileSync(path.join(path.dirname(record.filePath), record.curation!.preview!.path)));
      const resized = await handleNomiLocalRequest(new Request("nomi-local://skill-preview/effect-character-three-view?w=112", { headers }));
      expect(resized.status).toBe(200);
      expectAssetHeaders(resized.headers, headers.Origin);
      expect(resized.headers.get("Content-Type")).toBe("image/png");
      expect(Buffer.from(await resized.arrayBuffer()).equals(Buffer.from("resized-112"))).toBe(true);
      for (const name of ["unknown", `${record.directoryName}/${record.curation!.preview!.path}`, "%2e%2e%2fprivate"]) {
        expect((await handleNomiLocalRequest(new Request(`nomi-local://skill-preview/${name}`))).status).toBe(404);
      }
    } finally { spy.mockRestore(); }
  });

  it("serves bundled onboarding-demo runtime assets with exact MIME types and blocks traversal", async () => {
    const url = "nomi-local://runtime/onboarding-demo/seedance-2.0-poster.jpg";
    const poster = await handleNomiLocalRequest(new Request(url));
    expect(poster.status).toBe(200);
    expectAssetHeaders(poster.headers, null);
    expect(poster.headers.get("Content-Type")).toBe("image/jpeg");
    expect(Buffer.from(await poster.arrayBuffer()).byteLength).toBeGreaterThan(10_000);

    for (const [range, status] of [["bytes=0-1", 206], ["bytes=-0", 416]] as const) {
      const headers = { Origin: "file://", Range: range };
      const response = await handleNomiLocalRequest(new Request(url, { method: "HEAD", headers }));
      expect(response.status).toBe(status);
      expectAssetHeaders(response.headers, headers.Origin);
    }

    for (const bad of [
      "nomi-local://runtime/onboarding-demo/../../package.json",
      "nomi-local://runtime/onboarding-demo/%2e%2e%2fpackage.json",
      "nomi-local://runtime/onboarding-demo/nonexistent.mp4",
      "nomi-local://runtime/onboarding-demo/readme.txt",
    ]) {
      expect((await handleNomiLocalRequest(new Request(bad))).status).toBe(404);
    }
  });

  it("serves every file of the bundled first film, sound included", async () => {
    for (const file of FIRST_FILM_FILE_NAMES) {
      const response = await handleNomiLocalRequest(new Request(firstFilmRuntimeUrl(file), { headers: { Origin: "file://", Range: "bytes=0-1" } }));
      expect(response.status, file).toBe(206);
      expect(response.headers.get("Content-Type"), file).toBe({ ".jpg": "image/jpeg", ".mp4": "video/mp4", ".mp3": "audio/mpeg" }[path.extname(file)]);
    }
    expect((await handleNomiLocalRequest(new Request(firstFilmRuntimeUrl("another.mp3")))).status).toBe(404);
  });
});
