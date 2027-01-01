import { isDeepStrictEqual } from "node:util";
import { z, ZodError } from "zod";

import { contentTypeFromPath, localAssetUrl, readLocalAssetAddress, stableAssetId } from "../assets/assetPaths";
import { readCaseShotTable } from "../shared/canvas/shotTableCase";
import { storedDocuments, unreadDocumentContent } from "../shared/document/documentContent";
import { planShotSchema, storyboardDraftPlanSchema } from "../shared/storyboard/storyboardPlanSchema";
import type { InitializeWorkspaceInput } from "../workspace/workspaceManifestInit";
import { workspaceProjectRecordSchema } from "../workspace/workspaceTypes";

export type VerifiedAsset = Readonly<{ relativePath: string; size: number; sha256: string; contentType: string }>;
type Kind = "node" | "edge" | "group" | "result";
type Destination = Readonly<{ id: string; name: string; newId: (kind: Kind) => string }>;
type Failure = "shape" | "identity" | "ownership" | "media" | "unsupported";
type Conversion =
  | { ok: true; input: Required<Pick<InitializeWorkspaceInput, "id" | "name" | "payload">>; assets: string[] }
  | { ok: false; reason: Failure; location: string };
type Row = Record<string, unknown>;

class Rejected extends Error {
  constructor(readonly reason: Failure, readonly location: string) { super(reason); }
}

function check(value: unknown, at: string, reason: Failure = "shape"): asserts value {
  if (!value) throw new Rejected(reason, at);
}

function id(value: unknown, at: string): string {
  check(typeof value === "string" && value.length && value.trim() === value &&
    !["__proto__", "prototype", "constructor"].includes(value), at, "identity");
  return value;
}

function list(value: unknown, at: string, required = false): unknown[] {
  check(Array.isArray(value) && (!required || value.length), at);
  return value;
}

function row(value: unknown, at: string): Row {
  check(value && typeof value === "object" && !Array.isArray(value), at);
  return value as Row;
}

// 只接受已核案例涉及的创作槽。新增嵌套关系先拒绝，不能把未知引用当成无关文本带过。
function fields(value: unknown, at: string, scalars: string, nested = "", discard = ""): Row {
  const input = row(value, at);
  const keep = new Set(scalars.split(" "));
  const children = new Set(nested.split(" ").filter(Boolean));
  const drop = new Set(discard.split(" ").filter(Boolean));
  const result: Row = {};
  for (const [key, item] of Object.entries(input)) {
    if (drop.has(key)) continue;
    check(children.has(key) || (keep.has(key) &&
      (typeof item === "string" || typeof item === "boolean" || Number.isFinite(item))), at, "unsupported");
    result[key] = item;
  }
  return result;
}

function lookup<T>(index: ReadonlyMap<string, T>, key: unknown, at: string): T {
  const value = index.get(id(key, at));
  check(value !== undefined, at, "ownership");
  return value;
}

function unique(values: unknown[], at: string) {
  const ids = values.map(value => id(value, at));
  check(new Set(ids).size === ids.length, at, "identity");
  return ids;
}

function mediaIndex(source: string, target: string, assets: readonly VerifiedAsset[]) {
  const files = new Map<string, VerifiedAsset>();
  const collisions = new Set<string>();
  const used = new Set<string>();
  for (const [i, file] of assets.entries()) {
    const at = "assets[" + i + "]";
    check(file && typeof file === "object", at, "media");
    const path = file.relativePath;
    check(typeof path === "string" && path.startsWith("assets/") &&
      path.split("/").every(part => part && !/[. ]$/.test(part) && !/[%\\?#:*"<>|]/.test(part) &&
        !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) && [...part].every(ch => ch.charCodeAt(0) >= 32)),
      at, "media");
    const folded = path.normalize("NFC").toLowerCase();
    check(!collisions.has(folded) && Number.isSafeInteger(file.size) && file.size > 0 &&
      /^[0-9a-f]{64}$/i.test(file.sha256) && contentTypeFromPath(path) === file.contentType, at, "media");
    collisions.add(folded);
    files.set(path, file);
  }
  function convert(raw: unknown, kind: string, at: string) {
    const address = readLocalAssetAddress(raw);
    check(address?.projectId === source, at, "media");
    const path = address.relativePath;
    // 仍按存储方编码回验原串，拒绝编码分隔符、查询参数和别名。
    const file = files.get(path);
    check(file && file.contentType.startsWith(kind + "/") && raw === localAssetUrl(source, path), at, "media");
    used.add(path);
    return { path, url: localAssetUrl(target, path) };
  }
  return { used, convert };
}

