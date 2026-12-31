import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadUrls, installers } from "../scripts/marketing/downloads.mjs";
import worker, { type WorkerEnv } from "./index";

const RELEASES = "/aqm857886159/Nomi/releases";
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();

/** R2 该怎么反应照本机 workerd 实测的写：SHA256 不符就拒收（10037），条件不满足的写回 null。 */
class FakeBucket {
  objects = new Map<string, { bytes: Uint8Array; sha256?: Buffer }>();

  private object(key: string, range?: { offset: number; length: number }) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const body = range ? stored.bytes.slice(range.offset, range.offset + range.length) : stored.bytes;
    const checksums = stored.sha256 ? { sha256: new Uint8Array(stored.sha256).buffer } : {};
    const etag = createHash("md5").update(stored.bytes).digest("hex");
    return { size: stored.bytes.length, checksums, etag, httpEtag: `"${etag}"`, body: new Blob([body as BlobPart]).stream(), text: async () => new TextDecoder().decode(body) };
  }

  async head(key: string) {
    return this.object(key);
  }

  async get(key: string, options?: { range?: { offset: number; length: number } }) {
    return this.object(key, options?.range);
  }

  async put(key: string, value: ReadableStream<Uint8Array> | string, options: { sha256?: string; onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } } = {}) {
    const bytes = new Uint8Array(await new Response(value).arrayBuffer());
    const { sha256: expected, onlyIf } = options;
    if (expected && sha256(bytes).toString("hex") !== expected) throw new Error("put: The SHA-256 checksum you specified did not match what we received. (10037)");
    if (onlyIf?.etagDoesNotMatch === "*" && this.objects.has(key)) return null;
    if (onlyIf?.etagMatches && this.object(key)?.etag !== onlyIf.etagMatches) return null;
    this.objects.set(key, { bytes, ...(expected && { sha256: sha256(bytes) }) });
    return this.object(key);
  }

  async list({ prefix }: { prefix: string }) {
    return { objects: [...this.objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) };
  }

  async delete(keys: string[]) {
    for (const key of keys) this.objects.delete(key);
  }
}

/** 发布页：最新是哪一版、每版哪些文件。`sent` 记下给出去的每个大文件。 */
const github = { latest: "", releases: {} as Record<string, Record<string, Uint8Array>>, sent: [] as string[], onSend: (_file: string) => {} };

function publish(tag: string) {
  const windows = new TextEncoder().encode(`${tag} windows installer`);
  const files: Record<string, Uint8Array> = {
    "Nomi-mac-arm64.dmg": new TextEncoder().encode(`${tag} arm64 installer`),
    "Nomi-mac-intel.dmg": new TextEncoder().encode(`${tag} intel installer`),
    "Nomi-win-x64.exe": windows,
    "Nomi-windows-setup.exe": windows,
    "latest.yml": new TextEncoder().encode(`version: ${tag}\nstagingPercentage: 10\n`),
  };
  const sums = Object.entries(files).map(([file, bytes]) => `${sha256(bytes).toString("hex")}  ${file}\n`).join("");
  github.releases[tag] = { ...files, "SHA256SUMS.txt": new TextEncoder().encode(sums) };
  github.latest = tag;
}

async function answerAsGitHub(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  expect(url.host).toBe("github.com");
  expect(init?.cache).toBe("no-store");
  if (url.pathname === `${RELEASES}/latest`) return Response.json({ tag_name: github.latest });
  if (url.pathname === `${RELEASES}.atom`) return new Response("<feed/>");
  const [, tag, file] = /\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname) ?? [];
  const bytes = github.releases[tag]?.[file];
  if (!bytes) return new Response(null, { status: 404 });
  if (!/\.(yml|txt)$/.test(file)) github.sent.push(file);
  github.onSend(file);
  return new Response(bytes as BodyInit);
}

let bucket: FakeBucket;
let env: WorkerEnv;
const copy = () => worker.scheduled(undefined, env);
const ask = (path: string, headers: Record<string, string> = {}) => worker.fetch(new Request(`https://nomiaqm.com${path}`, { headers }), env);
/** 像浏览器那样点下载：我们自己域名里的跳转跟着走，走到 github.com 就停下。 */
async function click(target: string, headers: Record<string, string> = {}) {
  const first = await ask(`/download/${target}`, headers);
  const location = first.headers.get("Location")!;
  return location.startsWith("/") ? ask(location, headers) : first;
}

