/**
 * 老项目里的参考图：卡上另存的参考列表和提示词里的 @ 记的都是那张图的压小图地址，真图在素材卡上。
 * 按真用户的结构造：四张素材卡，三镜连着线，两镜是复制出来没带连线的；05、06 先说第二张、再说第一张。
 *
 * 图有两种存法，分开造、分开报，不混成一个数：图在本机（用户的项目就是这种：原图、小图、历史是同一个素材编号，
 * 文件真在项目文件夹里），和图在网上（卡上只有网址）。
 *
 * 一律写进盘、再从「打开项目」那条路读进来（读盘 → 迁移 → 恢复画布 → 接回没存完的那几笔），不直接调恢复函数：
 * 迁移会动连线和参考列表，绕过它看到的就不是用户打开后的样子。
 */
import fs from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { readLocalAssetAddress, stableAssetId } from "../../electron/assets/assetPaths";
import { appendEvents, readRecoveryTail, resetEventLogStateForTests } from "../../electron/events/eventLogRepository";
import { readProjectForOpening } from "../../electron/projects/projectOpenRead";
import { projectDirById, saveProject } from "../../electron/projects/repository";
import { referenceListPatch } from "../../electron/shared/canvas/canvasReferenceList";
import type { ProjectSaveCommand } from "../../electron/shared/contracts/projectSave";
import { encodeMention } from "../../electron/shared/storyboard/promptMentions";
import { createWorkbenchProjectPersistenceService } from "../../src/workbench/project/projectPersistenceService";
import { createDefaultWorkbenchProjectPayload } from "../../src/workbench/project/projectRecordSchema";
import type { PlanShot } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import type { StoryboardDesign } from "../../src/workbench/workbenchTypes";
import { ONLINE, onThisMachine, type PictureStore } from "./shownQuotedSent.testkit";

export type OldShot = { id: string; pictures: readonly [string, string]; says: readonly string[]; linked: boolean };
export const OLD_SHOTS: readonly OldShot[] = [
  { id: "02", pictures: ["A", "C"], says: ["A", "C"], linked: true },
  { id: "03", pictures: ["A", "B"], says: ["A", "B"], linked: true },
  { id: "04", pictures: ["A", "B"], says: ["A", "B"], linked: false },
  { id: "05", pictures: ["A", "D"], says: ["D", "A"], linked: true },
  { id: "06", pictures: ["A", "D"], says: ["D", "A"], linked: false },
];
const wordsOf = ({ id, says }: OldShot, { small }: PictureStore): string => `第 ${id} 镜，${says.map((name) => encodeMention(small(name))).join(" 看着 ")}`;

const NAMES = ["A", "B", "C", "D"] as const;
const sourceCards = (store: PictureStore, thumbnail: PictureStore["small"]) => NAMES.map((name, index) => {
  const file = readLocalAssetAddress(store.original(name));
  const result = { id: `r-${name}`, type: "image", createdAt: 1, url: store.original(name), thumbnailUrl: thumbnail(name), ...(file ? { assetId: stableAssetId(file.projectId, file.relativePath) } : {}) };
  return { id: `source-${name}`, kind: "asset", title: name, categoryId: "cast", position: { x: index * 300, y: 0 }, status: "success", meta: {}, result, history: [result] };
});
const shotCards = (store: PictureStore, meta: Record<string, unknown>) => OLD_SHOTS.map((shot, index) => ({
  id: `shot-${shot.id}`, kind: "image", title: shot.id, categoryId: "shots", shotIndex: index + 1, position: { x: index * 300, y: 600 }, status: "idle",
  prompt: wordsOf(shot, store), meta: { ...meta, ...referenceListPatch(shot.pictures.map(store.small)) },
}));
const links = OLD_SHOTS.filter(({ linked }) => linked).flatMap(({ id, pictures }) => pictures.map((name, order) => ({
  id: `e-${id}-${name}`, source: `source-${name}`, target: `shot-${id}`, order, mode: "reference",
})));

const MODEL = { modelKey: "seedream-5-5", modelVendor: "apimart" };
const PARAMS = { resolution: "2K" };
const identity = { ...MODEL, vendor: MODEL.modelVendor, archetype: { id: MODEL.modelKey, modeId: "edit" }, ...PARAMS };
const whole = (store: PictureStore, thumbnail = store.small) => ({ nodes: [...sourceCards(store, thumbnail), ...shotCards(store, identity)], edges: links, groups: [] });
const onlySources = (store: PictureStore) => ({ nodes: sourceCards(store, store.small), edges: [], groups: [] });
const table = (store: PictureStore): StoryboardDesign => ({
  id: "design", documentId: "doc", title: "老项目", committed: false, status: "draft", sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
  plan: { title: "老项目", anchors: [], shots: OLD_SHOTS.map((old, index): PlanShot => ({
    index: index + 1, shotId: `row-${old.id}`, shotKind: "image", durationSec: 0, anchorIds: [], ...MODEL, modeId: "edit", params: PARAMS, prompt: wordsOf(old, store),
    referenceBindings: { image_ref: old.pictures.map((name) => ({ url: store.small(name) })) },
  })) },
});