const controls = "modelKey modelLabel modelVendor modelAlias vendor output_format output_compression enhance_prompt " +
  "aspect_ratio resolution aspect_ratio_user_set referenceSheet staticFeatures dynamicFeatures previewHeight " +
  "imageWidth imageHeight imageAspectRatio cardInfoHeight duration fast_mode context_ir_enabled generate_audio " +
  "return_last_frame watermark videoWidth videoHeight videoAspectRatio videoDuration";

function checkDocumentTree(value: unknown, at: string) {
  const item = fields(value, at, "type text", "attrs marks content");
  if (item.attrs !== undefined) fields(item.attrs, at, "level");
  for (const key of ["marks", "content"]) {
    if (item[key] !== undefined) for (const child of list(item[key], at)) checkDocumentTree(child, at);
  }
}

// 只约束新建的发行案例。普通项目的扩展字段、旧首帧和多画面仍走原存盘读口。
// 暂不能重映射的图、参考表和未启用草稿不得沿用原项目地址，也不能静默删去。
const casePlanSchema = storyboardDraftPlanSchema.extend({
  shots: z.array(planShotSchema.omit({
    learnedFrom: true, referenceBindings: true, frames: true, frameTransitions: true,
    endpointChoice: true, inactiveFirstFrameDraft: true,
  }).strict()),
});
const caseRecordSchema = workspaceProjectRecordSchema.strict();

function documentIndex(p: Row) {
  const docs = storedDocuments({ workbenchDocuments: p.workbenchDocuments });
  check(docs.length, "workbenchDocuments");
  const documents = docs.map((value, i) => {
    const at = "workbenchDocuments[" + i + "]";
    const doc = fields(value, at, "id version title updatedAt", "contentJson");
    check(doc.version === 1 && typeof doc.title === "string" && Number.isFinite(doc.updatedAt) &&
      !unreadDocumentContent(doc.contentJson), at);
    checkDocumentTree(doc.contentJson, at + ".contentJson");
    return doc;
  });
  const docIds = unique(documents.map(doc => doc.id), "workbenchDocuments.id");
  check(docIds.includes(id(p.activeDocumentId, "activeDocumentId")), "activeDocumentId", "ownership");
  const plans = new Map<string, Map<string, Set<string>>>();
  for (const [index, [docId, raw]] of Object.entries(row(p.storyboardDesignsByDocumentId, "designs")).entries()) {
    const at = "designs[" + index + "]";
    check(docIds.includes(docId), at, "ownership");
    const designs = new Map<string, Set<string>>();
    plans.set(docId, designs);
    for (const [j, value] of list(raw, at).entries()) {
      const where = at + "[" + j + "]";
      const design = fields(value, where, "id documentId title committed status sourceDocumentUpdatedAt createdAt updatedAt", "plan");
      const key = id(design.id, where);
      check(design.documentId === docId && !designs.has(key), where, "ownership");
      check(typeof design.title === "string" && typeof design.committed === "boolean" &&
        ["draft", "committed"].includes(String(design.status)) &&
        [design.sourceDocumentUpdatedAt, design.createdAt, design.updatedAt].every(Number.isFinite), where);
      const parsed = casePlanSchema.safeParse(design.plan);
      check(parsed.success && isDeepStrictEqual(parsed.data, design.plan), where + ".plan");
      const plan = parsed.data;
      const anchors = new Set(unique(plan.anchors.map(a => a.id), where + ".anchors"));
      designs.set(key, anchors);
      check(!plan.sourceScriptArtifactId && plan.shots.length, where + ".plan", "unsupported");
      unique(plan.shots.map(shot => shot.shotId), where + ".shots");
      for (const [k, shot] of plan.shots.entries()) {
        check(shot.index === k + 1 && shot.anchorIds.every(ref => anchors.has(ref)) &&
          (shot.autoReferenced ?? []).every(ref => anchors.has(ref)), where + ".shots[" + k + "]", "ownership");
        check(typeof shot.continuity !== "object", where, "unsupported");
        if (shot.params) fields(shot.params, where, controls);
      }
      for (const anchor of plan.anchors) {
        check(!anchor.referenceUrl && !anchor.referenceSourceNodeId && !anchor.referenceBindings, where, "unsupported");
        if (anchor.params) fields(anchor.params, where, controls);
      }
    }
  }
  check(plans.get(String(p.activeDocumentId))?.size, "designs", "ownership");
  return plans;
}

