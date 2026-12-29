// per-project append-only 事件日志 —— 全仓唯一写者(harness 总方案 §1)。
// 布局:<projectDir>/.nomi/events/log-<seg>.jsonl(+ sidecar/ 大 payload 全文)。
// 语义:
//  - seq 由本仓库统一编号(全局顺序唯一权威);重启后从最新段的最后完整行恢复;
//  - 撕裂尾行容忍:最后一行 parse 失败即视为不存在(JSONL 标配);
//  - 单事件 ≤4KB:超限的 payload 字段截断为 {truncated, head, sha256, sidecarRef};
//  - 分段:每段 5000 事件或 5MB rotation。
// 日志里有两种东西,写法和读法都分开:
//  - 恢复事件(`canvas.*`,v2):项目数据。原样写,一个字不改;重开项目时由 readRecoveryTail 接回画布;
//  - 记录(其余,v1):给人看的。落盘前去掉上游原话(diskSafePayload,只留结构事实)再 redactDeep(评测安全铁律)。
// 失败策略:事件落盘是旁路观察,任何 IO 失败只记一条日志(logging/logger),绝不打断产品主流程。
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { legacyUploadAsset, type LegacyUploadReceipt } from "../shared/canvas/canvasLegacyUpload";
import { isDamaged } from "../shared/canvas/canvasLogDamage";
import { createInterface } from "node:readline";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sameFileIdentity } from "../fileIdentity";
import { getSettingsRoot, getWorkspaceRepositoryDeps } from "../runtimePaths";
import { readWorkspaceManifestSnapshotAsync } from "../workspace/workspaceManifest";
import { workspaceFileStamp, workspaceNomiDirAsync } from "../workspace/workspacePaths";
import { findRegisteredWorkspaceRootAsync } from "../workspace/workspaceRegistry";
import { resolveWorkspaceProjectDir } from "../workspace/workspaceRepository";
import { redactDeep } from "../shared/redaction/redactKernel";
import { diskSafePayload } from "../logging/diskSafeFailure";
import { logError, logInfo, logWarn, type LogFields } from "../logging/logger";
import type { CanvasRecoveryEvent } from "../shared/canvas/canvasRecoveryEvent";
import type { NewNomiEvent, NomiEvent, TruncatedPayloadField } from "./types";

const MAX_EVENT_BYTES = 4096;
const SEGMENT_MAX_EVENTS = 5000;
const SEGMENT_MAX_BYTES = 5 * 1024 * 1024;
const HEAD_CHARS = 256;
/**
 * 记录的单字段硬上限：超过它的字符串**当场丢内容**，只留体积——不脱敏扫、不算 sha256、不落 sidecar。
 * 恢复事件没有这条上限：丢了内容就接不回去；画布上也不再放整段图片（先存文件，再写地址）。
 *
 * 为什么必须有（2026-08-20 用户报「九宫格切图卡了半个小时」的主项）：本模块整条写路径是
 * **同步**跑在主进程里的。当年切图把 9 段 PNG base64 塞进 store，每次 updateNode 的 patch
 * 就带着十几 MB 字符串进来，于是每条事件都要：redactDeep 对着 11MB base64 逐个已知密钥
 * split/join + 两遍全局正则、sha256 整串、再 writeFileSync 一份 11MB sidecar。十条事件 =
 * 上百 MB 同步 IO + 正则——主进程被占死，整个 app（窗口、IPC、菜单）全冻。Windows 上再叠一层
 * 杀软扫新文件，就是用户体感的「半小时」。
 *
 * 本文件头注释写着「事件落盘是旁路观察，绝不打断产品主流程」——没有这条上限，那句话不成立：
 * 旁路观察能把主进程拖死。产品侧已经改成不再往 store 塞 base64（见 persistNodeImageBlob），
 * 这里是结构保证：以后**任何**路径再塞大字段进来，日志层也只是少记一点，绝不拖垮 app。
 */
const MAX_FIELD_BYTES = 256 * 1024;
/** 和 project.json 一样只给本人读写：恢复事件是没遮过的原文。只管新建，已有的文件不动。 */
const OWNER_ONLY = { encoding: "utf8", mode: 0o600 } as const;

type LogState = {
  dir: string;
  seq: number;
  segIndex: number;
  segEvents: number;
  segBytes: number;
};

