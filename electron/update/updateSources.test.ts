// 目标：我们的域名在就从我们这儿拿；它怎么坏，软件都自己转去 GitHub，拿到的还是同一版、对得上校验和的同一份；
// 放量没轮到的，换哪边都不推。
//
// 真的：electron-updater 的检查、下载、核对、落盘，两个 HTTP 服务器。假的只有 Electron 的联网那一层，换成 Node 的 http。
import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor";
import { NsisUpdater } from "electron-updater/out/NsisUpdater";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isReleaseFeedPath } from "../../worker/releaseFeed";
import { connectUpdateSources } from "./updateSources";

type Reply = (request: IncomingMessage, response: ServerResponse) => void;

/** 会回话的那一处等多久都行；要它不回话的那几条才只等一下。 */
const PLENTY = 20_000;
const A_MOMENT = 300;

const REPO = "/aqm857886159/Nomi/releases";
const INSTALLER = crypto.randomBytes(300_000);
const sha512 = (data: Buffer): string => crypto.createHash("sha512").update(data).digest("base64");
const yml = (rollout = 100): string =>
  `version: 0.26.0\nfiles:\n  - url: Nomi-win-x64.exe\n    sha512: ${sha512(INSTALLER)}\n    size: ${INSTALLER.length}\npath: Nomi-win-x64.exe\nsha512: ${sha512(INSTALLER)}\nreleaseDate: '2027-01-02T00:00:00.000Z'\nstagingPercentage: ${rollout}\n`;

const send = (body: string | Buffer, status = 200): Reply => (_request, response) => { response.writeHead(status, { "content-length": Buffer.byteLength(body) }).end(body); };
const never: Reply = () => undefined;
const errorPage = send("<!doctype html><title>Error</title><h1>502</h1>", 502);
const webPage = send("<!doctype html><title>Nomi</title><p>hello");
const refused: Reply = (request) => { request.socket.destroy(); };
const half = (then: (response: ServerResponse) => void): Reply => (_request, response) => {
  response.writeHead(200, { "content-length": INSTALLER.length });
  response.write(INSTALLER.subarray(0, INSTALLER.length / 2), () => then(response));
};

let root = "";
const cleanups: Array<() => void> = [];
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-update-sources-")); });
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  fs.rmSync(root, { recursive: true, force: true });
});

/** 一个发布页。`bad` 里写的那几个地址换成坏的回法。 */
async function site(latestPath: string, bad: { info?: Reply; manifest?: Reply; installer?: Reply; rollout?: number; waitMs?: number }) {
  const asked: string[] = [];
  const good: Record<string, Reply> = {
    [`${REPO}.atom`]: send(`<feed><entry><title>0.26.0</title><link href="https://github.com${REPO}/tag/v0.26.0"/><content>notes</content></entry></feed>`),
    [latestPath]: send(JSON.stringify({ tag_name: "v0.26.0" })),
    [`${REPO}/download/v0.26.0/latest.yml`]: bad.manifest ?? send(yml(bad.rollout)),
    [`${REPO}/download/v0.26.0/Nomi-win-x64.exe`]: send(INSTALLER),
  };
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "", "http://site");
    asked.push(pathname);
    const reply = (pathname.endsWith(".exe") ? bad.installer : bad.info) ?? good[pathname] ?? send("not found", 404);
    reply(request, response);
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  return { asked, host: `127.0.0.1:${(server.address() as AddressInfo).port}` };
}

async function app(bad: { own?: Parameters<typeof site>[1]; github?: Parameters<typeof site>[1] } = {}) {
  const own = await site(`/api/v3/repos${REPO}/latest`, bad.own ?? {});
  const github = await site(`/api/v3/repos${REPO}/latest`, bad.github ?? {});
  const updater = new NsisUpdater(null, {
    version: "0.25.2", name: "Nomi", isPackaged: true, appUpdateConfigPath: "", userDataPath: root, baseCachePath: root,
    whenReady: async () => undefined, quit: vi.fn(), relaunch: vi.fn(), onQuit: vi.fn(),
  });
  updater.autoDownload = false;
  updater.logger = null;
  Object.defineProperty(updater, "configOnDisk", { value: { value: Promise.resolve({ updaterCacheDirName: "nomi" }) } });
  const httpExecutor = Object.assign(new ElectronHttpExecutor(), {
    createRequest: (options: http.RequestOptions, callback: (response: IncomingMessage) => void) => http.request(options, callback),
  });
  Object.assign(updater, { httpExecutor, _testOnlyOptions: { platform: "win32", isUseDifferentialDownload: true } }); // 在哪台电脑上跑都按 Windows 问 latest.yml
  const events: string[] = [];
  for (const name of ["checking-for-update", "update-available", "update-not-available", "update-downloaded"] as const) updater.on(name, () => events.push(name));
  updater.on("error", () => undefined);
  const place = (host: string, { waitMs = PLENTY }: { waitMs?: number } = {}) => ({ source: { provider: "github", owner: "aqm857886159", repo: "Nomi", protocol: "http", host } as const, answerMs: waitMs, silenceMs: waitMs });
  const sources = connectUpdateSources(updater, { own: place(own.host, bad.own), github: place(github.host, bad.github) });
  return {
    own, github, events, check: () => updater.checkForUpdates(),
    download: (isWithdrawn = () => false) => sources.download(isWithdrawn),
    downloaded: () => fs.readFileSync(path.join(root, "nomi", "pending", "Nomi-win-x64.exe")),
  };
}

