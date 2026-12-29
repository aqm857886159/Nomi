import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as assetBytes from "../assets/assetBytes";
import * as paths from "./workspacePaths";
import { localAssetUrl, readLocalAssetAddress, stableAssetId } from "../assets/assetPaths";
import { createWorkspaceProject, readWorkspaceProject, saveWorkspaceProject, updateWorkspaceProject } from "./workspaceRepository";
import * as locks from "./workspaceManifestLock";
import { withWorkspaceManifestTransactionSync } from "./workspaceManifestTransaction";
import { resolveWorkspaceRelativePath, workspaceAssetsGeneratedDir, workspaceProjectFile } from "./workspacePaths";

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../resources/onboarding-demo");
const jpeg = (index: number) => fs.readFileSync(path.join(shots, `shot-${index}.jpg`));
const inline = (bytes: Buffer) => `data:image/jpeg;base64,${bytes.toString("base64")}`;
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-workspace-inline-"));
  roots.push(root);
  const deps = { settingsRoot: path.join(root, "settings"), defaultProjectsRoot: path.join(root, "projects") };
  const rootPath = path.join(root, "project");
  const { id, revision } = createWorkspaceProject({ rootPath, record: { name: "Image history", payload: {} } }, deps);
  const file = workspaceProjectFile(rootPath);
  const generated = workspaceAssetsGeneratedDir(rootPath);
  const primary = (bytes: Buffer, name = "original.jpg") => {
    const absolute = path.join(generated, name);
    fs.writeFileSync(absolute, bytes);
    const relative = path.relative(rootPath, absolute).replace(/\\/g, "/");
    return { url: localAssetUrl(id, relative), assetId: stableAssetId(id, relative) };
  };
  const images = () => fs.readdirSync(path.join(rootPath, "assets", "generated"), { recursive: true })
    .map(String).filter(name => name.endsWith(".jpg")).sort().map(name => ({
      file: name, hash: digest(fs.readFileSync(path.join(rootPath, "assets", "generated", name))),
    }));
  let baseRevision = revision;
  const save = async <T extends Record<string, unknown>>(payload: T) => {
    const result = await saveWorkspaceProject(id, { kind: "content", baseRevision, payload }, deps);
    baseRevision = result.revision;
    const written = JSON.parse(fs.readFileSync(file, "utf8")) as { payload: T };
    expect(written.payload).toEqual(result.payload);
    return written.payload;
  };
  const imagePath = (url: string) => {
    const address = readLocalAssetAddress(url);
    expect(address?.projectId).toBe(id);
    return resolveWorkspaceRelativePath(rootPath, address!.relativePath);
  };
  return { id, deps, images, primary, save, file, imagePath };
}

function receipt(urls: string[]) {
  return { code: 200, data: { id: "agent-runtime-3", status: "completed",
    result: { images: urls.map(url => ({ id: "agent-runtime-3", url: [url], filename: "fixture.jpg" })) },
  } };
}