const states = new Map<string, LogState>();
let secretsProvider: () => readonly string[] = () => [];
let testProjectDir: ((projectId: string) => string | null) | undefined;
function projectDirResolver(projectId: string) {
  return testProjectDir ? testProjectDir(projectId) : resolveWorkspaceProjectDir(projectId, getWorkspaceRepositoryDeps());
}

/** 测试用:覆盖 projectId→目录 解析(指向临时目录),并清内存态。 @internal 只给测试用 */
export function setEventLogProjectDirResolverForTests(resolver: (projectId: string) => string | null): void {
  testProjectDir = resolver;
  states.clear();
}

/** 注入"已知密钥清单"提供者(catalog secrets);测试与启动时配置。 */
export function setEventLogSecretsProvider(provider: () => readonly string[]): void {
  secretsProvider = provider;
}

/**
 * 从 sessionKey 解析 projectId;local/空 → null(不落盘)。
 * sessionKey 形如 `nomi:workbench:<projectId>[:<area>]`,area ∈ {creation, generation}(cdc433c 起按 area 隔离)。
 * 必须先剥 area 后缀再取 projectId——否则贪婪匹配会把 `proj:creation` 整体当 id,致 trace 全线丢盘(I1/I2)。
 * 全仓唯一的 sessionKey→projectId 解析点（Agent context 等消费者 import 此函数，不另写正则）。
 */
function segmentPath(dir: string, segIndex: number): string {
  return path.join(dir, `log-${segIndex}.jsonl`);
}

const segmentNumber = (name: string) => /^log-(\d+)\.jsonl$/.exec(name)?.[1];

function listSegments(dir: string): number[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .map(segmentNumber)
    .filter((seg): seg is string => seg !== undefined)
    .map((seg) => Number(seg))
    .sort((a, b) => a - b);
}

/** 一行一条,按原顺序;读不懂的行(写到一半被杀、坏盘)是 null。 */
function parseEntries(filePath: string): (NomiEvent | null)[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, "utf8").split("\n");
  const entries: (NomiEvent | null)[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      entries.push(JSON.parse(line) as NomiEvent);
    } catch {
      entries.push(null);
      // 撕裂尾行容忍:只允许最后一个非空行损坏;中间行损坏也跳过但记录告警。
      if (i < lines.length - 2) logError("events", "corrupt-line-skipped", undefined, { line: i + 1 });
    }
  }
  return entries;
}

const parseLines = (filePath: string): NomiEvent[] =>
  parseEntries(filePath).filter((entry): entry is NomiEvent => entry !== null);

function eventLogDir(projectId: string): string | null {
  const root = projectDirResolver(projectId);
  return root ? path.join(root, ".nomi", "events") : null;
}

function openProjectEventLogWriter(projectId: string): LogState | null {
  const cached = states.get(projectId);
  // A torn append can leave bytes beyond the last acknowledged batch while the writer is cached.
  if (cached && (fs.statSync(segmentPath(cached.dir, cached.segIndex), { throwIfNoEntry: false })?.size ?? 0) === cached.segBytes) {
    return cached;
  }
  const dir = eventLogDir(projectId);
  if (!dir) return null;
  fs.mkdirSync(dir, { recursive: true });
  const segments = listSegments(dir);
  const segIndex = segments.length > 0 ? segments[segments.length - 1] : 0;
  sealTornTail(segmentPath(dir, segIndex));
  const existing = parseLines(segmentPath(dir, segIndex));
  const state: LogState = {
    dir,
    // 上一批写失败时盘上比内存少几条:接着内存里的号往后排,缺口留在那里,读回来的一方才看得出丢过东西。
    seq: Math.max(cached?.seq ?? 0, existing.length > 0 ? existing[existing.length - 1].seq : recoverSeqHighWater(dir, segments)),
    segIndex,
    segEvents: existing.length,
    segBytes: fs.statSync(segmentPath(dir, segIndex), { throwIfNoEntry: false })?.size ?? 0,
  };
  states.set(projectId, state);
  return state;
}