it("我们的域名在：查和下都从我们这儿走，GitHub 一次都不问；问的地址官网那头都认", async () => {
  const nomi = await app();
  await nomi.check();
  await nomi.download();
  expect(nomi.downloaded().equals(INSTALLER)).toBe(true);
  expect(nomi.github.asked).toEqual([]);
  expect(nomi.own.asked).toHaveLength(4);
  expect(nomi.own.asked.filter((asked) => !isReleaseFeedPath(asked))).toEqual([]);
});

it.each<[string, Parameters<typeof site>[1]]>([
  ["连不上", { info: refused }], ["接了不回话", { info: never, waitMs: A_MOMENT }], ["回错误页", { info: errorPage }], ["回了个网页", { info: webPage }],
  ["给的说明只有半截", { manifest: send("version: 0.26.0\nfiles:\n") }], ["给的说明是别的版本的", { manifest: send(yml().replace("version: 0.26.0", "version: 0.27.0")) }],
])("查更新时我们的域名%s：自己去问 GitHub，界面只看到一次有新版", async (_name, own) => {
  const nomi = await app({ own });
  expect((await nomi.check())?.updateInfo.version).toBe("0.26.0");
  expect(nomi.github.asked).toHaveLength(3);
  expect(nomi.events).toEqual(["checking-for-update", "update-available"]);
});

it.each<[string, Parameters<typeof site>[1]]>([
  ["连不上", { installer: refused }], ["接了不回话", { installer: never, waitMs: A_MOMENT }], ["回错误页", { installer: errorPage }], ["回了个网页", { installer: webPage }],
  ["下到一半断了", { installer: half((response) => response.destroy()) }], ["下到一半不动了", { installer: half(() => undefined), waitMs: A_MOMENT }],
  ["给的不是那一份", { installer: send(crypto.randomBytes(INSTALLER.length)) }],
])("下载时我们的域名%s：从 GitHub 从头下，下好的还是对得上的那一份", async (_name, own) => {
  const nomi = await app({ own });
  await nomi.check();
  await nomi.download();
  expect(nomi.downloaded().equals(INSTALLER)).toBe(true);
  expect(nomi.github.asked).toEqual([`${REPO}/download/v0.26.0/Nomi-win-x64.exe`]);
  expect(nomi.events).toEqual(["checking-for-update", "update-available", "update-downloaded"]);
});

it("放量没轮到：我们的域名说了算；它坏了去问 GitHub，也一样不推", async () => {
  for (const own of [{ rollout: 0 }, { info: errorPage }]) {
    const nomi = await app({ own, github: { rollout: 0 } });
    expect((await nomi.check())?.isUpdateAvailable).toBe(false);
    expect(nomi.github.asked).toHaveLength(own.info ? 3 : 0);
  }
});

it("我们的域名坏了、GitHub 又接了不回话：查和下都报连不上，不会一直转；它好了再点一次就下好", async () => {
  const unchecked = await app({ own: { info: errorPage }, github: { info: never, waitMs: A_MOMENT } });
  await expect(unchecked.check()).rejects.toMatchObject({ code: "ETIMEDOUT" });

  const replies: Reply[] = [never];
  const nomi = await app({ own: { installer: errorPage }, github: { installer: (...at) => (replies.shift() ?? send(INSTALLER))(...at), waitMs: A_MOMENT } });
  await nomi.check();
  await expect(nomi.download()).rejects.toMatchObject({ code: "ETIMEDOUT" });
  await nomi.download();
  expect(nomi.downloaded().equals(INSTALLER)).toBe(true);
});

it("两边都下不来就报错，什么都不留下；这一版已经被收回的，不再换 GitHub 下", async () => {
  const broken = await app({ own: { installer: errorPage }, github: { installer: send(crypto.randomBytes(INSTALLER.length)) } });
  await broken.check();
  await expect(broken.download()).rejects.toMatchObject({ code: "ERR_CHECKSUM_MISMATCH" });
  expect(() => broken.downloaded()).toThrow();

  const withdrawn = await app({ own: { installer: errorPage } });
  await withdrawn.check();
  await expect(withdrawn.download(() => true)).rejects.toThrow();
  expect(withdrawn.github.asked).toEqual([]);
});
