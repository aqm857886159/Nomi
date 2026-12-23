import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, projectDirById } from "../projects/repository";
import { localAssetUrl } from "./assetPaths";
import { locateLocalAssets, missingLocalAssets } from "./localAssetFile";

// 「素材找不到」只在文件确实没了的时候说。导出前拿路径用的是 locateLocalAssets，时间轴问的是 missingLocalAssets，
// 后者就是前者答「没了」的那几个：两边不会一个说好好的、一个说找不到。

let userData = "";
let documents = "";
vi.mock("electron", () => ({
  app: { getPath: (name: string) => (name === "documents" ? documents : userData), getAppPath: () => process.cwd() },
}));

let projectId = "";
let folder = "";
const put = (name: string) => {
  fs.mkdirSync(path.join(folder, "assets"), { recursive: true });
  fs.writeFileSync(path.join(folder, "assets", name), "x");
  return localAssetUrl(projectId, `assets/${name}`);
};
const failing = (code: string) => Object.assign(new Error(code), { code });

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-locate-data-"));
  documents = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-locate-docs-"));
  projectId = String((createProject({ name: "locate" }) as { id: string }).id);
  folder = projectDirById(projectId)!;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const dir of [userData, documents]) fs.rmSync(dir, { recursive: true, force: true });
});

describe("一个地址的文件在不在", () => {
  it("在的给出磁盘路径；删掉就说没了；放回来又在", async () => {
    const kept = put("镜 01.mp4");
    const gone = put("shot 02.mp4");
    const file = path.join(folder, "assets", "shot 02.mp4");
    fs.rmSync(file);
    expect(await locateLocalAssets([kept, gone])).toEqual([{ state: "present", absolutePath: path.join(folder, "assets", "镜 01.mp4") }, { state: "missing" }]);
    expect(await missingLocalAssets([kept, gone])).toEqual([gone]);
    fs.writeFileSync(file, "x");
    expect(await missingLocalAssets([kept, gone])).toEqual([]);
  });

  it("整个项目文件夹不见了（移动硬盘拔了）：里面的都算没了；插回来又都在", async () => {
    const url = put("a.mp4");
    fs.renameSync(folder, `${folder}-拔了`);
    expect(await missingLocalAssets([url])).toEqual([url]);
    fs.renameSync(`${folder}-拔了`, folder);
    expect(await missingLocalAssets([url])).toEqual([]);
  });

  it("网络地址、空地址、写坏的地址都说不准，不喊丢了", async () => {
    const urls = ["https://cdn.example.com/a.mp4", "", "blob:abc", "nomi-local://asset/%E0%A4%A/x.mp4"];
    expect((await locateLocalAssets(urls)).map((file) => file.state)).toEqual(urls.map(() => "unknown"));
    expect(await missingLocalAssets(urls)).toEqual([]);
  });

  it.each(["EACCES", "EPERM", "EIO"])("磁盘答 %s：说不准，不喊丢了", async (code) => {
    const url = put("a.mp4");
    const real = fsp.realpath.bind(fsp);
    vi.spyOn(fsp, "realpath").mockImplementation((async (target: string) => {
      if (String(target).endsWith("a.mp4")) throw failing(code);
      return real(target);
    }) as typeof fsp.realpath);
    expect(await locateLocalAssets([url])).toEqual([{ state: "unknown" }]);
    expect(await missingLocalAssets([url])).toEqual([]);
  });

  it("磁盘一直不答：3 秒后当不知道，不把界面吊着", async () => {
    const url = put("a.mp4");
    vi.spyOn(fsp, "realpath").mockImplementation((() => new Promise(() => {})) as typeof fsp.realpath);
    const started = Date.now();
    expect(await missingLocalAssets([url])).toEqual([]);
    expect(Date.now() - started).toBeLessThan(3_900);
  }, 8_000);

  it("150 段一起问，同一个项目只开一次文件夹", async () => {
    const urls = Array.from({ length: 150 }, (_, index) => put(`shot-${index}.mp4`));
    const realpath = vi.spyOn(fsp, "realpath");
    expect(await missingLocalAssets(urls)).toEqual([]);
    expect(realpath.mock.calls.filter(([target]) => target === folder).length).toBeLessThanOrEqual(2);
  });
});