/** 崩溃撕裂的尾行没有换行符——补一个 \n 让残行自成一行(读取时被跳过),防止下次 append 粘连报废。 */
function sealTornTail(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const stat = fs.statSync(filePath);
  if (stat.size === 0) return;
  const fd = fs.openSync(filePath, "r");
  try {
    const tail = Buffer.alloc(1);
    fs.readSync(fd, tail, 0, 1, stat.size - 1);
    if (tail.toString("utf8") !== "\n") fs.appendFileSync(filePath, "\n");
  } finally {
    fs.closeSync(fd);
  }
}

// seq 高水位恢复:最新段没有一条完整事件时(刚换段,或整段都坏了)往前面的段里找,防「seq 回退 0 → 与历史重号」。
// 完整的行认解析出来的 seq;坏行只认行尾那一个(我们自己写的一行永远以 "seq":N,"ts":"…"} 收尾)。
// 不在全文里搜 "seq":N —— 恢复事件是原文,创作者的内容里就可能有这几个字,认错了会造出一个假缺口。
function recoverSeqHighWater(dir: string, segments: number[]): number {
  let maxSeq = 0;
  for (const seg of segments) {
    const filePath = segmentPath(dir, seg);
    if (!fs.existsSync(filePath)) continue;
    for (const line of fs.readFileSync(filePath, "utf8").split("\n")) {
      let seq: number;
      try {
        seq = Number((JSON.parse(line) as NomiEvent).seq);
      } catch {
        seq = Number(/"seq":(\d+),"ts":"[^"]*"\}?\s*$/.exec(line)?.[1] ?? 0);
      }
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  return maxSeq;
}

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

/**
 * 递归把「大到不该进日志」的字符串换成体积标记。**必须跑在 redactDeep / sha256 / sidecar 之前**：
 * 那三步的成本都随字符串长度线性涨，而这一步只看 length，不复制内容。
 * 数组/对象照常递归（大字符串通常藏在 patch.result.url 这种深处，不是顶层字段）。
 */
export function stripOversizeStrings<T>(value: T, limit: number = MAX_FIELD_BYTES): T {
  if (typeof value === "string") {
    if (value.length <= limit) return value;
    const field: TruncatedPayloadField = {
      truncated: true,
      head: value.slice(0, HEAD_CHARS),
      byteSize: Buffer.byteLength(value),
      sha256: "",
      valueKind: "string",
      oversize: true,
    };
    return field as unknown as T;
  }
  if (Array.isArray(value)) return value.map((item) => stripOversizeStrings(item, limit)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = stripOversizeStrings(item, limit);
    }
    return out as unknown as T;
  }
  return value;
}

/** 超限 payload 逐字段截断;全文落 sidecar(失败则只截断不留引用)。 */
function capPayload(dir: string, seq: number, payload: Record<string, unknown>): Record<string, unknown> {
  if (JSON.stringify(payload).length <= MAX_EVENT_BYTES) return payload;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
    if (text.length <= 512) {
      out[key] = value;
      continue;
    }
    const field: TruncatedPayloadField = { truncated: true, head: text.slice(0, HEAD_CHARS), byteSize: Buffer.byteLength(text), sha256: sha256(text), valueKind: typeof value === "string" ? "string" : "json" };
    try {
      const sidecarDir = path.join(dir, "sidecar");
      fs.mkdirSync(sidecarDir, { recursive: true });
      const ref = `sidecar/${seq}-${key}.json`;
      fs.writeFileSync(path.join(dir, ref), text, OWNER_ONLY);
      field.sidecarRef = ref;
    } catch (error) {
      logError("events", "sidecar-write-failed", error);
    }
    out[key] = field;
  }
  return out;
}

const isRecoveryType = (type: string): type is CanvasRecoveryEvent["type"] => type.startsWith("canvas.");