type NodeEntry = {
  original: Row; key: string; at: string;
  versions: Map<string, { original: Row; next: string }>;
  incoming: Array<{ order: number; source: NodeEntry; character: boolean }>;
  next: string;
};

function graphIndex(canvas: Row, categories: Set<string>, source: string, target: Destination, filmId?: string) {
  const nodes = new Map<string, NodeEntry>();
  const groups = new Map<string, string>();
  const originals = new Set([source, target.id]);
  if (filmId !== undefined) originals.add(filmId);
  const assigned = new Set<string>();
  function fresh(kind: Kind, at: string) {
    const key = id(target.newId(kind), at);
    check(!originals.has(key) && !assigned.has(key), at, "identity");
    assigned.add(key);
    return key;
  }
  const rawEdges = list(canvas.edges, "edges").map((value, i) =>
    fields(value, "edges[" + i + "]", "id mode source target order"));
  const rawGroups = list(canvas.groups, "groups").map((value, i) =>
    fields(value, "groups[" + i + "]", "id name categoryId createdAt updatedAt", "nodeIds frameBounds"));
  for (const key of unique(rawEdges.map(edge => edge.id), "edges.id")) originals.add(key);
  for (const key of unique(rawGroups.map(group => group.id), "groups.id")) originals.add(key);
  for (const [i, raw] of list(canvas.nodes, "nodes", true).entries()) {
    const at = "nodes[" + i + "]";
    const node = fields(raw, at, "id kind title prompt status shotIndex groupId renderKind resultVersionMax categoryId",
      "position size references history meta result", "runs progress taskId retry error");
    const key = id(node.id, at + ".id");
    check(!nodes.has(key), at, "identity");
    originals.add(key);
    check(["character", "scene", "video"].includes(String(node.kind)) && node.status === "success" &&
      categories.has(String(node.categoryId)) && typeof node.title === "string" && typeof node.prompt === "string", at);
    check(!list(node.references, at).length, at + ".references", "unsupported");
    const pos = fields(node.position, at, "x y");
    const size = fields(node.size, at, "width height");
    check([pos.x, pos.y, size.width, size.height].every(Number.isFinite), at);
    const versions: NodeEntry["versions"] = new Map();
    const sequence = new Set<number>();
    for (const [j, rawVersion] of list(node.history, at + ".history", true).entries()) {
      const where = at + ".history[" + j + "]";
      const original = row(rawVersion, where);
      const resultId = id(original.id, where + ".id");
      const number = original.versionNo;
      check(typeof number === "number" && Number.isSafeInteger(number) && number > 0 &&
        typeof node.resultVersionMax === "number" && number <= node.resultVersionMax &&
        !versions.has(resultId) && !sequence.has(number), where, "identity");
      originals.add(resultId);
      sequence.add(number);
      versions.set(resultId, { original, next: "" });
    }
    const active = row(node.result, at + ".result");
    check(isDeepStrictEqual(lookup(versions, active.id, at + ".result").original, active), at + ".result", "ownership");
    nodes.set(key, { key, original: node, versions, at, next: "", incoming: [] });
  }
  check(!nodes.has(target.id), "target.id", "identity");
  for (const node of nodes.values()) {
    node.next = fresh("node", node.at);
    for (const version of node.versions.values()) version.next = fresh("result", node.at + ".history");
  }
  const mappedEdges = rawEdges.map((edge, i) => {
    const at = "edges[" + i + "]";
    const from = lookup(nodes, edge.source, at + ".source");
    const to = lookup(nodes, edge.target, at + ".target");
    const order = edge.order;
    check(from !== to && typeof order === "number" && Number.isSafeInteger(order) && order >= 0 &&
      (edge.mode === "character_ref" || edge.mode === "reference") &&
      !to.incoming.some(link => link.source === from || link.order === order), at, "ownership");
    to.incoming.push({ source: from, order, character: edge.mode === "character_ref" });
    const next = fresh("edge", at);
    return { ...edge, id: next, source: from.next, target: to.next };
  });
  for (const node of nodes.values()) node.incoming.sort((a, b) => a.order - b.order);
  const membership = new Map<string, string>();
  const mappedGroups = rawGroups.map((group, i) => {
    const at = "groups[" + i + "]";
    const key = id(group.id, at);
    const next = fresh("group", at);
    groups.set(key, next);
    if (group.frameBounds) fields(group.frameBounds, at, "x y w h");
    const nodeIds = list(group.nodeIds, at, true).map(value => {
      const node = lookup(nodes, value, at + ".nodeIds");
      check(!membership.has(node.key) && node.original.groupId === key && node.original.categoryId === group.categoryId,
        at + ".nodeIds", "ownership");
      membership.set(node.key, key);
      return node.next;
    });
    return { ...group, id: next, nodeIds };
  });
  for (const node of nodes.values()) {
    check(node.original.groupId === membership.get(node.key), node.at + ".groupId", "ownership");
  }
  const selectedNodeIds = unique(list(canvas.selectedNodeIds, "selectedNodeIds"), "selectedNodeIds")
    .map(value => lookup(nodes, value, "selectedNodeIds").next);
  return { nodes, groups, mappedEdges, mappedGroups, selectedNodeIds, fresh };
}

