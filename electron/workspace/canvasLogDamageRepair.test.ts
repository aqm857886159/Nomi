import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localAssetUrl, stableAssetId } from "../assets/assetPaths";
import { assertLocalAssetTransportReady } from "../catalog/assetLocalization";
import { lostFilePath } from "../shared/canvas/canvasLogDamage";
import { redactDeep } from "../shared/redaction/redactKernel";
import { coverWithoutDamage, repairCanvasLogDamage } from "./canvasLogDamageRepair";
import { deriveProjectCover } from "./workspaceRepository";

/**
 * 坏法就是当年那一下：把好的画布整份走一遍 redactDeep。修补之后和好的那份比。
 * 真 0.25.1 落下来的坏项目在 canvasLogDamageRepair.oldUser.test.ts。
 */
type Json = Record<string, unknown>;
const ID = "project-1";
let root: string;

const put = (relativePath: string, content = "x"): string => {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return relativePath;
};
const manifest = (nodes: Json[], id = ID) => ({ id, revision: 3, payload: { timeline: { keep: 1 }, generationCanvas: { nodes, edges: [] } } });
const nodesOf = (record: { payload?: unknown }): Json[] => (record.payload as { generationCanvas: { nodes: Json[] } }).generationCanvas.nodes;
const repair = (nodes: Json[], id = ID): Json[] => nodesOf(repairCanvasLogDamage(manifest(nodes, id), root));
const backup = (nodes: Json[], id = ID): void => { put(".nomi/project.backup.json", JSON.stringify(manifest(nodes, id))); };
const image = (relativePath: string, patch: Json = {}): Json => ({ id: "r1", type: "image", url: localAssetUrl(ID, relativePath), createdAt: 1, ...patch });
/** 找不回来的地址：指到一个不存在的文件，到处都按「本地文件没了」处理。 */
const lost = (name: string, id = ID): string => localAssetUrl(id, lostFilePath(`n1/${name}`));
const card = (patch: Json): Json => ({ id: "n1", kind: "image", title: "镜头 1", prompt: "", references: [], ...patch });

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-log-damage-")); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe("没坏的项目", () => {
  it("原样返回同一个对象，不碰盘", () => {
    const good = manifest([card({ result: image("assets/a.png"), prompt: "打 13800138000 找我" })]);
    expect(repairCanvasLogDamage(good, path.join(root, "不存在"))).toBe(good);
  });

  it("创作者自己在提示词里写的 <path> 不动", () => {
    const own = card({ prompt: "把 <path> 画成一条小路" });
    backup([card({ prompt: "旧的一句" })]);
    expect(repair([own])).toEqual([own]);
  });
});