/** 追加事件(批量)。返回写入的完整事件;项目不可解析或 IO 失败时返回 [](绝不 throw)。 */
export function appendEvents(projectId: string, newEvents: readonly NewNomiEvent[]): NomiEvent[] {
  try {
    const secrets = secretsProvider();
    const safePayload = (raw: NewNomiEvent) => redactDeep(diskSafePayload(stripOversizeStrings(raw.payload)), secrets);
    const projectEvents = newEvents.filter((raw) => {
      if (raw.type !== "preview.local.response" && raw.type !== "preview.video.state") return true;
      const fields: LogFields = {};
      for (const [key, value] of Object.entries(safePayload(raw))) {
        fields[key] = typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value == null
          ? value : JSON.stringify(value);
      }
      logInfo("events", raw.type, fields);
      return false;
    });
    if (!projectEvents.length) return [];
    const state = openProjectEventLogWriter(projectId);
    if (!state) return [];
    const written: NomiEvent[] = [];
    let buffer = "";
    for (const raw of projectEvents) {
      state.seq += 1;
      // 顺序有讲究:先砍超大字段(只看 length),再去掉上游原话、脱敏,最后才 sidecar —— 后几步的成本都随长度涨。
      // diskSafePayload:上游原话(upstreamMsg)不落项目目录,供应商失败只留结构事实(唯一写者兜住所有写入方)。
      const recovery = isRecoveryType(raw.type);
      const payload = capPayload(state.dir, state.seq, recovery ? raw.payload : safePayload(raw));
      const event: NomiEvent = { ...raw, v: recovery ? 2 : 1, payload, seq: state.seq, ts: new Date().toISOString() };
      const line = `${JSON.stringify(event)}\n`;
      buffer += line;
      state.segEvents += 1;
      state.segBytes += Buffer.byteLength(line);
      written.push(event);
      if (state.segEvents >= SEGMENT_MAX_EVENTS || state.segBytes >= SEGMENT_MAX_BYTES) {
        fs.appendFileSync(segmentPath(state.dir, state.segIndex), buffer, OWNER_ONLY);
        buffer = "";
        state.segIndex += 1;
        state.segEvents = 0;
        state.segBytes = 0;
      }
    }
    if (buffer) fs.appendFileSync(segmentPath(state.dir, state.segIndex), buffer, OWNER_ONLY);
    return written;
  } catch (error) {
    logError("events", "append-failed", error);
    return [];
  }
}

/**
 * sidecar 回读:被截断的字段还原全文(S5-a3——否则 >4KB 的事件读到的是残值)。
 * 小文件丢了、读不了、和记下的校验值对不上:保留截断形态(head/sha256 仍可审计),`complete` 为 false。
 */
function rehydratePayload(dir: string, payload: Record<string, unknown>): { payload: Record<string, unknown>; complete: boolean } {
  const out = { ...payload };
  let complete = true;
  for (const [key, value] of Object.entries(payload)) {
    const field = value as Partial<TruncatedPayloadField> | null;
    if (!field || typeof field !== "object" || field.truncated !== true) continue;
    try {
      const text = fs.readFileSync(path.join(dir, field.sidecarRef!), "utf8");
      if (sha256(text) !== field.sha256) throw new Error("sidecar changed");
      out[key] = field.valueKind === "json" ? (JSON.parse(text) as unknown) : text;
    } catch {
      complete = false;
    }
  }
  return { payload: out, complete };
}

/** 存盘位置之后的每一行(含读不懂的 null)。从最新的段往前读,够到存盘位置就停,不翻整部历史。 */
function entriesAfter(dir: string, afterSeq: number): (NomiEvent | null)[] {
  let entries: (NomiEvent | null)[] = [];
  for (const seg of listSegments(dir).reverse()) {
    entries = [...parseEntries(segmentPath(dir, seg)), ...entries];
    const saved = entries.map((entry) => entry !== null && entry.seq <= afterSeq).lastIndexOf(true);
    if (saved >= 0) return entries.slice(saved + 1);
  }
  return entries;
}

/**
 * 重开项目时接回画布的那几笔:从最后一份完整的整张画布往后接(没有就从存盘位置接),碰到第一条不完整的就停。
 * 不完整 = 0.25.1 及以前写的(可能遮过字)、小文件丢了或被改过、这一行读不懂、序号断了;停在半笔手势里,那一笔整个不用。
 *
 * 唯一造得出 CanvasRecoveryEvent 的地方:readEvents 读出来的是给人看的,拿去重放编译不过。
 */
