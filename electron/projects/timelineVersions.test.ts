import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { keepTimelineVersion, listTimelineVersions, readTimelineVersion } from "./timelineVersions";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock("../logging/logger", () => ({ logError }));

const dirs: string[] = [];
const project = () => { const dir = makeTempDir("nomi-timeline-versions-"); dirs.push(dir); return dir; };
const versionsDir = (dir: string) => path.join(dir, ".nomi", "timeline-versions");
const files = (dir: string) => (fs.existsSync(versionsDir(dir)) ? fs.readdirSync(versionsDir(dir)).sort() : []);
afterEach(() => {
  logError.mockClear();
  for (const dir of dirs.splice(0)) {
    if (fs.existsSync(versionsDir(dir))) fs.chmodSync(versionsDir(dir), 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const cut = (content: string, at = "2026-12-27T04:40:12.345Z") => ({
  at, content, by: "assistant" as const, said: "先剪出第一遍", done: [{ what: "first", count: 12 }], seconds: 48.2,
  files: ["nomi-local://asset/p1/assets/shot-3.mp4", `nomi-local://asset/p1/assets/${content}.mp4`],
  // 往后新加的字段、这一版认不出的内容，都原样回来。
  timeline: { version: 1, fps: 30, tracks: [{ id: "videoTrack", clips: [{ id: "c1", futureField: { deep: [1, "二"] } }] }], notYetInvented: true },
});

describe("timeline versions", () => {
  it("gives the kept cut back exactly, under the project's own .nomi folder and nowhere else", async () => {
    const dir = project();
    const { row, fresh } = await keepTimelineVersion(dir, cut("0a1b2c3d4e5f6071"));
    expect(fresh).toBe(true);
    expect(files(dir)).toEqual(["20261227T044012Z-0a1b2c3d4e5f6071.json.gz"]);
    expect(fs.readdirSync(dir)).toEqual([".nomi"]);
    expect(await readTimelineVersion(dir, row.id)).toEqual(cut("0a1b2c3d4e5f6071"));
  });

  it("lists every version newest first, without the timelines", async () => {
    const dir = project();
    for (let i = 0; i < 70; i += 1) {
      await keepTimelineVersion(dir, cut(i.toString(16).padStart(16, "0"), new Date(Date.UTC(2026, 11, 27, 4, i)).toISOString()));
    }
    const { rows, files: used } = await listTimelineVersions(dir);
    expect(rows).toHaveLength(70);
    const { timeline: _timeline, files: _files, ...row } = cut("0000000000000045", "2026-12-27T05:09:00.000Z");
    expect(rows[0]).toEqual({ ...row, id: "20261227T050900Z-0000000000000045" });
    expect(rows.map((row) => row.at)).toEqual([...rows.map((row) => row.at)].sort().reverse());
    expect(rows.some((listed) => "timeline" in listed || "files" in listed)).toBe(false);
    // 用着的文件合成一份：70 版都用的那条只说一次。
    expect(used).toHaveLength(71);
  });

  it("keeps one copy of the same cut, and says which row it already is", async () => {
    const dir = project();
    const first = await keepTimelineVersion(dir, cut("0a1b2c3d4e5f6071"));
    const again = await keepTimelineVersion(dir, cut("0a1b2c3d4e5f6071", "2026-12-27T09:00:00.000Z"));
    expect(again).toEqual({ row: first.row, fresh: false });
    expect(files(dir)).toHaveLength(1);
  });

  it("a damaged file loses only its own row, and the same cut can be kept again", async () => {
    const dir = project();
    const bad = await keepTimelineVersion(dir, cut("0a1b2c3d4e5f6071"));
    const good = await keepTimelineVersion(dir, cut("1111111111111111", "2026-12-27T05:00:00.000Z"));
    fs.writeFileSync(path.join(versionsDir(dir), `${bad.row.id}.json.gz`), zlib.gzipSync('{"said":"雨夜里她推开门'));
    expect((await listTimelineVersions(dir)).rows.map((row) => row.id)).toEqual([good.row.id]);
    // 日志里没有片子的内容。
    expect(JSON.stringify(logError.mock.calls)).not.toContain("雨夜");
    expect(logError).toHaveBeenCalled();
    expect((await keepTimelineVersion(dir, cut("0a1b2c3d4e5f6071", "2026-12-27T06:00:00.000Z"))).fresh).toBe(true);
    expect((await listTimelineVersions(dir)).rows).toHaveLength(2);
  });

  it("an old project has no versions yet, and looking does not create anything", async () => {
    const dir = project();
    expect(await listTimelineVersions(dir)).toEqual({ rows: [], files: [] });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("a row written by a newer Nomi is still listed", async () => {
    const dir = project();
    const newer = { ...cut("0a1b2c3d4e5f6071"), done: [{ what: "graded-colours", count: 3 }], mood: "warm", by: "a-friend" };
    const { row } = await keepTimelineVersion(dir, newer);
    expect((await listTimelineVersions(dir)).rows[0]).toMatchObject({ id: row.id, done: [{ what: "graded-colours", count: 3 }] });
    expect((await listTimelineVersions(dir)).rows[0].by).toBeUndefined();
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a version that cannot be opened right now makes the whole list unread, not one row shorter", async () => {
    const dir = project();
    const { row } = await keepTimelineVersion(dir, cut("0a1b2c3d4e5f6071"));
    fs.chmodSync(path.join(versionsDir(dir), `${row.id}.json.gz`), 0o000);
    await expect(listTimelineVersions(dir)).rejects.toMatchObject({ code: "EACCES" });
  });

  it("refuses ids that are not a version of this project", async () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, "secret.json.gz"), zlib.gzipSync("{}"));
    for (const id of ["../../secret", "20261227T044012Z-0a1b2c3d4e5f6071/../../../secret", "", null, 7, {}]) {
      await expect(readTimelineVersion(dir, id)).rejects.toThrow("invalid timeline version id");
    }
  });

  it("refuses to keep a version without a timeline or with a made-up row", async () => {
    const dir = project();
    await expect(keepTimelineVersion(dir, { ...cut("0a1b2c3d4e5f6071"), timeline: null })).rejects.toThrow();
    await expect(keepTimelineVersion(dir, { ...cut("0a1b2c3d4e5f6071"), content: "../../x" })).rejects.toThrow();
    await expect(keepTimelineVersion(dir, { ...cut("0a1b2c3d4e5f6071"), at: "昨天" })).rejects.toThrow();
    expect(files(dir)).toEqual([]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("says so when it cannot be written, leaving no half file", async () => {
    const dir = project();
    fs.mkdirSync(versionsDir(dir), { recursive: true });
    fs.chmodSync(versionsDir(dir), 0o555);
    await expect(keepTimelineVersion(dir, cut("0a1b2c3d4e5f6071"))).rejects.toMatchObject({ code: "EACCES" });
    expect(files(dir)).toEqual([]);
  });
});