describe("图的地址", () => {
  it("按素材编号找回；历史、小图、旁边那份原始记录一起补", () => {
    const file = put("assets/generated/2026-12-24/a.png");
    put("assets/generated/2026-12-24/a.preview.jpg");
    put(`${file}.meta`, JSON.stringify({ thumbnailRelativePath: "assets/generated/2026-12-24/a.preview.jpg" }));
    const result = image(file, {
      assetId: stableAssetId(ID, file), previewState: "ready", thumbnailUrl: localAssetUrl(ID, "assets/generated/2026-12-24/a.preview.jpg"),
      raw: { asset: { data: { url: localAssetUrl(ID, file), relativePath: file, absolutePath: path.join(root, file) } } },
    });
    const good = [card({ result, history: [result] })];
    expect(repair(redactDeep(good))).toEqual(good);
  });

  it("小图没留下来就两栏一起拿掉，让现成的补预览重做；供应商的临时地址拿掉", () => {
    const file = put("assets/a.png");
    const damaged = redactDeep([card({ result: image(file, { assetId: stableAssetId(ID, file), previewState: "ready", thumbnailUrl: localAssetUrl(ID, "assets/a.preview.jpg"), providerUrl: "nomi-local://x/y" }) })]);
    expect(repair(damaged)[0]!.result).toEqual({ id: "r1", type: "image", url: localAssetUrl(ID, file), assetId: stableAssetId(ID, file), createdAt: 1 });
  });

  it("整个文件夹复制成新项目：素材编号对不上，按记录里的相对路径找回，地址用新项目的编号", () => {
    const file = put("assets/imported/a.png");
    const damaged = redactDeep([card({ result: image(file, { assetId: stableAssetId("project-old", file), raw: { asset: { data: { relativePath: file, url: localAssetUrl("project-old", file) } } } }) })]);
    expect(repair(damaged, "project-copy")[0]!.result).toMatchObject({ url: localAssetUrl("project-copy", file) });
  });

  it("记录里的相对路径指到项目外面，或文件已经没了：不补", () => {
    const outside = path.join(path.dirname(root), `${path.basename(root)}-外面.png`);
    fs.writeFileSync(outside, "x");
    for (const relativePath of [`../${path.basename(outside)}`, "assets/没了.png"]) {
      const damaged = [card({ result: { id: "r1", type: "image", url: "<path>", raw: { asset: { data: { relativePath } } } } })];
      expect(repair(damaged)[0]!.result).toMatchObject({ url: lost("r1") });
    }
    fs.rmSync(outside);
  });

  it("制作流程落上来的（没有素材编号）按运行记录找回，一次出几张各回各的", () => {
    const files = ["assets/generated/1.png", "assets/generated/2.mp4"].map((file) => put(file));
    const artifact = (file: string, kind: string, status = "ready") => ({ artifactId: file, jobId: "job-7", kind, status, projectRelativePath: file });
    put(".nomi/runs/run-1/run.json", JSON.stringify({ schemaVersion: 1, run: { artifacts: [{ kind: "brief", status: "ready" }, artifact(files[0]!, "image", "adopted"), artifact(files[1]!, "video")] } }));
    put(".nomi/runs/run-坏的/run.json", "{ 半截");
    const repaired = repair([card({ result: { id: "production-job-7-2", type: "video", url: "<path>" }, history: [{ id: "production-job-7", type: "image", url: "<path>" }, { id: "production-job-8", type: "image", url: "<path>" }] })])[0]!;
    expect(repaired.result).toMatchObject({ url: localAssetUrl(ID, files[1]!) });
    expect((repaired.history as Json[]).map((item) => item.url)).toEqual([localAssetUrl(ID, files[0]!), lost("production-job-8")]);
  });

  it.each([
    ["image-crop-gen-v2-n-1-1798", "crop-gen-v2-n-1-1798.png", {}],
    ["image-flip-h-gen-v2-n-1-1798", "edit-gen-v2-n-1-1798-flip-h.png", {}],
    ["image-rotate-left-gen-v2-n-1-1798", "edit-gen-v2-n-1-1798-rotate-left.png", {}],
    ["image-remove-bg-gen-v2-n-1-1798", "remove-bg-gen-v2-n-1-1798.png", {}],
    ["contact-sheet-1798", "contact-sheet-1798.png", {}],
    ["panorama-shot-gen-v2-n-1-1798", "panorama-shot-1798.png", {}],
    ["image-split-tile-1-1798", "split-gen-v2-n-1-1798-5.png", { sourceNodeId: "gen-v2-n-1", gridRows: 2, gridColumns: 3, gridRow: 1, gridColumn: 2 }],
  ])("在 Nomi 里改出来的图 %s 按同一时刻写下的文件名找回", (id, name, meta) => {
    const file = put(`assets/imported/sha256/abc/${name}`);
    put("assets/imported/sha256/def/split-gen-v2-n-1-1798-4.png");
    expect(repair([card({ meta, result: { id, type: "image", url: "<path>" } })])[0]!.result).toMatchObject({ url: localAssetUrl(ID, file) });
  });

  it("同名文件不止一个就认不准，不补", () => {
    put("assets/imported/sha256/abc/crop-n-1.png");
    put("assets/imported/sha256/def/crop-n-1.png");
    expect(repair([card({ result: { id: "image-crop-n-1", type: "image", url: "<path>" } })])[0]!.result).toMatchObject({ url: lost("image-crop-n-1") });
  });

  it("别处都没有才看备份：同一张卡、同一个结果编号才用；备份之后换过图的不用", () => {
    const old = image("assets/imported/随手传的.png", { id: "asset-1" });
    backup([card({ result: old, history: [old] })]);
    const damaged = { ...old, url: "<path>", versionNo: 1 };
    const [same] = repair([card({ result: damaged, history: [damaged] })]);
    expect(same!.result).toEqual({ ...old, versionNo: 1 });
    expect(same!.history).toEqual([{ ...old, versionNo: 1 }]);
    expect(repair([card({ result: { ...damaged, id: "asset-2" } })])[0]!.result).toMatchObject({ url: lost("asset-2") });
  });

  it("都找不到：地址改成一个不存在的文件，存盘后再开不再翻一遍", () => {
    const [repaired] = repair([card({ result: { id: "asset-1", type: "image", url: "<path>", thumbnailUrl: "<path>", previewState: "ready" } })]);
    expect(repaired!.result).toEqual({ id: "asset-1", type: "image", url: lost("asset-1") });
    const saved = manifest([repaired!]);
    expect(repairCanvasLogDamage(saved, root)).toBe(saved);
  });
});