export function readRecoveryTail(projectId: string, afterSeq: number): CanvasRecoveryEvent[] {
  try {
    const dir = eventLogDir(projectId);
    if (!dir) return [];
    const tail = entriesAfter(dir, afterSeq);
    const recover = (entry: NomiEvent | null | undefined): NomiEvent | null => {
      if (entry?.v !== 2 || !isRecoveryType(entry.type)) return null;
      const { payload, complete } = rehydratePayload(dir, entry.payload);
      return complete ? { ...entry, payload } : null;
    };
    const used: NomiEvent[] = [];
    let at = 0;
    for (let i = tail.length - 1; i >= 0 && !used.length; i -= 1) {
      const whole = tail[i]?.type === "canvas.snapshot.restored" ? recover(tail[i]) : null;
      if (whole) { used.push(whole); at = i + 1; }
    }
    const bases = used.length;
    let expected = (used[0]?.seq ?? afterSeq) + 1;
    for (; at < tail.length; at += 1, expected += 1) {
      const entry = tail[at];
      if (entry?.seq === expected && !isRecoveryType(entry.type)) continue;
      const event = entry?.seq === expected ? recover(entry) : null;
      if (event) { used.push(event); continue; }
      while (used.length > bases && entry?.txnId && used[used.length - 1].txnId === entry.txnId) used.pop();
      break;
    }
    const unused = tail.slice(at).filter((entry) => !entry || isRecoveryType(entry.type));
    // 主进程直接改盘的那几笔(付费结果落进关着的项目)已经在项目文件里,每笔自成一体:停下以后照样接上,不然会被前面那份整张画布盖回去。
    const onDisk = unused.flatMap((entry) => (entry?.source === "system" ? recover(entry) ?? [] : []));
    if (unused.length > onDisk.length) {
      logWarn("events", "recovery-tail-partial", { stoppedAt: expected, used: used.length + onDisk.length, unused: unused.length - onDisk.length });
    }
    return [...used, ...onDisk].map(({ seq, type, payload }) => ({ seq, type, payload }) as CanvasRecoveryEvent);
  } catch (error) {
    logError("events", "recovery-tail-unreadable", error);
    return [];
  }
}

const added = z.object({
  kind: z.literal("asset"), status: z.literal("idle"), title: z.string(),
  position: z.object({ x: z.number(), y: z.number() }),
  history: z.array(z.never()), result: z.undefined().optional(),
});
const started = z.object({
  status: z.literal("idle"), result: z.undefined().optional(), history: z.undefined().optional(),
  meta: z.object({
    source: z.literal("local-drop"), uploadStatus: z.literal("uploading"),
    fileName: z.string().min(1).regex(/^[^\\/:]+$/),
    importAttemptId: z.undefined().optional(), serverAssetId: z.undefined().optional(),
  }),
});
const completed = z.object({
  status: z.literal("success"),
  meta: z.object({
    source: z.literal("asset-upload"), uploadStatus: z.literal("uploaded"),
    fileName: z.string(), serverAssetId: z.string(), importAttemptId: z.undefined().optional(),
  }),
  result: z.object({
    type: z.enum(["image", "video"]), id: z.string(), assetId: z.string(), raw: legacyUploadAsset,
  }),
  history: z.tuple([z.unknown()]),
});

function matchLegacyDrop(projectId: string, nodeId: string, rows: NomiEvent[], cursor: number) {
  const [create, start, finish] = rows;
  if (rows.length !== 3 || !create || !start || !finish || start.seq > cursor ||
      create.type !== "canvas.node.added" || start.type !== "canvas.node.updated" || finish.type !== "canvas.node.updated" ||
      !create.txnId?.startsWith("asset-import-") || create.txnId !== start.txnId || create.txnId !== finish.txnId) return null;
  const node = added.safeParse(create.payload.node);
  const initial = started.safeParse(start.payload.patch);
  const patch = finish.payload.patch;
  if (!patch || typeof patch !== "object" || !("result" in patch) || !("history" in patch) ||
      !Array.isArray(patch.history) || !isDeepStrictEqual(patch.result, patch.history[0])) return null;
  const final = completed.safeParse(patch);
  if (!node.success || !initial.success || !final.success) return null;
  const fileName = initial.data.meta.fileName;
  const { result, meta } = final.data;
  const { asset } = result.raw;
  const { contentHash, size, contentType, contentHashSize } = asset.data;
  if (isDamaged(fileName) || node.data.title !== fileName || meta.fileName !== fileName ||
      asset.projectId !== projectId || asset.id !== result.assetId || asset.id !== meta.serverAssetId ||
      result.id !== `asset-${nodeId}-${asset.id}` || !contentType.startsWith(result.type + "/") ||
      (contentHashSize !== undefined && contentHashSize !== size)) return null;
  return { nodeId, fileName, position: node.data.position, kind: result.type, assetId: asset.id,
    contentHash, size, txn: create.txnId, seq: finish.seq };
}

