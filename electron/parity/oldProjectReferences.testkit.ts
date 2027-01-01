/**
 * 老项目里的参考图：卡上另存的参考列表和提示词里的 @ 记的都是那张图的压小图地址，真图在素材卡上。
 * 按真用户的结构造：四张素材卡，三镜连着线，两镜是复制出来没带连线的；05、06 先说第二张、再说第一张。
 *
 * 一律写进盘、再从「打开项目」那条路读进来（读盘 → 迁移 → 恢复画布 → 接回没存完的那几笔），不直接调恢复函数：
 * 迁移会动连线和参考列表，绕过它看到的就不是用户打开后的样子。
 */
import { vi } from "vitest";
import { appendEvents, readRecoveryTail, resetEventLogStateForTests } from "../events/eventLogRepository";
import { readProjectForOpening } from "../projects/projectOpenRead";
import { referenceListPatch } from "../shared/canvas/canvasReferenceList";
import { encodeMention } from "../shared/storyboard/promptMentions";
import { createWorkbenchProjectPersistenceService } from "../../src/workbench/project/projectPersistenceService";
import { createDefaultWorkbenchProjectPayload } from "../../src/workbench/project/projectRecordSchema";
import type { PlanShot } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import type { StoryboardDesign } from "../../src/workbench/workbenchTypes";
import type { World } from "../../tests/world";
import { original, small } from "./shownQuotedSent.testkit";

export type OldShot = { id: string; pictures: readonly [string, string]; says: readonly string[]; linked: boolean };
export const OLD_SHOTS: readonly OldShot[] = [
  { id: "02", pictures: ["A", "C"], says: ["A", "C"], linked: true },
  { id: "03", pictures: ["A", "B"], says: ["A", "B"], linked: true },
  { id: "04", pictures: ["A", "B"], says: ["A", "B"], linked: false },
  { id: "05", pictures: ["A", "D"], says: ["D", "A"], linked: true },
  { id: "06", pictures: ["A", "D"], says: ["D", "A"], linked: false },
];
/** 压小图后来重做过，素材卡上换了地址；老镜头记着的还是原来那个。 */
const remade = (name: string): string => small(`${name}-remade`);
const wordsOf = ({ id, says }: OldShot, address: (name: string) => string): string => `第 ${id} 镜，${says.map((name) => encodeMention(address(name))).join(" 看着 ")}`;

const sourceCards = (thumbnail: (name: string) => string) => ["A", "B", "C", "D"].map((name, index) => ({
  id: `source-${name}`, kind: "asset", title: name, categoryId: "cast", position: { x: index * 300, y: 0 }, status: "success", meta: {},
  result: { id: `r-${name}`, type: "image", createdAt: 1, url: original(name), thumbnailUrl: thumbnail(name) },
}));
const shotCards = (meta: Record<string, unknown>) => OLD_SHOTS.map((shot, index) => ({
  id: `shot-${shot.id}`, kind: "image", title: shot.id, categoryId: "shots", shotIndex: index + 1, position: { x: index * 300, y: 600 }, status: "idle",
  prompt: wordsOf(shot, small), meta: { ...meta, ...referenceListPatch(shot.pictures.map(small)) },
}));
const links = OLD_SHOTS.filter(({ linked }) => linked).flatMap(({ id, pictures }) => pictures.map((name, order) => ({
  id: `e-${id}-${name}`, source: `source-${name}`, target: `shot-${id}`, order, mode: "reference",
})));

const MODEL = { modelKey: "seedream-5-5", modelVendor: "apimart" };
const PARAMS = { resolution: "2K" };
const identity = { ...MODEL, vendor: MODEL.modelVendor, archetype: { id: MODEL.modelKey, modeId: "edit" }, ...PARAMS };
const whole = (thumbnail: (name: string) => string) => ({ nodes: [...sourceCards(thumbnail), ...shotCards(identity)], edges: links, groups: [] });
const table: StoryboardDesign = {
  id: "design", documentId: "doc", title: "老项目", committed: false, status: "draft", sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
  plan: { title: "老项目", anchors: [], shots: OLD_SHOTS.map((old, index): PlanShot => ({
    index: index + 1, shotId: `row-${old.id}`, shotKind: "image", durationSec: 0, anchorIds: [], ...MODEL, modeId: "edit", params: PARAMS, prompt: wordsOf(old, small),
    referenceBindings: { image_ref: old.pictures.map((name) => ({ url: small(name) })) },
  })) },
};

const empty = createDefaultWorkbenchProjectPayload();
const saved = (generationCanvas: object, more: object = {}) => ({ ...empty, ...more, generationCanvas: { ...empty.generationCanvas, ...generationCanvas } });
const onlySources = { nodes: sourceCards(small), edges: [], groups: [] };
/** 盘上那几份：存好了的；镜头卡那几笔没来得及存的；压小图换过地址的；只有分镜表、镜头还没落成卡的。 */
const ON_DISK = { reopened: saved(whole(small)), tail: saved(onlySources, { generationCanvasLastSeq: 1 }), moved: saved(whole(remade)), table: saved(onlySources, { storyboardDesignsByDocumentId: { doc: [table] } }) };
export type OldProject = keyof typeof ON_DISK;
/** 交给 `buildWorld({ projects })`：由主人写进盘。 */
export const oldProjects = (Object.keys(ON_DISK) as OldProject[]).map((name) => ({ name, payload: ON_DISK[name] }));

/** 像用户那样打开其中一份；返回收尾。 */
export async function openOldProject(name: OldProject, world: World): Promise<() => void> {
  const { id } = (world.projects as ReadonlyArray<{ id: string; name: string }>).find((project) => project.name === name)!;
  // 第一笔已经存进盘了（盘上记着接到第 1 笔），第二笔没来得及。
  if (name === "tail") appendEvents(id, [onlySources, whole(small)].map((snapshot, index) => ({ id: `canvas-${index + 1}`, source: "user", type: "canvas.snapshot.restored", payload: { snapshot } })));
  const storage = new Map<string, string>();
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    nomiDesktop: { projects: { readAsync: readProjectForOpening }, events: { recoveryTail: readRecoveryTail } }, setTimeout, clearTimeout,
  }));
  const service = createWorkbenchProjectPersistenceService({ setActiveProject: () => {}, isActiveProject: () => true });
  const opened = await service.hydrateProject(id, { signal: new AbortController().signal, assertCurrent: () => {}, readProject: async (wanted) => ({ record: await readProjectForOpening(wanted) as never }) });
  if (!opened) throw new Error("老项目没打开");
  return resetEventLogStateForTests;
}