// 成片与单镜分开。沿用删除源片后仍可编辑的原生拆解表，不造视频卡或来源边。
function filmTableNode({ shotTable: table, ...notes }: NonNullable<ReturnType<typeof readCaseShotTable>>, index: ReturnType<typeof graphIndex>) {
  const entries = [...index.nodes.values()];
  const lead = entries.find(entry => entry.original.kind === "video") ?? entries[0];
  const categoryId = lead.original.categoryId;
  let right = -Infinity;
  for (const { original, at } of entries) {
    if (original.categoryId !== categoryId) continue;
    const x = Number(row(original.position, at).x);
    right = Math.max(right, x + Number(row(original.size, at).width));
  }
  for (const mapped of index.mappedGroups) {
    const group: Row = mapped;
    if (group.categoryId !== categoryId || !group.frameBounds) continue;
    const bounds = row(group.frameBounds, "groups.frameBounds");
    right = Math.max(right, Number(bounds.x) + Number(bounds.w));
  }
  check(Number.isFinite(right), "shotTable.position");
  const source = { ...table.source, sourceNodeId: index.fresh("node", "shotTable.source.sourceNodeId") };
  return {
    id: index.fresh("node", "shotTable.id"), kind: "shot_table", title: source.title, categoryId,
    position: { x: right + 80, y: row(lead.original.position, lead.at).y },
    meta: { shotTable: { ...table, source }, ...notes },
  };
}

const runtimeFields = "materializationClientId productionShotId productionCandidateId productionCandidateRevision " +
  "productionCandidateModelKey productionCandidateModelVendor productionCandidateIntent forceRerun technicalReview " +
  "taskId retryCommand paidApproval auth session logs runId";