describe("workspace image receipts", () => {
  it("keeps the same landed JPEG and task history when only text in the active draft changes", async () => {
    const { id, deps, images, primary, save, file } = fixture();
    const bytes = jpeg(4);
    const asset = primary(bytes);
    const raw = receipt([inline(bytes)]);
    const run = { id: "run-3", projectId: id, status: "success", taskId: raw.data.id,
      taskKind: "image", assetId: asset.assetId, resultId: "result-3", completedAt: 1798372539838, raw };
    const result = { id: run.resultId, type: "image", taskId: run.taskId, ...asset, raw };
    const active = { script: "draft A", runs: [run], history: [result] };
    const before = images();
    const a = await save(active);
    const afterA = images();
    const b = await save({ ...active, script: "draft B" });
    const afterB = images();
    const c = await save({ ...b, script: "draft C" });
    const afterC = images();
    const read = fs.readFileSync(file, "utf8");
    const reopened = readWorkspaceProject(id, deps);
    expect(before).toHaveLength(1);
    expect(afterB).toEqual(afterA);
    expect(afterC).toEqual(before);
    expect(a.runs).toEqual([{ ...run, raw: receipt([asset.url]) }]);
    expect(a.history).toEqual([{ ...result, raw: receipt([asset.url]) }]);
    expect(b).toEqual({ ...a, script: "draft B" });
    expect(c).toEqual({ ...a, script: "draft C" });
    expect(reopened?.payload).toEqual(c);
    expect(fs.readFileSync(file, "utf8")).toEqual(read);
    expect(images()).toEqual(before);
    expect(run.raw.data.result.images[0]!.url[0] === inline(bytes)).toBe(true);

    // 上游批次里还有第二张，历史顺序和回包顺序相反。不能全指向第一张，也不借同名的外项目素材。
    const otherBytes = jpeg(2);
    const other = primary(otherBytes, "second.jpg");
    const both = receipt([inline(bytes), inline(otherBytes)]);
    const foreign = fixture().primary(bytes);
    const history = [foreign, other, asset].map((item, index) => ({ ...result, ...item, id: `result-${index}`, raw: both }));
    const batch = await save({ runs: [{ ...run, raw: both }], history });
    const ordered = receipt([asset.url, other.url]);
    expect(batch.runs[0]!.raw).toEqual(ordered);
    expect(batch.history.map(item => item.raw)).toEqual([ordered, ordered, ordered]);
    expect(batch.history[0]!.url).toBe(foreign.url);
    expect(images()).toHaveLength(2);
  });

  it("keeps two distinct inline images available across saves even without landed assets", async () => {
    const { images, imagePath, save } = fixture();
    const bytes = [jpeg(4), jpeg(2)];
    const raw = receipt(bytes.map(inline));
    const active = { script: "A", runs: [{ raw }] };
    const a = await save(active);
    const afterA = images();
    const b = await save({ ...active, script: "B" });
    const afterB = images();
    expect(afterA.map(image => image.hash).sort()).toEqual(bytes.map(digest).sort());
    expect(afterB).toEqual(afterA);
    expect(b.runs).toEqual(a.runs);
    const paths = b.runs[0]!.raw.data.result.images.map(image => imagePath(image.url[0]!));
    expect(paths.map(file => digest(fs.readFileSync(file)))).toEqual(bytes.map(digest));

    // 同一位置换了内容后，不能把新内容当作旧回包，也不能覆盖用户放进去的图。
    fs.writeFileSync(paths[0]!, bytes[1]!);
    const c = await save({ ...active, script: "C" });
    const next = c.runs[0]!.raw.data.result.images.map(image => imagePath(image.url[0]!));
    expect(next[0]).not.toBe(paths[0]);
    expect(next[1]).toBe(paths[1]);
    expect(digest(fs.readFileSync(paths[0]!))).toBe(digest(bytes[1]!));
    expect(next.map(file => digest(fs.readFileSync(file)))).toEqual(bytes.map(digest));
    expect(images()).toHaveLength(3);
  });

  it("keeps the exact owner of each receipt through reordering, background delivery and a lock wait", async () => {
    const { id, deps, images, primary, save, file, imagePath } = fixture();
    const bytes = jpeg(4);
    const card = (name: string) => {
      const asset = primary(bytes, name);
      const raw = receipt([inline(bytes)]);
      const result = { type: "image", id: name, taskId: raw.data.id, ...asset, raw };
      const run = { projectId: id, taskId: result.taskId, resultId: result.id, assetId: result.assetId, raw };
      return { result, runs: [run] };
    };
    const a = card("a.jpg");
    const b = card("b.jpg");
    const owners = (input: unknown) => (input as { cards: typeof a[] }).cards.map(item => {
      const raw = item.runs[0]!.raw;
      return raw.data.result.images[0]!.url[0] === item.result.url;
    });
    const ab = owners(await save({ cards: [a, b] }));
    const ba = owners(await save({ cards: [b, a] }));
    let changes = 0;
    const background = await updateWorkspaceProject(id, () => {
      changes++;
      return { payload: { cards: [a] } };
    }, deps);
    const before = fs.readFileSync(file, "utf8");
    const count = images().length;
    const root = path.dirname(path.dirname(file));
    const lease = locks.tryAcquireWorkspaceManifestLock(root);
    const requestLock = locks.acquireWorkspaceManifestLock;
    const acquire = vi.spyOn(locks, "acquireWorkspaceManifestLock");
    const waiting = new Promise<void>((entered) => {
      acquire.mockImplementationOnce((...args) => {
        const pendingLease = requestLock(...args);
        entered();
        return pendingLease;
      });
    });
    const pending = saveWorkspaceProject(id, { kind: "content", baseRevision: background!.revision, payload: { cards: [a], script: "new draft" } }, deps);
    try {
      await Promise.race([waiting, pending.then(() => { throw new Error("saved without waiting for the manifest lock"); })]);
      const original = imagePath(a.result.url);
      fs.writeFileSync(original + ".replacement", jpeg(2));
      fs.renameSync(original + ".replacement", original);
    } finally {
      acquire.mockRestore();
      locks.releaseWorkspaceManifestLock(lease);
    }
    const written = await pending;
    expect(before).not.toBe(fs.readFileSync(file, "utf8"));
    const { cards } = written.payload as { cards: typeof a[] };
    const saved = imagePath(cards[0]!.runs[0]!.raw.data.result.images[0]!.url[0]!);
    const observations = { ab, ba, changes, background: owners(background?.payload), count,
      safe: fs.readFileSync(saved).equals(bytes), replacement: fs.readFileSync(imagePath(a.result.url)).equals(jpeg(2)) };
    expect(observations).toEqual({ ab: [true, true], ba: [true, true], changes: 1, background: [true], count: 2, safe: true, replacement: true });
  });

  it("reads each original once for a four-image receipt shared by all results", async () => {
    const { images, primary, save, imagePath, file } = fixture();
    const frame = jpeg(4);
    // 只改等长的 JPEG 注释，长度相同，内容不同。
    const tagged = (id: number) => Buffer.concat([frame.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 3, id]), frame.subarray(2)]);
    const batch = [1, 2, 3, 4].map(tagged);
    const raw = receipt(batch.map(inline));
    const history = batch.map((bytes, i) => ({
      type: "image", taskId: raw.data.id, ...primary(bytes, `shot-${i}.jpg`), raw,
    }));
    const draft = { runs: [{ taskId: raw.data.id, assetId: history[0]!.assetId, raw }], history };
    const expected = receipt(history.map(item => item.url));
    const original = imagePath(history[0]!.url);
    const replace = () => {
      fs.writeFileSync(original + ".new", tagged(5));
      fs.renameSync(original + ".new", original);
    };
    let probes = 0;
    let swap = false;
    const create = paths.createAssetProbe;
    const probe = vi.spyOn(paths, "createAssetProbe").mockImplementation(async root => {
      const check = await create(root);
      return async relative => {
        probes++;
        if (swap && relative.endsWith("shot-1.jpg")) {
          swap = false;
          replace();
        }
        return check(relative);
      };
    });
    const reads = vi.spyOn(assetBytes, "contentHashForFile");
    const parses = vi.spyOn(assetBytes, "parseDataUrl");
    const measure = async (script: string) => {
      probes = 0;
      reads.mockClear();
      parses.mockClear();
      const saved = await save({ ...draft, script });
      expect([...saved.runs, ...saved.history].map(item => item.raw)).toEqual(Array(5).fill(expected));
      return { probes, reads: reads.mock.calls.length, parses: parses.mock.calls.length };
    };
    try {
      const cold = await measure("A");
      const warm = await measure("B");
      const prior = fs.readFileSync(file, "utf8");
      swap = true;
      const [raced] = await Promise.allSettled([save({ ...draft, script: "C" })]);
      const untouched = prior === fs.readFileSync(file, "utf8");
      const next = await save({ ...draft, script: "D" });
      const actual = imagePath(next.runs[0]!.raw.data.result.images[0]!.url[0]!);
      expect(fs.readFileSync(actual).equals(batch[0]!)).toBe(true);
      expect(fs.readFileSync(original).equals(tagged(5))).toBe(true);
      expect(images()).toHaveLength(5);
      const counts = { cold, warm, race: raced?.status, untouched };
      expect(counts).toEqual({
        cold: { probes: 8, reads: 4, parses: 4 },
        warm: { probes: 8, reads: 0, parses: 0 },
        race: "rejected", untouched: true,
      });
    } finally {
      probe.mockRestore();
      reads.mockRestore();
      parses.mockRestore();
    }
  });

  it("does not publish a stale receipt when another original changes while the second JPEG lands", async () => {
    const { file, images, imagePath, primary, save } = fixture();
    await save({ script: "intact" });
    const previous = fs.readFileSync(file);
    const a = jpeg(4);
    const b = jpeg(2);
    const other = jpeg(3);
    const original = primary(a, "a.jpg");
    const raw = receipt([inline(a), inline(b)]);
    const result = { type: "image", ...original, taskId: raw.data.id, raw };
    const draft = { result, script: "pending" };
    const replace = imagePath(original.url);
    const write = fs.promises.writeFile.bind(fs.promises);
    let hits = 0;
    const inject = vi.spyOn(fs.promises, "writeFile").mockImplementation(async (target, data, options) => {
      await write(target, data, options);
      if (data instanceof Uint8Array && Buffer.from(data).equals(b) && typeof options === "object" && options?.flag === "wx") {
        hits++;
        expect(images().some(item => item.hash === digest(b))).toBe(true);
        expect(fs.readFileSync(file).equals(previous)).toBe(true);
        fs.writeFileSync(replace + ".new", other);
        fs.renameSync(replace + ".new", replace);
      }
    });
    const [landed] = await Promise.allSettled([save(draft)]).finally(() => inject.mockRestore());
    const unchanged = fs.readFileSync(file).equals(previous);
    const leaked = landed?.status === "fulfilled" &&
      fs.readFileSync(imagePath(landed.value.result.raw.data.result.images[0]!.url[0]!)).equals(other);
    const again = await save(draft);
    const recovered = again.result.raw.data.result.images.map(item => digest(fs.readFileSync(imagePath(item.url[0]!))));
    expect(recovered).toEqual([digest(a), digest(b)]);
    expect(fs.readFileSync(replace).equals(other)).toBe(true);
    expect(images().map(item => item.hash).sort()).toEqual([a, b, other].map(digest).sort());
    expect({ hits, status: landed?.status, unchanged, leaked }).toEqual({ hits: 1, status: "rejected", unchanged: true, leaked: false });
    expect(landed?.status === "rejected" && landed.reason).toMatchObject({ message: "Image source changed during project save" });
  });

  it("also refuses a synchronous publication if an identical existing image is replaced while the second JPEG lands", () => {
    const { file, primary, imagePath, id } = fixture();
    const a = jpeg(4);
    const b = jpeg(2);
    const other = jpeg(3);
    const own = primary(a);
    const first = imagePath(own.url);
    const second = path.join(path.dirname(first), "b.jpg");
    const before = fs.readFileSync(file, "utf8");
    const root = path.dirname(path.dirname(file));
    const write = fs.writeFileSync.bind(fs);
    let hits = 0;
    const inject = vi.spyOn(fs, "writeFileSync").mockImplementation((...args: Parameters<typeof fs.writeFileSync>) => {
      write(...args);
      if (args[1] instanceof Uint8Array && Buffer.from(args[1]).equals(b)) {
        hits++;
        write(first + ".new", other);
        fs.renameSync(first + ".new", first);
      }
    });
    try {
      expect(() => withWorkspaceManifestTransactionSync(root, transaction => {
        transaction.writeFile(first, a, "wx");
        transaction.writeFile(second, b, "wx");
        transaction.replaceJson(file, {
          ...JSON.parse(before), payload: { urls: [own.url, localAssetUrl(id, path.relative(root, second).replace(/\\/g, "/"))] },
        });
      })).toThrow("Image source changed during project save");
    } finally {
      inject.mockRestore();
    }
    expect(hits).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(fs.readFileSync(first).equals(other)).toBe(true);
    expect(fs.readFileSync(second).equals(b)).toBe(true);
  });
});