// A v1 batch is evidence only, never a replay. Require the entire history of each
// node since the checkpoint. A second start, removal, or replacement invalidates it.
function legacyUploadReceipts(projectId: string, cursor: number, checkpoint: NomiEvent, rows: NomiEvent[]): LegacyUploadReceipt[] {
  const before = z.object({ nodes: z.array(z.object({ id: z.string() })) }).safeParse(checkpoint.payload.snapshot);
  if (!before.success || checkpoint.seq >= cursor) return [];
  const existing = new Set(before.data.nodes.map(node => node.id));
  const byNode = new Map<string, NomiEvent[]>();
  let seq = checkpoint.seq;
  for (const row of rows) {
    if (row.seq !== ++seq) return [];
    const { node, nodeId } = row.payload;
    const id = row.type === "canvas.node.added" && node && typeof node === "object" && "id" in node
      ? node.id : row.type === "canvas.node.updated" ? nodeId : null;
    if (typeof id !== "string" || !/^[\w-]+$/.test(id)) return [];
    const batch = byNode.get(id) ?? [];
    batch.push(row);
    byNode.set(id, batch);
  }
  const receipts = Array.from(byNode, ([id, batch]) => existing.has(id) ? null : matchLegacyDrop(projectId, id, batch, cursor));
  // The first completed sibling is only evidence for this exact batch and these bytes.
  const originals = new Map<string, string>();
  const key = (row: NonNullable<(typeof receipts)[number]>) =>
    JSON.stringify([row.txn, row.assetId, row.kind, row.contentHash, row.size]);
  for (const item of receipts) {
    if (!item || item.seq > cursor) continue;
    const identity = key(item);
    if (!originals.has(identity)) originals.set(identity, item.nodeId);
  }
  return receipts.flatMap(row => {
    if (!row || row.seq <= cursor) return [];
    const sharedNodeId = originals.get(key(row));
    if (!sharedNodeId) return [];
    const { nodeId, fileName, position, kind, assetId, contentHash, size } = row;
    return [{ nodeId, fileName, position, kind, assetId, contentHash, size, sharedNodeId }];
  });
}

// 只沿已经可读的快照找目录。通用的目录解析能迁移根目录 project.json，不能用于探测。
async function legacyProofDir(projectId: string) {
  const root = testProjectDir ? testProjectDir(projectId) : await findRegisteredWorkspaceRootAsync(getSettingsRoot(), projectId);
  if (!root || (await readWorkspaceManifestSnapshotAsync(root))?.id !== projectId) return null;
  const metaDir = await workspaceNomiDirAsync(root);
  return metaDir && path.join(metaDir, "events");
}

// 流式找末段，不整列或排序老项目的分片，不把枚举到一半的旧尾巴当成最新。
async function lastProofSegment(dir: string) {
  let latest = -1;
  let examined = 0;
  for await (const entry of await fs.promises.opendir(dir)) {
    // 找末段也只花一轮事件的条目预算，不能让任意多的无关文件拖住探测。
    if (++examined > SEGMENT_MAX_EVENTS) return -1;
    const digits = segmentNumber(entry.name);
    if (!digits) continue;
    const index = Number(digits);
    if (!Number.isSafeInteger(index) || String(index) !== digits) return -1;
    latest = Math.max(latest, index);
  }
  return latest;
}

// 写端是在追加后轮转，所以单段允许最后一条跨过阈值。按已经核过的长度读同一句柄，
// 读中变长、换件、短读都不能靠截断的前半段证明“后面没有替换”。
async function readProofSegment(file: string, remaining: number) {
  const before = await fs.promises.lstat(file, { bigint: true });
  const size = Number(before.size);
  if (!before.isFile() || !size || size > Math.min(remaining, SEGMENT_MAX_BYTES + MAX_EVENT_BYTES)) return null;
  const handle = await fs.promises.open(file, "r");
  try {
    if (!sameFileIdentity(before, await handle.stat({ bigint: true }))) return null;
    const buffer = Buffer.alloc(size);
    if ((await handle.read(buffer, 0, size, 0)).bytesRead !== size) return null;
    const lines = new TextDecoder("utf-8", { fatal: true }).decode(buffer).trimEnd().split("\n", SEGMENT_MAX_EVENTS + 1);
    return lines.length <= SEGMENT_MAX_EVENTS ? { lines, size, stamp: workspaceFileStamp(before) } : null;
  } finally {
    await handle.close();
  }
}