function metadata(raw: unknown, owner: NodeEntry, at: string, source: string, target: string,
  plans: ReturnType<typeof documentIndex>, media: ReturnType<typeof mediaIndex>, provenance: boolean) {
  const extras = fields(raw, at, controls + " anchorId creationDocumentId storyboardDesignId" +
    (provenance ? " nodeId nodeKind projectId" : ""), "archetype frozen overriddenFields refSnapshot" +
    (provenance ? " referenceImages characterReferenceImages activeAssetUrls archetypeInput" : ""), runtimeFields);
  if (extras.archetype !== undefined) fields(extras.archetype, at + ".archetype", "id modeId");
  if (extras.frozen !== undefined) {
    const lock = fields(extras.frozen, at + ".frozen", "at by");
    check(lock.by === "user" && Number.isFinite(lock.at), at + ".frozen", "unsupported");
  }
  if (extras.overriddenFields !== undefined) {
    check(list(extras.overriddenFields, at).every(item => typeof item === "string" && /^[a-zA-Z_]+$/.test(item)), at);
  }
  if (extras.anchorId !== undefined || extras.creationDocumentId !== undefined || extras.storyboardDesignId !== undefined) {
    const designs = lookup(plans, extras.creationDocumentId, at + ".creationDocumentId");
    const anchors = lookup(designs, extras.storyboardDesignId, at + ".storyboardDesignId");
    check(anchors.has(id(extras.anchorId, at + ".anchorId")), at + ".anchorId", "ownership");
  }
  const snapshot = row(extras.refSnapshot ?? {}, at + ".refSnapshot");
  check(Object.keys(snapshot).length === owner.incoming.length, at + ".refSnapshot", "ownership");
  const mapped: Record<string, string> = {};
  const all: string[] = [];
  const characters: string[] = [];
  for (const [i, link] of owner.incoming.entries()) {
    const upstream = link.source;
    const version = lookup(upstream.versions, snapshot[upstream.key], at + ".refSnapshot[" + i + "]");
    mapped[upstream.next] = version.next;
    const url = id(version.original.url, at + ".refSnapshot");
    all.push(url);
    if (link.character) characters.push(url);
  }
  if (extras.refSnapshot !== undefined) extras.refSnapshot = mapped;
  if (!provenance) return extras;
  check(extras.projectId === source && extras.nodeId === owner.key && extras.nodeKind === owner.original.kind, at, "ownership");
  extras.projectId = target;
  extras.nodeId = owner.next;
  const archetype = fields(extras.archetypeInput, at + ".archetypeInput", "", "reference_image_urls");
  extras.archetypeInput = archetype;
  function references(container: Row, key: string, expected: string[]) {
    if (container[key] === undefined && !expected.length) return;
    check(isDeepStrictEqual(container[key], expected), at + "." + key, "ownership");
    container[key] = expected.map((url, i) => media.convert(url, "image", at + "." + key + "[" + i + "]").url);
  }
  references(extras, "referenceImages", all);
  references(extras, "characterReferenceImages", characters);
  references(extras, "activeAssetUrls", all);
  references(archetype, "reference_image_urls", all);
  return extras;
}

function timeline(value: unknown, nodes: Map<string, NodeEntry>, media: ReturnType<typeof mediaIndex>) {
  const axis = fields(value, "timeline", "version fps aspect aspectAuthority resolution quality scale playheadFrame",
    "tracks textClips");
  check(axis.version === 1 && typeof axis.fps === "number" && axis.fps > 0, "timeline");
  const tracks = list(axis.tracks, "timeline.tracks", true).map((item, i) => {
    const at = "timeline.tracks[" + i + "]";
    const track = fields(item, at, "id type label", "clips");
    const clips = list(track.clips, at + ".clips").map((value, j) => {
      const where = at + ".clips[" + j + "]";
      const clip = fields(value, where, "id type sourceNodeId label startFrame endFrame frameCount offsetStartFrame " +
        "offsetEndFrame url thumbnailUrl sourceAspectRatio", "audio");
      const node = lookup(nodes, clip.sourceNodeId, where + ".sourceNodeId");
      check(clip.type === track.type && [...node.versions.values()].some(({ original }) =>
        original.type === clip.type && original.url === clip.url && original.thumbnailUrl === clip.thumbnailUrl),
      where + ".sourceNodeId", "ownership");
      const { startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame } = clip;
      check([startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame].every(v =>
        typeof v === "number" && Number.isSafeInteger(v) && v >= 0) && Number(endFrame) > Number(startFrame) &&
        Number(endFrame) - Number(startFrame) === Number(frameCount) - Number(offsetStartFrame) - Number(offsetEndFrame),
      where + ".frames");
      if (clip.audio !== undefined) fields(clip.audio, where + ".audio", "muted");
      return { ...clip, sourceNodeId: node.next,
        url: media.convert(clip.url, String(clip.type), where + ".url").url,
        thumbnailUrl: media.convert(clip.thumbnailUrl, "image", where + ".thumbnailUrl").url };
    });
    return { ...track, clips };
  });
  check(tracks.some(track => track.clips.length), "timeline.clips");
  for (const [i, item] of list(axis.textClips, "timeline.textClips").entries()) {
    const at = "timeline.textClips[" + i + "]";
    const text = fields(item, at, "id text style startFrame endFrame");
    check(typeof text.text === "string" && Number.isSafeInteger(text.startFrame) &&
      Number.isSafeInteger(text.endFrame) && Number(text.endFrame) > Number(text.startFrame), at);
  }
  return { ...axis, tracks };
}