beforeEach(async () => {
  Object.assign(github, { latest: "", releases: {}, sent: [], onSend: () => {} });
  vi.stubGlobal("fetch", vi.fn(answerAsGitHub));
  vi.spyOn(console, "error").mockImplementation(() => {});
  bucket = new FakeBucket();
  env = { ASSETS: { fetch: async () => new Response("asset") }, CLIPS: bucket };
  publish("v1.0.0");
  await copy();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("安装包从自己的存储给", () => {
  it("三个安装包都从我们自己的域名下得到原来那一份，存下来叫原来的名字", async () => {
    for (const { target, file } of Object.values(installers)) {
      const response = await click(target);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Disposition")).toBe(`attachment; filename="${file}"`);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(github.releases["v1.0.0"][file]);
    }
    expect(github.sent).toEqual(["Nomi-mac-arm64.dmg", "Nomi-mac-intel.dmg", "Nomi-win-x64.exe"]);
  });

  it("断了接着下：给后半段；手里那半段不是我们给的，就整份重来；越界回 416", async () => {
    const whole = "v1.0.0 arm64 installer";
    const etag = (await click("mac-arm64")).headers.get("ETag")!;
    const rest = await click("mac-arm64", { Range: "bytes=7-", "If-Range": etag });
    expect([rest.status, rest.headers.get("Content-Range"), await rest.text()]).toEqual([206, `bytes 7-${whole.length - 1}/${whole.length}`, whole.slice(7)]);
    const other = await click("mac-arm64", { Range: "bytes=7-", "If-Range": '"from-github"' });
    expect([other.status, await other.text()]).toEqual([200, whole]);
    expect((await click("mac-arm64", { Range: "bytes=999-" })).status).toBe(416);
  });
});

describe("哪一版是现在", () => {
  it("少一个字节的文件进不来，人继续拿到上一版", async () => {
    publish("v1.1.0");
    const files = github.releases["v1.1.0"];
    files["Nomi-mac-intel.dmg"] = files["Nomi-mac-intel.dmg"].slice(0, -1);
    await expect(copy()).rejects.toThrow("10037");
    expect(await (await click("mac-arm64")).text()).toBe("v1.0.0 arm64 installer");
  });

  it("抄到一半发布页换了最新一版（这一版刚被停），清单不翻", async () => {
    publish("v1.1.0");
    github.onSend = (file) => { if (file === "Nomi-win-x64.exe") github.latest = "v1.0.0"; };
    await copy();
    expect(await (await click("mac-arm64")).text()).toBe("v1.0.0 arm64 installer");
  });

  it("停发退回上一版：下一次定时就跟着退，不用重新抄", async () => {
    publish("v1.1.0");
    await copy();
    expect(await (await click("mac-arm64")).text()).toBe("v1.1.0 arm64 installer");
    github.latest = "v1.0.0";
    github.sent = [];
    await copy();
    expect(await (await click("mac-arm64")).text()).toBe("v1.0.0 arm64 installer");
    expect(github.sent).toEqual([]);
  });

  it("只清掉更老的那一版，桶里别的东西一个不动", async () => {
    const others = ["clips/a.mp4", "releases/notes.txt", `releases/v1.0.0/${"a".repeat(64)}.mp4`];
    for (const key of others) await bucket.put(key, "not ours");
    for (const tag of ["v1.1.0", "v1.2.0"]) {
      publish(tag);
      await copy();
    }
    const left = [...bucket.objects.keys()];
    expect(left).toEqual(expect.arrayContaining(others));
    expect(new Set(left.filter((key) => !others.includes(key)).map((key) => key.split("/")[1]))).toEqual(new Set(["manifest.json", "v1.1.0", "v1.2.0"]));
  });
});

describe("坏了就回 GitHub，不许原地打转", () => {
  const broken: Array<[string, () => void]> = [
    ["清单指着没抄完的一版", () => { for (const key of bucket.objects.keys()) if (!key.endsWith(".json")) bucket.objects.delete(key); }],
    ["存的那份大小不对", () => { for (const [key, stored] of bucket.objects) if (!key.endsWith(".json")) stored.bytes = stored.bytes.slice(1); }],
    ["清单是半截的", () => void bucket.put("releases/manifest.json", "{")],
    ["清单缺了文件那一栏", () => void bucket.put("releases/manifest.json", '{"releases":[{"tag":"v1.0.0"}]}')],
    ["存储整个连不上", () => { env.CLIPS = new Proxy(bucket, { get: () => () => Promise.reject(new Error("down")) }); }],
    ["存储一直不回话", () => { env.CLIPS = new Proxy(bucket, { get: () => () => new Promise(() => {}) }); }],
  ];
  it.each(broken)("%s：每个安装包都跳到发布页上的原文件", async (_name, breakIt) => {
    breakIt();
    vi.useFakeTimers();
    for (const { target, file } of Object.values(installers)) {
      const answer = click(target);
      await vi.advanceTimersByTimeAsync(10_000);
      const location = (await answer).headers.get("Location");
      expect([`https://github.com${RELEASES}/latest/download/${file}`, `https://github.com${RELEASES}/download/v1.0.0/${file}`]).toContain(location);
    }
  });

  it("给人点的地址在我们自己的域名，GitHub 也连不上时软件更新照样指向 github.com 同一个地址", async () => {
    for (const url of Object.values(downloadUrls)) expect(new URL(url).host).toBe("nomiaqm.com");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("unreachable"); }));
    for (const path of [`${RELEASES}.atom`, `${RELEASES}/download/v1.0.0/latest.yml`, `${RELEASES}/download/v0.9.0/Nomi-win-x64.exe`]) {
      expect((await ask(path)).headers.get("Location")).toBe(`https://github.com${path}`);
    }
    expect((await ask(`/api/v3/repos${RELEASES}/latest`)).headers.get("Location")).toBe(`https://github.com${RELEASES}/latest`);
  });
});

it("软件问更新：最新一版和放量比例每次现取，改了马上生效，也不把访客带的东西转给 GitHub", async () => {
  const yml = `${RELEASES}/download/v1.0.0/latest.yml`;
  expect(await (await ask(`/api/v3/repos${RELEASES}/latest`)).json()).toEqual({ tag_name: "v1.0.0" });
  expect(await (await ask(yml, { "x-user-staging-id": "someone" })).text()).toContain("stagingPercentage: 10");
  github.releases["v1.0.0"]["latest.yml"] = new TextEncoder().encode("stagingPercentage: 0\n");
  expect(await (await ask(yml)).text()).toBe("stagingPercentage: 0\n");
  expect(JSON.stringify(vi.mocked(fetch).mock.calls)).not.toContain("someone");
});