const empty = createDefaultWorkbenchProjectPayload();
const saved = (generationCanvas: object, more: object = {}) => ({ ...empty, ...more, generationCanvas: { ...empty.generationCanvas, ...generationCanvas } });
/** 盘上那几份：存好了的；镜头卡那几笔没来得及存的；压小图换过地址的；只有分镜表、镜头还没落成卡的。 */
const ON_DISK = {
  reopened: (store: PictureStore) => saved(whole(store)),
  tail: (store: PictureStore) => saved(onlySources(store), { generationCanvasLastSeq: 1 }),
  moved: (store: PictureStore) => saved(whole(store, store.remade)),
  table: (store: PictureStore) => saved(onlySources(store), { storyboardDesignsByDocumentId: { doc: [table(store)] } }),
};
export type OldProject = keyof typeof ON_DISK;
/** 图存在哪儿。用户的项目是「图在本机」，放最前。 */
export const STORES = { "图在本机": onThisMachine, "图在网上": () => ONLINE } satisfies Record<string, (projectId: string) => PictureStore>;
export type StoredWhere = keyof typeof STORES;
const idOf = (where: StoredWhere, name: OldProject) => `old-${where === "图在本机" ? "local" : "online"}-${name}`;
/** 交给 `buildWorld({ projects })`：由主人写进盘。 */
export const oldProjects = (Object.keys(STORES) as StoredWhere[]).flatMap((where) => (Object.keys(ON_DISK) as OldProject[]).map((name) => {
  const id = idOf(where, name);
  return { id, name: id, payload: ON_DISK[name](STORES[where](id)) };
}));

/** 本机那一种：图真在项目文件夹里，原图旁边放着压小图。每一份字节都不一样，认错了素材就露。 */
const HEADS = { ".png": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgZGIGAAAOAAfXb+R4AAAAAElFTkSuQmCC", ".jpg": "/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==" };
function putPicturesIn(projectId: string): void {
  const store = onThisMachine(projectId);
  for (const url of NAMES.flatMap((name) => [store.original(name), store.small(name)])) {
    const file = path.join(projectDirById(projectId)!, readLocalAssetAddress(url)!.relativePath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.concat([Buffer.from(HEADS[path.extname(file) as keyof typeof HEADS], "base64"), Buffer.from(path.basename(file))]));
  }
}

export type OpenedOldProject = {
  release(): void;
  /** 他动了一下卡、存好、关掉，再打开一次：存盘走真写盘那条路，第二次读的是上一次存下来的样子。 */
  saveAndReopen(): Promise<void>;
};
/** 像用户那样打开其中一份。 */
export async function openOldProject(where: StoredWhere, name: OldProject): Promise<OpenedOldProject> {
  const id = idOf(where, name);
  const store = STORES[where](id);
  if (where === "图在本机") putPicturesIn(id);
  // 第一笔已经存进盘了（盘上记着接到第 1 笔），第二笔没来得及。
  if (name === "tail") appendEvents(id, [onlySources(store), whole(store)].map((snapshot, index) => ({ id: `canvas-${index + 1}`, source: "user", type: "canvas.snapshot.restored", payload: { snapshot } })));
  const storage = new Map<string, string>();
  const save = async (projectId: string, command: ProjectSaveCommand) => ({ ok: true, value: await saveProject(projectId, command) });
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    nomiDesktop: { projects: { readAsync: readProjectForOpening, save }, events: { recoveryTail: readRecoveryTail } }, setTimeout, clearTimeout,
  }));
  const open = async () => {
    const service = createWorkbenchProjectPersistenceService({ setActiveProject: () => {}, isActiveProject: () => true });
    const project = await service.hydrateProject(id, { signal: new AbortController().signal, assertCurrent: () => {}, readProject: async (wanted) => ({ record: await readProjectForOpening(wanted) as never }) });
    if (!project) throw new Error("老项目没打开");
    return { service, project };
  };
  let { service, project } = await open();
  return {
    release: resetEventLogStateForTests,
    async saveAndReopen() {
      const failures: unknown[] = [];
      const close = service.bindProjectPersistence({ project, isHydrating: () => false, canPersist: () => true, onSaved: () => {}, onSaveError: (error) => failures.push(error) });
      const card = useGenerationCanvasStore.getState().nodes[0]!;
      useGenerationCanvasStore.getState().updateNode(card.id, { title: `${card.title} 改` });
      await close();
      const onDisk = (await readProjectForOpening(id))?.payload as { generationCanvas?: { nodes?: Array<{ id: string; title?: string }> } } | undefined;
      if (failures.length || onDisk?.generationCanvas?.nodes?.find((node) => node.id === card.id)?.title !== `${card.title} 改`) throw new Error(`没存进盘：${String(failures[0] ?? "盘上还是上一版")}`);
      ({ service, project } = await open());
    },
  };
}
