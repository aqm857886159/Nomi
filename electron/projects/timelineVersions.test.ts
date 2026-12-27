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
  // 往后新加的字段、这一版认不出的内容，都原样回来。
  timeline: { version: 1, fps: 30, tracks: [{ id: "videoTrack", clips: [{ id: "c1", futureField: { deep: [1, "二"] } }] }], notYetInvented: true },
});

describe("timeline versions", () => {
  it("gives the kept cut back exactly, under the project's own .nomi folder and nowhere else", async () => {
    const dir = project();
    const { row, fresh } = await keepTimelineVersion(dir, cut("0a1b2c3d"));
    expect(fresh).toBe(true);
    expect(files(dir)).toEqual(["20261227T044012Z-0a1b2c3d.json.gz"]);
    expect(fs.readdirSync(dir)).toEqual([".nomi"]);
    expect(await readTimelineVersion(dir, row.id)).toEqual(cut("0a1b2c3d"));
  });

  it("lists every version newest first, without the timelines", async () => {
    const dir = project();
    for (let i = 0; i < 70; i += 1) {
      await keepTimelineVersion(dir, cut(i.toString(16).padStart(8, "0"), new Date(Date.UTC(2026, 11, 27, 4, i)).toISOString()));
    }
    const rows = await listTimelineVersions(dir);
    expect(rows).toHaveLength(70);
    expect(rows[0]).toEqual({ ...cut("00000045", "2026-12-27T05:09:00.000Z"), timeline: undefined, id: "20261227T050900Z-00000045" });
    expect(rows.map((row) => row.at)).toEqual([...rows.map((row) => row.at)].sort().reverse());
    expect(rows.some((row) => "timeline" in row)).toBe(false);
  });

  it("keeps one copy of the same cut, and says which row it already is", async () => {
    const dir = project();
    const first = await keepTimelineVersion(dir, cut("0a1b2c3d"));
    const again = await keepTimelineVersion(dir, cut("0a1b2c3d", "2026-12-27T09:00:00.000Z"));
    expect(again).toEqual({ row: first.row, fresh: false });
    expect(files(dir)).toHaveLength(1);
  });

  it("a damaged file loses only its own row, and the same cut can be kept again", async () => {
    const dir = project();
    const bad = await keepTimelineVersion(dir, cut("0a1b2c3d"));
    const good = await keepTimelineVersion(dir, cut("11111111", "2026-12-27T05:00:00.000Z"));
    fs.writeFileSync(path.join(versionsDir(dir), `${bad.row.id}.json.gz`), zlib.gzipSync('{"said":"雨夜里她推开门'));
    expect((await listTimelineVersions(dir)).map((row) => row.id)).toEqual([good.row.id]);
    // 日志里没有片子的内容。
    expect(JSON.stringify(logError.mock.calls)).not.toContain("雨夜");
    expect(logError).toHaveBeenCalled();
    expect((await keepTimelineVersion(dir, cut("0a1b2c3d", "2026-12-27T06:00:00.000Z"))).fresh).toBe(true);
    expect(await listTimelineVersions(dir)).toHaveLength(2);
  });

  it("an old project has no versions yet, and looking does not create anything", async () => {
    const dir = project();
    expect(await listTimelineVersions(dir)).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("a row written by a newer Nomi is still listed", async () => {
    const dir = project();
    const newer = { ...cut("0a1b2c3d"), done: [{ what: "graded-colours", count: 3 }], mood: "warm" };
    const { row } = await keepTimelineVersion(dir, newer);
    expect((await listTimelineVersions(dir))[0]).toMatchObject({ id: row.id, done: [{ what: "graded-colours", count: 3 }] });
  });

  it("refuses ids that are not a version of this project", async () => {
    const dir = project();
    fs.writeFileSync(path.join(dir, "secret.json.gz"), zlib.gzipSync("{}"));
    for (const id of ["../../secret", "20261227T044012Z-0a1b2c3d/../../../secret", "", null, 7, {}]) {
      await expect(readTimelineVersion(dir, id)).rejects.toThrow("invalid timeline version id");
    }
  });

  it("refuses to keep a version without a timeline or with a made-up row", async () => {
    const dir = project();
    await expect(keepTimelineVersion(dir, { ...cut("0a1b2c3d"), timeline: null })).rejects.toThrow();
    await expect(keepTimelineVersion(dir, { ...cut("0a1b2c3d"), content: "../../x" })).rejects.toThrow();
    await expect(keepTimelineVersion(dir, { ...cut("0a1b2c3d"), at: "昨天" })).rejects.toThrow();
    expect(files(dir)).toEqual([]);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("says so when it cannot be written, leaving no half file", async () => {
    const dir = project();
    fs.mkdirSync(versionsDir(dir), { recursive: true });
    fs.chmodSync(versionsDir(dir), 0o555);
    await expect(keepTimelineVersion(dir, cut("0a1b2c3d"))).rejects.toMatchObject({ code: "EACCES" });
    expect(files(dir)).toEqual([]);
  });
});
