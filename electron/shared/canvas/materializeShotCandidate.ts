// 落地报文里「这一镜的候选」——主进程写（electron/productionRun/multiShotCanvasLanding.ts 的 candidateWire）、
// 渲染层读（src/workbench/capability/multiShotCanvasLanding.ts），**一份类型**。
//
// 以前两边各写一份同形类型，候选每多一个用户可选的维度（参数 → 模型身份 → 变体），就要有人记得在
// 主进程投影、渲染层「新建」、渲染层「重绑定」三处各加一次；漏一处就是「卡上一个、节点一个」
// （2026-10-22 R-d2-defaults #2：变体没过线，Agent 选的标准 / Mini 落到节点变回 Fast）。
// 现在线类型只在这里，主进程按 `PlanCandidate` 的每个键归类、渲染层按每个线字段归类（两张穷举表），
// 新加的键不归类就过不了 typecheck。
import type { PlannedNodeModelInput } from "./plannedNodeMeta";

/**
 * 一镜候选的**模型身份与选择**，随落地报文过 RPC。它是画布节点模型的唯一来源：带上它，渲染层就不再
 * 自己另挑一个默认模型（那正是「agent 说的模型」与「节点上的模型」对不上的直接原因）。
 *
 * 只带身份与用户可选的维度，**绝不带密钥或任何供应商凭据**：发出型号在主进程发送时由线上模型名的唯一 owner
 * （`wireModelIdentity.resolveWireModel`）按节点上的模式 / 变体与这条连接的契约解出，渲染层不需要也不许知道。节点 `meta.modelKey`
 * 与候选 `modelId` 本来就是同一个串（generationDefaultModelResolver 的 `modelId: model.modelKey`），故不造转换层。
 *
 * `revision` = PlanCandidate.revision。渲染层据它判断「这镜的意图变了没有」：变了才重绑定，没变一个字不动——
 * 这样 `generation.patch` 能同步下去，而「打开项目补齐」这条幂等重放不会覆盖用户之后在画布上的手改。
 */
export type MaterializeShotCandidateWire = {
  candidateId: string;
  revision: number;
  vendor: string;
  modelKey: string;
  /** 档案方式（`t2v` / `firstlast` / `omni`……）。同一任务种类下有几个方式时，靠它分清。 */
  modeId?: string;
  /**
   * 档案变体（Seedance 2.0 的 standard / fast / mini、Veo 3.1 的 quality / fast / lite……）。
   * 宿主归一后候选上一定有（`normalizeVideoCandidate`）；它决定发出型号和扣费档，节点必须原样拿到。
   */
  variantId?: string;
  /** 目录任务种类（`text_to_video` / `image_edit`……）。 */
  mode: string;
  /**
   * 候选**选中的那些参数**（画质 / 时长 / 尺寸 / 声效……）。
   *
   * 为什么必须过这条线：渲染层落节点走 `buildPlannedNodeMeta`，它按模型档案铺的是**默认值**；
   * 不把候选真正选的参数带过来，每一次落地 / 重绑定都会把用户（或 agent）挑过的值悄悄改回档案默认
   * （2026-09-11 实测：付费卡上把尺寸从 1024x1024 改成 1536x1024，落地链下一拍就把它按回去）。
   *
   * 只带标量（字符串 / 数字 / 布尔）：参数面上真正能选的就是这些，这条线不该变成任意 JSON 通道。
   */
  parameters?: Record<string, string | number | boolean>;
  /** Machine defaults remain editable when the connected first frame changes. */
  derivedVideoAspectKey?: string;
  /** 没人点名、宿主替新装的人挑的模型。节点上就是「自动」那个标记，确认卡的两格清晰度只认它。 */
  modelAuto?: true;
  /**
   * 候选钉住的参考（与 `PlanCandidate.references` 同序），换成**本项目素材库里的地址**过线。
   *
   * 为什么必须过这条线（D2 第③步）：发出读节点之后，参考不落到节点上，带参考的镜头就会按纯文生发出去
   * （或在节点上被「缺参考图」拦下）。渲染层首次落地 / Agent 改稿时经 `planReferenceProjection` 摆进节点：
   * 画布上已有的那张图连真边，其余进节点那一份参考列表，生成方式按画布同一条规则对齐。
   *
   * 只带地址、媒体种类、用途：钉死的身份（assetId / contentHash / version）留在宿主，渲染层用不上、也不该据它做判断。
   * 宿主解析不出地址的（素材后来被删 / 版本变了）不过线——节点上没有的就不会发出去，卡上读的也是节点。
   */
  references?: Array<{ url: string; kind: "image" | "video" | "audio"; role?: "character" | "first_frame" | "last_frame" | "reference" | "audio" }>;
};

/**
 * 落地报文里的候选（`MaterializeShotCandidateWire`）的渲染半：主进程线类型的同一份，只是渲染层收到时
 * 除了身份与版本，其余键都可能缺（旧报文 / 只动已有节点的重放），所以放宽成可选——**不另写第二份类型**。
 */
export type LandedShotCandidate =
  Pick<MaterializeShotCandidateWire, "candidateId" | "revision">
  & Partial<Omit<MaterializeShotCandidateWire, "candidateId" | "revision">>;

/** 这个线字段渲染层不喂给节点模型，以及为什么。 */
type NotNodeModel = { readonly notNodeModel: string };

/**
 * 每一个线字段在渲染层落到哪——穷举表：主进程给线上加一个字段而这里没归类，typecheck 就红
 * （变体就是「线上有、渲染层没喂给节点」那一类，2026-10-22 R-d2-defaults #2）。
 * 值是 `buildPlannedNodeMeta` 入参的键，或者一句「不喂」的理由。
 */
const LANDED_CANDIDATE_FIELDS: { readonly [K in keyof Required<MaterializeShotCandidateWire>]: keyof PlannedNodeModelInput | NotNodeModel } = {
  candidateId: { notNodeModel: "来源戳（candidateStamp），不是模型参数" },
  revision: { notNodeModel: "来源戳（candidateStamp），据它判断要不要重绑定" },
  vendor: "vendor",
  modelKey: "modelKey",
  modeId: "modeId",
  variantId: "variantId",
  parameters: "params",
  derivedVideoAspectKey: "derivedVideoAspectKey",
  modelAuto: "modelAuto",
  mode: { notNodeModel: "任务种类；节点的方式由 modeId 定，任务种类在节点路由方式推出" },
  references: { notNodeModel: "参考不是模型参数：首次落地 / 改稿经 planReferenceProjection 摆进节点参考列表或连真边（landedShotIntent）" },
};

/**
 * 落地报文里的候选 → 节点 meta 唯一构造器（`buildPlannedNodeMeta`）的入参。首次落地（新建节点）、重绑定
 * （已落节点、候选 revision 变新）、外部助手直接建卡（主进程 `canvasNodeAdmission`）**共用这一个**——
 * 以前各手写一份，变体几处都没写，节点停在默认变体。
 * 候选没有模型身份 → null（不知道是哪个模型就不假装知道它的参数）。
 */
export function plannedInputFromCandidate(candidate: LandedShotCandidate | undefined): PlannedNodeModelInput | null {
  if (!candidate?.modelKey) return null;
  const input: Record<string, unknown> = {};
  for (const [field, target] of Object.entries(LANDED_CANDIDATE_FIELDS)) {
    const value = candidate[field as keyof LandedShotCandidate];
    if (typeof target === "string" && value !== undefined) input[target] = value;
  }
  return input as PlannedNodeModelInput;
}