// 只接收加载方已验真的内存记录与相对清单。主进程负责分配跨项目唯一编号和落盘前后的文件核对。
export function caseProjectContent(record: unknown, assets: readonly VerifiedAsset[], target: Destination,
  shotTable?: unknown): Conversion {
  let table: ReturnType<typeof readCaseShotTable>;
  try { table = readCaseShotTable(shotTable); }
  catch (error) {
    if (!(error instanceof ZodError)) throw error;
    return { ok: false, reason: "shape", location: "shotTable" };
  }
  try {
    const outer = caseRecordSchema.safeParse(record);
    check(outer.success, "record");
    const source = id(outer.data.id, "record.id");
    check(id(target.id, "target.id") !== source && /^[a-zA-Z0-9_-]+$/.test(target.id), "target.id", "identity");
    check(typeof target.name === "string" && target.name.trim(), "target.name");
    const p = fields(outer.data.payload, "payload", "activeDocumentId",
      "workbenchDocuments storyboardDesignsByDocumentId generationCanvas timeline categories editingPanelLayout",
      "generationCanvasScopeStamp generationCanvasLastSeq categoryViewports pendingAssetDeletions session logs");
    const plans = documentIndex(p);
    const categories = new Set(unique(list(p.categories, "categories", true).map((value, i) =>
      fields(value, "categories[" + i + "]", "id name icon iconName defaultNodeRenderKind order isBuiltin isHidden").id),
    "categories.id"));
    if (p.editingPanelLayout !== undefined) {
      const layout = fields(p.editingPanelLayout, "editingPanelLayout",
        "sourceWidth inspectorWidth assistantWidth timelineHeight preset", "visibility");
      fields(layout.visibility, "editingPanelLayout.visibility", "source inspector assistant");
    }
    check(Array.isArray(assets), "assets", "media");
    const media = mediaIndex(source, target.id, assets);
    const canvas = fields(p.generationCanvas, "generationCanvas", "", "nodes groups edges selectedNodeIds workflowTemplates");
    check(!list(canvas.workflowTemplates, "workflowTemplates").length, "workflowTemplates", "unsupported");
    const index = graphIndex(canvas, categories, source, target, table?.shotTable.source.sourceNodeId);
    const nodes = [...index.nodes.values()].map(owner => {
      const { original, at } = owner;
      const meta = metadata(original.meta, owner, at + ".meta", source, target.id, plans, media, false);
      const history = [...owner.versions.values()].map(({ original: raw, next }, j) => {
        const where = at + ".history[" + j + "]";
        const item = fields(raw, where, "id type url thumbnailUrl previewState durationSeconds model taskKind assetId createdAt versionNo",
          "provenance", "raw taskId");
        const mediaKind = original.kind === "video" ? "video" : "image";
        check(item.type === mediaKind && Number.isFinite(item.createdAt), where);
        const main = media.convert(item.url, mediaKind, where + ".url");
        check(item.assetId === stableAssetId(source, main.path), where + ".assetId", "ownership");
        const provenance = fields(item.provenance, where + ".provenance", "timestamp provider modelKey prompt", "params");
        check(typeof provenance.prompt === "string", where + ".provenance.prompt");
        const params = fields(provenance.params, where + ".params", "", "extras");
        const extras = metadata(params.extras, owner, where + ".extras", source, target.id, plans, media, true);
        return { ...item, id: next, url: main.url,
          thumbnailUrl: media.convert(item.thumbnailUrl, "image", where + ".thumbnailUrl").url,
          assetId: stableAssetId(target.id, main.path), provenance: { ...provenance, params: { extras } } };
      });
      const active = lookup(owner.versions, row(original.result, at).id, at + ".result");
      const result = history.find(item => item.id === active.next);
      check(result && isDeepStrictEqual(meta.refSnapshot, result.provenance.params.extras.refSnapshot),
        at + ".meta.refSnapshot", "ownership");
      const group = original.groupId === undefined ? {} : { groupId: lookup(index.groups, original.groupId, at) };
      return { ...original, id: owner.next, ...group, meta, history, result: structuredClone(result) };
    });
    const generationCanvas = { nodes: table ? [...nodes, filmTableNode(table, index)] : nodes,
      edges: index.mappedEdges, groups: index.mappedGroups,
      selectedNodeIds: index.selectedNodeIds, workflowTemplates: [] };
    const payload = structuredClone({ ...p, generationCanvas, timeline: timeline(p.timeline, index.nodes, media) });
    check(media.used.size === assets.length, "assets", "media");
    return { ok: true, input: { id: target.id, name: target.name, payload }, assets: [...media.used] };
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.reason, location: error.location };
    throw error;
  }
}