describe("白板和拆出来的图层", () => {
  it("每张图各有编号：备份里同一份就连图带层找回来；备份之后又画过的不拿旧的盖", () => {
    const file = put("assets/generated/2026-12-24/layers.png");
    const board = (layers: number) => ({ canvasAssets: Array.from({ length: layers }, (_, i) => ({ id: `asset-${i}`, url: localAssetUrl(ID, file) })) });
    const split = (layers: number) => card({
      result: image(file, { assetId: stableAssetId(ID, file), raw: { whiteboardState: board(layers), layerSplit: { layers } } }), meta: { whiteboardState: board(layers) },
    });
    backup([split(3)]);
    expect(repair(redactDeep([split(3)]))).toEqual([split(3)]);
    const drawnAfter = repair(redactDeep([split(2)]))[0]!;
    expect(drawnAfter.meta).toEqual(redactDeep(split(2)).meta);
    expect(drawnAfter.result).toMatchObject({ url: localAssetUrl(ID, file), raw: { layerSplit: { layers: 2 } } });
  });
});

describe("卡上的字", () => {
  const good = card({ title: "联系 a@b.cn", prompt: "打 13800138000 找我", contentJson: { type: "doc", content: [{ type: "text", text: "a@b.cn" }] }, meta: { negative: "别出现 a@b.cn", imageWidth: 10 } });

  it("备份里还有就找回来，后来加的栏留着", () => {
    backup([good]);
    const damaged = { ...redactDeep(good), size: { width: 1 } };
    expect(repair([damaged])).toEqual([{ ...good, size: { width: 1 } }]);
  });

  it("备份之后又改过的字不拿旧的盖；备份是别的项目的不用", () => {
    backup([good]);
    const changed = [card({ prompt: "改过一句，打 «redacted» 找我" })];
    expect(repair(changed)).toEqual(changed);
    backup([good], "别的项目");
    expect(repair([redactDeep(good)])).toEqual([redactDeep(good)]);
  });

  it("手放的首帧图丢了不拿备份补：备份里的可能是后来换掉的那张", () => {
    backup([card({ prompt: "打 13800138000", meta: { firstFrameUrl: "nomi-local://asset/p/旧的.png", note: "a@b.cn" } })]);
    const [repaired] = repair([card({ prompt: "打 «redacted»", meta: { firstFrameUrl: "<path>", note: "«redacted»" } })]);
    expect(repaired).toMatchObject({ prompt: "打 13800138000", meta: { firstFrameUrl: lost("first-frame-1"), note: "a@b.cn" } });
  });
});

describe("手放进参考区、没有连线的", () => {
  it("丢几张就是几个地址，好的那张位置不变；先放一边的还对得上，同一张存两个键上的还是同一张", () => {
    const good = localAssetUrl(ID, "assets/好的.png");
    const [repaired] = repair([card({ meta: {
      referenceImageUrls: ["<path>", good, "<path>"], referenceParkedUrls: ["<path>"], referenceVideoUrls: ["<path>"],
      firstFrameUrl: "<path>", first_frame_url: "<path>", originalUrl: "<path>",
    } })]);
    expect(repaired!.meta).toEqual({
      referenceImageUrls: [lost("image-1"), good, lost("image-2")], referenceParkedUrls: [lost("image-1")], referenceVideoUrls: [lost("referenceVideoUrls-1")],
      firstFrameUrl: lost("first-frame-1"), first_frame_url: lost("first-frame-1"), originalUrl: "<path>",
    });
  });

  it("改写后的地址带去生成：付费和上传之前就停，说是参考素材的问题", () => {
    const [repaired] = repair([card({ meta: { referenceImageUrls: ["<path>"] } })]);
    expect(() => assertLocalAssetTransportReady(repaired!.meta, () => [], () => null)).toThrow(/asset-invalid.*lost-by-0\.25/s);
  });

  it("工作流自己声明的参考格也算", () => {
    const meta = {
      modelKey: "w", modelVendor: "comfyui-local", note: "<path>",
      parameterReferenceSlots: { modelKey: "w", vendorKey: "comfyui-local", slots: [{ key: "11.image", label: "图", group: "reference" }] },
    };
    expect(repair([card({ meta: { ...meta, "11.image": "<path>" } })])[0]!.meta).toEqual({ ...meta, "11.image": lost("11.image-1") });
  });
});

describe("项目库封面", () => {
  it("补得回来的照常当封面，补不回来的不拿去当", () => {
    const file = put("assets/a.png");
    const nodes = [card({ result: { id: "x", type: "image", url: "<path>" } }), card({ id: "n2", result: { id: "r", type: "image", url: "<path>", assetId: stableAssetId(ID, file) } })];
    expect(coverWithoutDamage(manifest(nodes), root, deriveProjectCover)).toEqual({ imageUrls: [localAssetUrl(ID, file)] });
    const video = manifest([card({ result: { id: "v", type: "video", url: "<path>" } })]);
    expect(coverWithoutDamage(video, root, deriveProjectCover)).toEqual({ imageUrls: [] });
    expect(coverWithoutDamage(repairCanvasLogDamage(video, root), root, deriveProjectCover)).toEqual({ imageUrls: [] });
  });
});