/** 最后一个完整的 v1 导入批次，只交出可核对的结构凭据。不能跳过坏行或按日志里的路径取文件。 */
export async function readLegacyUploadReceipts(projectId: string, afterSeq: number): Promise<LegacyUploadReceipt[]> {
  if (!projectId || !Number.isSafeInteger(afterSeq) || afterSeq <= 0) return [];
  try {
    const dir = await legacyProofDir(projectId);
    if (!dir) return [];
    const folder = await fs.promises.lstat(dir, { bigint: true });
    if (!folder.isDirectory()) return [];
    const stamps = new Map([[dir, workspaceFileStamp(folder)]]);
    const latest = await lastProofSegment(dir);
    // 至多两个轮转量。允许头尾各占半段、中间一整段，更早的分片不占读取预算。
    let remaining = 2 * SEGMENT_MAX_BYTES;
    const rows: NomiEvent[] = [];
    for (let index = latest; index >= 0 && latest - index < 3; index--) {
      const file = segmentPath(dir, index);
      const segment = await readProofSegment(file, remaining);
      if (!segment) return [];
      remaining -= segment.size;
      stamps.set(file, segment.stamp);
      for (const line of segment.lines.reverse()) {
        const event = JSON.parse(line) as NomiEvent;
        if (event?.v !== 1 || !Number.isSafeInteger(event.seq) || event.seq <= 0) return [];
        if (event.type === "canvas.snapshot.restored") {
          for (const [name, stamp] of stamps) {
            if (workspaceFileStamp(await fs.promises.lstat(name, { bigint: true })) !== stamp) return [];
          }
          return legacyUploadReceipts(projectId, afterSeq, event, rows.reverse());
        }
        if (event.source !== "user" || (event.type !== "canvas.node.added" && event.type !== "canvas.node.updated")) return [];
        rows.push(event);
      }
    }
  } catch {
    // Missing or unreadable proof leaves the existing reselect action in place.
    return [];
  }
  return [];
}

/** 读事件(全部段按 seq 升序,截断字段经 sidecar 还原),供轨迹查看/评测/统计消费。接回画布不走这里,走 readRecoveryTail。 */
export function readEvents(projectId: string, opts: { fromSeq?: number } = {}): NomiEvent[] {
  try {
    const dir = eventLogDir(projectId);
    if (!dir) return [];
    const fromSeq = opts.fromSeq ?? 0;
    const events: NomiEvent[] = [];
    for (const segIndex of listSegments(dir)) {
      for (const event of parseLines(segmentPath(dir, segIndex))) {
        // 旧日志(2026-10-22 之前)里可能存着 upstreamMsg:照常读,但原话不再往外传(渲染层 / 评测 / 重放)。
        if (event.seq > fromSeq) events.push({ ...event, payload: diskSafePayload(rehydratePayload(dir, event.payload).payload) });
      }
    }
    return events;
  } catch {
    return [];
  }
}

/** Stream just the requested event types without initializing a writer or opening unrelated sidecars. */
export async function* streamProjectEvents(projectId: string, types: ReadonlySet<string>): AsyncGenerator<NomiEvent> {
  const root = projectDirResolver(projectId);
  if (!root) throw new Error("Project unavailable");
  const dir = path.join(root, ".nomi", "events");
  for (const index of listSegments(dir)) {
    const input = fs.createReadStream(segmentPath(dir, index), { encoding: "utf8" });
    try {
      for await (const line of createInterface({ input, crlfDelay: Infinity })) {
        let event: NomiEvent;
        try { event = JSON.parse(line) as NomiEvent; } catch { continue; }
        if (types.has(event?.type)) yield { ...event, payload: rehydratePayload(dir, event.payload).payload };
      }
    } finally { input.destroy(); }
  }
}

/** 测试用:清掉内存态(不动磁盘)。 @internal 只给测试用 */
export function resetEventLogStateForTests(): void {
  states.clear();
}
