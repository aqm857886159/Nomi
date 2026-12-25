// NomiEvent schema v1 —— harness 总方案 §1.1 的代码定稿(同时是评测体系的轨迹格式)。
// 纪律:任何事件类型必须有产品投影(进度/错误/成本/配方/步骤/记忆之一)才允许进 schema;
// 触发器观测事件(context.capped)的投影是对话内"AI 已不再记得最早 N 轮"提示。
// 演进:v 字段 + 载入 upcast 链(仿 projectRecordSchema 先例);历史永不回写。

/** 链路键三层:causeId=事件级因果;txnId/proposalId=事务分组;runId 是 vendor 域 payload 内的配对键。 */
type NomiEventSource = "user" | "agent" | "runtime" | "system";

export type NomiEvent = {
  /**
   * 2 = 恢复事件（`canvas.*`）：原样写下，重开项目时能一字不差接回画布。
   * 1 = 给人看的记录：写之前遮过字、截过长。0.25.1 及以前写的 `canvas.*` 也是 1，那些不能再当画布用。
   */
  v: 1 | 2;
  /** evt_<随机> —— 产生端铸;全局顺序以 seq 为唯一权威(跨进程 id 不保序)。 */
  id: string;
  /** 单写者(eventLogRepository)append 时统一编号,严格递增。 */
  seq: number;
  ts: string;
  source: NomiEventSource;
  causeId?: string;
  txnId?: string;
  proposalId?: string;
  type: string;
  /** 单事件序列化 ≤4KB(写入端断言);超限字段只留开头,全文落 sidecar 存引用。 */
  payload: Record<string, unknown>;
};

/** append 入参:seq/ts 由仓库统一补,其余调用方给。 */
export type NewNomiEvent = Omit<NomiEvent, "v" | "seq" | "ts">;

 //  { proposalId, ops } —— S6-5 整笔撤销(用户发起的补偿事务,source:user,期间用户工作保留)

 // { sessionKey, droppedCount, keptCount }

 //  { factId } —— 用户删除(墓碑:删除点之前的旧事件不再重提炼它)

 // { candidate, reuse }

/** canvas / vendor / review / undo 域在 S4/S5/S6 落地;类型占位见总方案 §1.1。 */

/** 截断信息:被截断字段统一替换为该形状,sidecarRef 指向全文文件(events/sidecar/<seq>-<field>.json)。 */
export type TruncatedPayloadField = {
  truncated: true;
  head: string;
  byteSize: number;
  sha256: string;
  /** 原值类型:string 原样回读,json 经 JSON.parse 回读(sidecar 回读用,S5-a3)。 */
  valueKind: "string" | "json";
  sidecarRef?: string;
  /** 超硬上限被整段丢内容(不脱敏/不哈希/不落 sidecar):日志层不许因为一个大字段拖死主进程。 */
  oversize?: true;
};
