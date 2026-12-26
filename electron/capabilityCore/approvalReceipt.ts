import crypto from "node:crypto";
import fs from "node:fs";

import { decisionRecordOf, type ApprovalDecisionRef } from "./approvalReceiptDecision";
import { writeJsonFileAtomic } from "../jsonFile";
import type { ProductionRunLock } from "../productionRun/productionRunLock";
import type { MultiShotGateProjection } from "../productionRun/shotPricing";

const HUMAN_APPROVAL_VERSION = 1 as const;
const HUMAN_APPROVAL_ALGORITHM = "HMAC-SHA256" as const;
const HUMAN_APPROVAL_AUDIENCE = "nomi-mcp" as const;

export type HumanApprovalDisplay = {
  projectName?: string;
  shotSummary?: string;
  model: string;
  referenceCount?: number;
  /**
   * P4 S3a — optional multi-shot projection. When present the confirmation surface renders the
   * multi-shot card (per-shot list + fixed footer); when absent the single-shot flat card is shown.
   * It rides inside the MAC-signed challenge, so the per-shot prices/rows the user sees are tamper-proof.
   */
  shots?: MultiShotGateProjection;
};

export type HumanApprovalChallengeInput = {
  challengeKey: string;
  immutableProjectUuid: string;
  projectGeneration: number;
  projectId: string;
  runId: string;
  gateId: string;
  contractHash: string;
  targetHash: string;
  projectRevision: number;
  revocationEpoch?: number;
  costScope: string;
  pricingSnapshotHash: string;
  /**
   * 这次要冻住的额度。`maximum` 只说**已知价**那部分；`unknownJobCount > 0` 表示另有 N 笔
   * 价格未知（2026-09-21 开闸）——它进 MAC，所以确认面上那句「另有 N 镜价格未知」同样篡改不了。
   */
  reservationPreview: { currency: string; maximum: number; unknownJobCount?: number };
  display?: HumanApprovalDisplay;
  ttlMs?: number;
};

/**
 * 把挑战里的额度预览投给界面 / MCP 客户端时的**唯一**判据（C-3，2026-10-16 真宿主实测）。
 * `maximum` 对「一笔都没标价」存的是占位 0；`unknownJobCount > 0` 且已知部分为 0 ⇒ 没有任何已知金额可报，
 * 只能回 null（「费用未知」），绝不是 0（会被读成「这次免费」）。部分已知则保留已知小计，未知的另由 unknownJobCount 说。
 */
export function reservationMaximumForDisplay(preview: { maximum: number; unknownJobCount?: number }): number | null {
  return (preview.unknownJobCount ?? 0) > 0 && preview.maximum === 0 ? null : preview.maximum;
}

export type HumanApprovalChallengeV1 = Omit<HumanApprovalChallengeInput, "ttlMs" | "challengeKey"> & {
  version: typeof HUMAN_APPROVAL_VERSION;
  keyId: string;
  algorithm: typeof HUMAN_APPROVAL_ALGORITHM;
  issuer: "nomi-main";
  challengeId: string;
  nonce: string;
  audience: typeof HUMAN_APPROVAL_AUDIENCE;
  issuedAt: string;
  expiresAt: string;
  mac: string;
};

type MainProcessGestureAttestationV1 = {
  kind: "main_process_gesture";
  issuer: "nomi-main";
  keyId: string;
  challengeId: string;
  decision: "accept" | "reject";
  webContentsId: number;
  frameId: number;
  origin: string;
  gestureNonce: string;
  issuedAt: string;
  expiresAt: string;
  mac: string;
};

/**
 * Attestation produced by a registered MCP client that has confirmed a generation
 * gate via the MCP elicitation protocol (2025-06-18+). Recorded in the receipt's
 * gestureAttestation field in lieu of a main-process GUI gesture attestation when
 * the confirmation surface is the calling client, not a Nomi application window.
 *
 * Fields prove: which authenticated client spoke (authenticatedClient), over which
 * challenge (challengeId / gestureNonce), with what decision, and when. The HMAC
 * is computed by the main process using its own macKey — the client never sees the
 * key, so this is not a client-self-issued attestation.
 */
type ClientElicitationAttestationV1 = {
  kind: "client_elicitation";
  issuer: "nomi-main";
  keyId: string;
  challengeId: string;
  decision: "accept";
  authenticatedClient: string;
  gestureNonce: string;
  issuedAt: string;
  expiresAt: string;
  mac: string;
};

/**
 * 「全自动」档里那次**没有人点**的放行（2026-09-12 用户拍板：全自动下付费生成不出报价卡）。
 *
 * 为什么它是一种 attestation 而不是「跳过收据」：跳过收据就等于让付费门在某一档上没人守，
 * 而档位说的是「要不要停下来问」，不是「要不要验证」。这一条记的是一件**真事**——
 * 用户此前在面板上亲手把档位切到了「全自动」（切进去本身还要二次确认，
 * `useAgentPanelAutoMode.ts`），于是这一次由那条策略代答。主进程用自己的 macKey 签它，
 * 调用方伪造不出来，账本上也看得出这一笔是策略批的、不是谁点的（收据的 `decidedBy`）。
 *
 * `policyMode` 只能是 `project`：别的档位下这种 attestation 铸不出来（`verifyGesture` fail-closed），
 * 所以「把某个档位偷偷提成全自动」不会在这一层悄悄发生。
 */
type PolicyDecisionAttestationV1 = {
  kind: "policy_decision";
  issuer: "nomi-main";
  keyId: string;
  challengeId: string;
  decision: "accept";
  /** 授权这次免卡放行的档位。恒 `project`（全自动）——见类型注释。 */
  policyMode: "project";
  /** 哪个宿主面按这条策略代答的（`agent-lane` 等）。进账本，便于事后回溯。 */
  policySurface: string;
  gestureNonce: string;
  issuedAt: string;
  expiresAt: string;
  mac: string;
};

export type GestureAttestationV1 =
  | MainProcessGestureAttestationV1
  | ClientElicitationAttestationV1
  | PolicyDecisionAttestationV1;

/**
 * 主进程这一次受信调用本身就是「决定」的那一刻（`issueDecisionReceipt`）：
 *   · `gesture` —— 发起这一下的那个窗口里真人点了（画布 ↑、卡上点了「生成」之后的派发）；
 *   · `policy`  —— 「直接生成」档的策略替用户决了这一镜（只在出价记着策略交接时才走得到，见 `appIntegrationCanvasShot`）。
 * 两种铸出来的收据只差 `decidedBy` / `humanActor`：账本上一眼看得出这一笔是谁批的。
 */
export type MainProcessDecision =
  | Readonly<{ kind: "gesture"; webContentsId: number; frameId: number; origin: string }>
  | Readonly<{ kind: "policy"; policyMode: "project"; policySurface: string }>;

/**
 * 这张收据是**谁**决定的。三个值与 `gestureAttestation.kind` 一一对应，在铸造时派生
 * （不是第二个真相源），写进被 MAC 覆盖的载荷里，好让账本只读一个字段就说得清。
 */
export type ApprovalDecidedBy = "human:gesture" | "human:elicitation" | "policy:full_auto";

function approvalDecidedByOf(attestation: GestureAttestationV1): ApprovalDecidedBy {
  if (attestation.kind === "client_elicitation") return "human:elicitation";
  if (attestation.kind === "policy_decision") return "policy:full_auto";
  return "human:gesture";
}

export type HumanApprovalReceiptV1 = {
  version: typeof HUMAN_APPROVAL_VERSION;
  keyId: string;
  algorithm: typeof HUMAN_APPROVAL_ALGORITHM;
  issuer: "nomi-main";
  receiptId: string;
  challengeId: string;
  handoffId: string;
  immutableProjectUuid: string;
  projectGeneration: number;
  revocationEpoch: number;
  projectId: string;
  runId: string;
  gateId: string;
  contractHash: string;
  targetHash: string;
  projectRevision: number;
  costScope: string;
  pricingSnapshotHash: string;
  humanActor: string;
  /** 谁决定的（人点的 / 客户端 elicitation / 「全自动」策略代答）。见 `ApprovalDecidedBy`。 */
  decidedBy: ApprovalDecidedBy;
  gestureAttestation: GestureAttestationV1;
  receiptNonce: string;
  audience: typeof HUMAN_APPROVAL_AUDIENCE;
  issuedAt: string;
  expiresAt: string;
  mac: string;
};

type ReceiptRecord = {
  token: string;
  receipt: HumanApprovalReceiptV1;
  consumedAt?: string;
};

type ChallengeRecord = {
  input: HumanApprovalChallengeInput;
  token: string;
  challenge: HumanApprovalChallengeV1;
  status: "pending" | "accepted" | "rejected" | "expired";
  receiptToken?: string;
};

export type ApprovalReceiptState = {
  schemaVersion: 1;
  revision: number;
  keyId: string;
  challenges: Record<string, ChallengeRecord>;
  receipts: Record<string, ReceiptRecord>;
  checksum: string;
  mac: string;
};

type ApprovalReceiptAuthorityDeps = {
  filePath: string;
  macKey: string | NodeJS.TypedArray;
  storeMacKey?: string | NodeJS.TypedArray;
  keyId?: string;
  lock?: ProductionRunLock;
  now?: () => string;
  randomId?: () => string;
  /** 挑战 TTL：**人**要多久发现并点下去。 */
  defaultTtlMs?: number;
  /**
   * 收据 TTL：人点完之后，调用方还有多久可以把它花掉。从**铸造时刻**（＝人点下去那一刻）起算。
   *
   * 为什么必须和挑战 TTL 分开：修复前收据直接继承挑战的 `expiresAt`，于是「人要多久发现」
   * 和「agent 多久花掉」共用同一段 5 分钟。2026-09-10 的真实宿主实测里这一关走不通——
   * 一个 agent 回合本身就要 30–120s，人还得自己发现队列里躺着一条待确认再翻到设置页，
   * 三件事塞不进同一个 5 分钟，`start` 拿到的是 `receipt_expired`。
   * 两段各自计时是同类流程的标准形状（GitHub device flow 的 user code 与换 token 也是两段）。
   * 默认值不新增魔法数：与挑战同为 `defaultTtlMs`，改变的是**起点**而不是长度。
   */
  receiptTtlMs?: number;
};

export type ReceiptReplayResult = { receipt: HumanApprovalReceiptV1; replayed: boolean };

export class HumanApprovalRequiredError extends Error {
  readonly code = "human_approval_required";

  constructor(message = "A verified Nomi gesture is required for human approval") {
    super(message);
    this.name = "HumanApprovalRequiredError";
  }
}

export class ReceiptExpiredError extends Error {
  readonly code = "receipt_expired";

  constructor(message = "Human approval challenge or receipt has expired") {
    super(message);
    this.name = "ReceiptExpiredError";
  }
}

export class ReceiptScopeError extends Error {
  readonly code = "receipt_invalid";

  constructor(message = "Human approval scope is invalid") {
    super(message);
    this.name = "ReceiptScopeError";
  }
}

function stableJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Approval receipt values must be finite");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  throw new Error("Approval receipt values must be JSON serializable");
}

function keyBuffer(value: string | NodeJS.TypedArray): Buffer {
  return typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

function digest(value: unknown): string {
  return crypto.createHash("sha256").update(stableJson(value)).digest("hex");
}

function sign(value: unknown, key: string | NodeJS.TypedArray): string {
  return crypto.createHmac("sha256", keyBuffer(key)).update(stableJson(value)).digest("base64url");
}

function encode(value: unknown): string {
  return Buffer.from(stableJson(value), "utf8").toString("base64url");
}

function decode(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    throw new ReceiptScopeError("Signed approval value is malformed");
  }
}

function timingEqual(actual: string, expected: string): boolean {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function expiresAt(now: string, ttlMs: number | undefined, defaultTtlMs: number, cap?: string): string {
  const ttl = ttlMs ?? defaultTtlMs;
  if (!Number.isInteger(ttl) || ttl <= 0) throw new ReceiptScopeError("Approval TTL is invalid");
  const value = new Date(Date.parse(now) + ttl).toISOString();
  return cap && Date.parse(cap) < Date.parse(value) ? cap : value;
}

function assertNotExpired(value: { expiresAt: string }, now: string): void {
  if (!Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(now) >= Date.parse(value.expiresAt)) throw new ReceiptExpiredError();
}

/** 过期之后在库里再留多久（令牌早已验不过，只为排查留一小段）。 */
const EXPIRED_RETENTION_MS = 60_000;

function emptyState(keyId: string): ApprovalReceiptState {
  const value = { schemaVersion: 1 as const, revision: 0, keyId, challenges: {}, receipts: {} };
  return { ...value, checksum: digest(value), mac: "" };
}

export function createApprovalReceiptAuthority(deps: ApprovalReceiptAuthorityDeps) {
  const keyId = deps.keyId ?? "approval-receipt-v1";
  const storeMacKey = deps.storeMacKey ?? deps.macKey;
  const now = deps.now ?? (() => new Date().toISOString());
  const randomId = deps.randomId ?? (() => crypto.randomUUID());
  const defaultTtlMs = deps.defaultTtlMs ?? 5 * 60_000;
  const receiptTtlMs = deps.receiptTtlMs ?? defaultTtlMs;
  // 防御：收据比挑战先过期，同一次手势理论上能在挑战还活着时铸出第二张收据。生产两者同为 5 分钟走不到这里，但配置错了就直接拒绝。
  if (!(receiptTtlMs >= defaultTtlMs)) {
    throw new ReceiptScopeError("receiptTtlMs must be >= the challenge TTL (defaultTtlMs)");
  }

  function readState(): ApprovalReceiptState {
    if (!fs.existsSync(deps.filePath)) return emptyState(keyId);
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(deps.filePath, "utf8"));
    } catch {
      throw new ReceiptScopeError("Approval receipt store is corrupt");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new ReceiptScopeError("Approval receipt store is corrupt");
    const state = parsed as ApprovalReceiptState;
    const value = { schemaVersion: state.schemaVersion, revision: state.revision, keyId: state.keyId, challenges: state.challenges, receipts: state.receipts };
    if (state.schemaVersion !== 1 || state.keyId !== keyId || state.checksum !== digest(value)
      || !timingEqual(state.mac, sign({ ...value, checksum: state.checksum }, storeMacKey))) {
      throw new ReceiptScopeError("Approval receipt store integrity check failed");
    }
    return state;
  }

  function writeState(state: ApprovalReceiptState): void {
    const value = { schemaVersion: state.schemaVersion, revision: state.revision, keyId: state.keyId, challenges: state.challenges, receipts: state.receipts };
    const withChecksum = { ...value, checksum: digest(value) };
    writeJsonFileAtomic(deps.filePath, { ...withChecksum, mac: sign({ ...value, checksum: withChecksum.checksum }, storeMacKey) });
  }

  /**
   * 过期已久的挑战与收据从库里拿掉。它们的令牌自带过期时间、验签时先判过期（`assertNotExpired`），
   * 留在库里不再能批准任何东西，只会让这份库随每一次批准变大：画布单节点 ↑ 每点一次铸一张收据之后
   * （发动机收敛第一刀），不清理的库 300 次点击就涨到 2.8 MB，每次批准要整份读、验、写五遍（实测 1.4 秒）。
   * 批准的耐久记录在 Run 的 approvals 里，不在这里。
   */
  function pruneExpired(state: ApprovalReceiptState): boolean {
    const cutoff = Date.parse(now()) - EXPIRED_RETENTION_MS;
    if (!Number.isFinite(cutoff)) return false;
    let pruned = false;
    for (const [key, record] of Object.entries(state.challenges)) {
      if (Date.parse(record.challenge.expiresAt) < cutoff) { delete state.challenges[key]; pruned = true; }
    }
    for (const [key, record] of Object.entries(state.receipts)) {
      if (Date.parse(record.receipt.expiresAt) < cutoff) { delete state.receipts[key]; pruned = true; }
    }
    return pruned;
  }

  function mutate<T>(callback: (state: ApprovalReceiptState) => { result: T; changed: boolean }): T {
    const held = deps.lock?.acquire();
    try {
      const state = readState();
      const result = callback(state);
      if (result.changed) {
        pruneExpired(state);
        state.revision += 1;
        writeState(state);
      }
      return result.result;
    } finally {
      if (held && deps.lock) deps.lock.release(held);
    }
  }

  function signed<T extends HumanApprovalChallengeV1 | HumanApprovalReceiptV1>(token: string, kind: "challenge" | "receipt"): T {
    const value = decode(token);
    if (value.version !== HUMAN_APPROVAL_VERSION || value.algorithm !== HUMAN_APPROVAL_ALGORITHM
      || value.issuer !== "nomi-main" || value.audience !== HUMAN_APPROVAL_AUDIENCE
      || value.keyId !== keyId || typeof value.mac !== "string"
      || !timingEqual(value.mac, sign({ ...value, mac: undefined }, deps.macKey))) {
      throw new ReceiptScopeError(`Signed ${kind} is invalid`);
    }
    return value as T;
  }

  function verifyChallenge(token: string): HumanApprovalChallengeV1 {
    const challenge = signed<HumanApprovalChallengeV1>(token, "challenge");
    assertNotExpired(challenge, now());
    if (!challenge.challengeId || !challenge.nonce || !challenge.projectId || !challenge.runId || !challenge.gateId
      || !challenge.contractHash || challenge.targetHash !== challenge.contractHash || !Number.isInteger(challenge.projectRevision)) {
      throw new ReceiptScopeError("Challenge binding is incomplete");
    }
    if (challenge.display !== undefined && (!challenge.display || typeof challenge.display !== "object"
      || !challenge.display.model || (challenge.display.referenceCount !== undefined
        && (!Number.isInteger(challenge.display.referenceCount) || challenge.display.referenceCount < 0)))) {
      throw new ReceiptScopeError("Challenge display is invalid");
    }
    const state = readState();
    const record = state.challenges[challenge.challengeId];
    if (!record || record.token !== token) throw new ReceiptScopeError("Challenge is not registered");
    return challenge;
  }

  /** Resolve a challenge handle for the trusted Nomi UI without exposing the
   * signed token to MCP clients or persisting it in the handoff queue. */
  function resolveChallengeToken(challengeId: string): string {
    const normalized = typeof challengeId === "string" ? challengeId.trim() : "";
    if (!normalized) throw new ReceiptScopeError("Challenge id is required");
    const record = readState().challenges[normalized];
    if (!record) throw new ReceiptScopeError("Challenge is not registered");
    verifyChallenge(record.token);
    return record.token;
  }

  /** 按入参铸一份挑战（校验 + 签名），不落盘。`requestChallenge` 与一次写完的手势收据共用这一份。 */
  function newChallenge(input: HumanApprovalChallengeInput, issuedAt: string): { challenge: HumanApprovalChallengeV1; token: string } {
    if (!input.challengeKey || !input.immutableProjectUuid || !input.projectId || !input.runId || !input.gateId
      || !input.contractHash || input.targetHash !== input.contractHash || !Number.isInteger(input.projectRevision)
      || (input.revocationEpoch !== undefined && !Number.isInteger(input.revocationEpoch))
      || !input.costScope || !input.pricingSnapshotHash || !input.reservationPreview.currency
      || !Number.isFinite(input.reservationPreview.maximum) || input.reservationPreview.maximum < 0
      || (input.reservationPreview.unknownJobCount !== undefined
        && (!Number.isSafeInteger(input.reservationPreview.unknownJobCount) || input.reservationPreview.unknownJobCount < 0))) {
      throw new ReceiptScopeError("Challenge input is incomplete");
    }
    const withoutMac: Omit<HumanApprovalChallengeV1, "mac"> = {
      version: HUMAN_APPROVAL_VERSION,
      keyId,
      algorithm: HUMAN_APPROVAL_ALGORITHM,
      issuer: "nomi-main",
      challengeId: randomId(),
      nonce: randomId(),
      immutableProjectUuid: input.immutableProjectUuid,
      projectGeneration: input.projectGeneration,
      projectId: input.projectId,
      runId: input.runId,
      gateId: input.gateId,
      contractHash: input.contractHash,
      targetHash: input.targetHash,
      projectRevision: input.projectRevision,
      ...(input.revocationEpoch === undefined ? {} : { revocationEpoch: input.revocationEpoch }),
      costScope: input.costScope,
      pricingSnapshotHash: input.pricingSnapshotHash,
      reservationPreview: { ...input.reservationPreview },
      ...(input.display ? { display: { ...input.display } } : {}),
      audience: HUMAN_APPROVAL_AUDIENCE,
      issuedAt,
      expiresAt: expiresAt(issuedAt, input.ttlMs, defaultTtlMs),
    };
    const challenge: HumanApprovalChallengeV1 = { ...withoutMac, mac: sign(withoutMac, deps.macKey) };
    return { challenge, token: encode(challenge) };
  }

  /**
   * 同一个 challengeKey 现在还有效的那一条。过期的留在账上只供查账，不挡在前面：以前两处都取「第一条同号的」，
   * 那条一旦过期，之后每重开一次就再造一条，同一份授权同时有好几条有效的挑战，各自都能铸出收据（#91）。
   */
  function liveChallenge(state: ApprovalReceiptState, challengeKey: string, at: string, usable: (record: ChallengeRecord) => boolean): ChallengeRecord | undefined {
    return Object.values(state.challenges).find((record) => record.input.challengeKey === challengeKey
      && Date.parse(at) < Date.parse(record.challenge.expiresAt) && usable(record));
  }

  function requestChallenge(input: HumanApprovalChallengeInput): { input: HumanApprovalChallengeInput; token: string; challenge: HumanApprovalChallengeV1 } {
    return mutate<{ input: HumanApprovalChallengeInput; token: string; challenge: HumanApprovalChallengeV1 }>((state) => {
      const issuedAt = now();
      const existing = liveChallenge(state, input.challengeKey, issuedAt, (record) => record.status !== "expired");
      if (existing) {
        const { ttlMs: _existingTtl, ...existingBinding } = existing.input;
        const { ttlMs: _requestedTtl, ...requestedBinding } = input;
        if (stableJson(existingBinding) !== stableJson(requestedBinding)) throw new ReceiptScopeError("Challenge key conflicts with a different binding");
        return { result: { input: { ...existing.input }, token: existing.token, challenge: { ...existing.challenge } }, changed: false };
      }
      const { challenge, token } = newChallenge(input, issuedAt);
      state.challenges[challenge.challengeId] = { input: { ...input }, token, challenge, status: "pending" };
      return { result: { input: { ...input }, token, challenge }, changed: true };
    });
  }

  function createMainProcessGestureAttestation(token: string, input: {
    webContentsId: number;
    frameId: number;
    origin: string;
    decision: "accept" | "reject";
    challengeId?: string;
  }): MainProcessGestureAttestationV1 {
    const challenge = verifyChallenge(token);
    const withoutMac: Omit<MainProcessGestureAttestationV1, "mac"> = {
      kind: "main_process_gesture",
      issuer: "nomi-main",
      keyId,
      challengeId: input.challengeId ?? challenge.challengeId,
      decision: input.decision,
      webContentsId: input.webContentsId,
      frameId: input.frameId,
      origin: input.origin,
      gestureNonce: challenge.nonce,
      issuedAt: now(),
      expiresAt: challenge.expiresAt,
    };
    return { ...withoutMac, mac: sign(withoutMac, deps.macKey) };
  }

  /**
   * Create a client_elicitation attestation for a registered MCP client that has
   * confirmed a generation gate via the elicitation protocol. The main process
   * issues and signs this — the client never handles the macKey — so the audit
   * chain is honest: "a registered MCP client confirmed this gate over elicitation".
   */
  function createClientElicitationAttestation(token: string, authenticatedClient: string): ClientElicitationAttestationV1 {
    const challenge = verifyChallenge(token);
    if (typeof authenticatedClient !== "string" || !authenticatedClient.trim()) {
      throw new ReceiptScopeError("Authenticated client identity is required for client elicitation attestation");
    }
    const withoutMac: Omit<ClientElicitationAttestationV1, "mac"> = {
      kind: "client_elicitation",
      issuer: "nomi-main",
      keyId,
      challengeId: challenge.challengeId,
      decision: "accept",
      authenticatedClient: authenticatedClient.trim(),
      gestureNonce: challenge.nonce,
      issuedAt: now(),
      expiresAt: challenge.expiresAt,
    };
    return { ...withoutMac, mac: sign(withoutMac, deps.macKey) };
  }

  /**
   * 「全自动」档那次免卡放行的 attestation。**只有 `project` 档铸得出来**——传别的档位当场抛，
   * 于是「悄悄把某一档当成全自动」在这一层就走不通。签名同样由主进程的 macKey 出，
   * 调用方（渲染层、MCP 客户端）永远拿不到这把钥匙。
   */
  function createPolicyDecisionAttestation(token: string, input: Parameters<typeof policyAttestation>[1]): PolicyDecisionAttestationV1 {
    return policyAttestation(verifyChallenge(token), input, now());
  }

  /** 策略那一份签证的唯一造法（经挑战令牌来的、和主进程一次写完的那条共用）。 */
  function policyAttestation(challenge: HumanApprovalChallengeV1, input: { policyMode: "project"; policySurface: string }, issuedAt: string): PolicyDecisionAttestationV1 {
    if (input.policyMode !== "project") {
      throw new ReceiptScopeError("Only the full-auto approval mode may decide a paid gate without a human gesture");
    }
    const policySurface = typeof input.policySurface === "string" ? input.policySurface.trim() : "";
    if (!policySurface) throw new ReceiptScopeError("Policy decision attestation requires the deciding host surface");
    const withoutMac: Omit<PolicyDecisionAttestationV1, "mac"> = {
      kind: "policy_decision",
      issuer: "nomi-main",
      keyId,
      challengeId: challenge.challengeId,
      decision: "accept",
      policyMode: "project",
      policySurface,
      gestureNonce: challenge.nonce,
      issuedAt,
      expiresAt: challenge.expiresAt,
    };
    return { ...withoutMac, mac: sign(withoutMac, deps.macKey) };
  }

  function verifyGesture(token: string, value: unknown): GestureAttestationV1 {
    const challenge = verifyChallenge(token);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new HumanApprovalRequiredError();
    const raw = value as Record<string, unknown>;
    if (raw.kind === "policy_decision") {
      const attestation = raw as PolicyDecisionAttestationV1;
      if (attestation.issuer !== "nomi-main" || attestation.keyId !== keyId
        || attestation.challengeId !== challenge.challengeId || attestation.gestureNonce !== challenge.nonce
        || attestation.decision !== "accept" || attestation.policyMode !== "project"
        || typeof attestation.policySurface !== "string" || !attestation.policySurface
        || typeof attestation.mac !== "string"
        || !timingEqual(attestation.mac, sign({ ...attestation, mac: undefined }, deps.macKey))) {
        throw new HumanApprovalRequiredError();
      }
      assertNotExpired(attestation, now());
      return attestation;
    }
    if (raw.kind === "client_elicitation") {
      const attestation = raw as ClientElicitationAttestationV1;
      if (attestation.issuer !== "nomi-main" || attestation.keyId !== keyId
        || attestation.challengeId !== challenge.challengeId || attestation.gestureNonce !== challenge.nonce
        || attestation.decision !== "accept" || typeof attestation.authenticatedClient !== "string" || !attestation.authenticatedClient
        || typeof attestation.mac !== "string"
        || !timingEqual(attestation.mac, sign({ ...attestation, mac: undefined }, deps.macKey))) {
        throw new HumanApprovalRequiredError();
      }
      assertNotExpired(attestation, now());
      return attestation;
    }
    const attestation = raw as MainProcessGestureAttestationV1;
    if (attestation.kind !== "main_process_gesture" || attestation.issuer !== "nomi-main" || attestation.keyId !== keyId
      || attestation.challengeId !== challenge.challengeId || attestation.gestureNonce !== challenge.nonce
      || attestation.decision !== "accept" || !Number.isInteger(attestation.webContentsId) || !Number.isInteger(attestation.frameId)
      || typeof attestation.origin !== "string" || !attestation.origin || typeof attestation.mac !== "string"
      || !timingEqual(attestation.mac, sign({ ...attestation, mac: undefined }, deps.macKey))) {
      throw new HumanApprovalRequiredError();
    }
    assertNotExpired(attestation, now());
    return attestation;
  }

  /** 按挑战 + 已核过的手势铸一张收据（签名），不落盘。 */
  function newReceipt(challenge: HumanApprovalChallengeV1, attestation: GestureAttestationV1, issuedAt: string): HumanApprovalReceiptV1 {
    const receiptWithoutMac: Omit<HumanApprovalReceiptV1, "mac"> = {
      version: HUMAN_APPROVAL_VERSION,
      keyId,
      algorithm: HUMAN_APPROVAL_ALGORITHM,
      issuer: "nomi-main",
      receiptId: randomId(),
      challengeId: challenge.challengeId,
      handoffId: randomId(),
      immutableProjectUuid: challenge.immutableProjectUuid,
      projectGeneration: challenge.projectGeneration,
      revocationEpoch: challenge.revocationEpoch ?? 0,
      projectId: challenge.projectId,
      runId: challenge.runId,
      gateId: challenge.gateId,
      contractHash: challenge.contractHash,
      targetHash: challenge.targetHash,
      projectRevision: challenge.projectRevision,
      costScope: challenge.costScope,
      pricingSnapshotHash: challenge.pricingSnapshotHash,
      humanActor: attestation.kind === "client_elicitation"
        ? `mcp_client:${attestation.authenticatedClient}`
        : attestation.kind === "policy_decision"
          // 没有人点，所以这里记的是**那条策略**，不是编一个人出来。读账本的人一眼看得出
          // 这一笔是谁批的；`decidedBy` 则让机器不必去解析这个字符串。
          ? `policy:${attestation.policyMode}:${attestation.policySurface}`
          : `web_contents:${attestation.webContentsId}:${attestation.frameId}:${attestation.origin}`,
      decidedBy: approvalDecidedByOf(attestation),
      gestureAttestation: attestation,
      receiptNonce: randomId(),
      audience: HUMAN_APPROVAL_AUDIENCE,
      issuedAt,
      // 从人点下去那一刻起算，不继承挑战的剩余时间。
      expiresAt: expiresAt(issuedAt, undefined, receiptTtlMs),
    };
    return { ...receiptWithoutMac, mac: sign(receiptWithoutMac, deps.macKey) };
  }

  function mintReceipt(token: string, gesture: unknown): { token: string; receipt: HumanApprovalReceiptV1 } {
    const challenge = verifyChallenge(token);
    const attestation = verifyGesture(token, gesture);
    const issuedAt = now();
    const state = readState();
    const challengeRecord = state.challenges[challenge.challengeId];
    if (!challengeRecord) throw new HumanApprovalRequiredError();
    if (challengeRecord.status === "accepted" && challengeRecord.receiptToken) {
      const existing = state.receipts[digest(challengeRecord.receiptToken)];
      if (existing) return { token: existing.token, receipt: { ...existing.receipt } };
    }
    const receipt = newReceipt(challenge, attestation, issuedAt);
    const receiptToken = encode(receipt);
    return mutate((next) => {
      const current = next.challenges[challenge.challengeId];
      if (current?.status === "accepted" && current.receiptToken) {
        const existing = next.receipts[digest(current.receiptToken)];
        if (existing) return { result: { token: existing.token, receipt: { ...existing.receipt } }, changed: false };
      }
      if (!current || current.token !== token) throw new HumanApprovalRequiredError();
      next.challenges[challenge.challengeId] = { ...current, status: "accepted", receiptToken };
      next.receipts[digest(receiptToken)] = { token: receiptToken, receipt };
      return { result: { token: receiptToken, receipt }, changed: true };
    });
  }

  /**
   * 主进程这一次受信调用本身就是决定（画布 ↑、卡上点了「生成」之后的派发是窗口里那一下手势；「直接生成」档交给画布的那一镜
   * 是策略）：挑战 → 签证 → 收据 → 用掉，**一次读、一次写**。
   *
   * 以前同一件事要走五次整份读写（挑战、签证里验挑战、铸收据、验收据、用掉；画布每点一次约 85 ms，发动机收敛第一刀
   * 第 1–2 步实测）。令牌从头到尾没离开主进程，所以没有「拿着令牌去重放」这一面要防；落盘只为两件事：同一份授权（同一个
   * challengeKey）重来一次时拿回同一张收据（幂等），以及事后查得到这一笔是哪个窗口（或哪条策略）批的。收据当场记成已用掉。
   */
  function issueDecisionReceipt(input: HumanApprovalChallengeInput, decision: MainProcessDecision): HumanApprovalReceiptV1 {
    return mutate<HumanApprovalReceiptV1>((state) => {
      const issuedAt = now();
      const existing = liveChallenge(state, input.challengeKey, issuedAt, (record) => record.status === "accepted" && Boolean(record.receiptToken));
      if (existing?.receiptToken) {
        const { ttlMs: _existingTtl, ...existingBinding } = existing.input;
        const { ttlMs: _requestedTtl, ...requestedBinding } = input;
        if (stableJson(existingBinding) !== stableJson(requestedBinding)) throw new ReceiptScopeError("Challenge key conflicts with a different binding");
        const record = state.receipts[digest(existing.receiptToken)];
        if (record) return { result: { ...record.receipt }, changed: false };
      }
      const { challenge, token } = newChallenge(input, issuedAt);
      let attestation: GestureAttestationV1;
      if (decision.kind === "policy") {
        attestation = policyAttestation(challenge, decision, issuedAt);
      } else {
        const withoutMac: Omit<MainProcessGestureAttestationV1, "mac"> = {
          kind: "main_process_gesture",
          issuer: "nomi-main",
          keyId,
          challengeId: challenge.challengeId,
          decision: "accept",
          webContentsId: decision.webContentsId,
          frameId: decision.frameId,
          origin: decision.origin,
          gestureNonce: challenge.nonce,
          issuedAt,
          expiresAt: challenge.expiresAt,
        };
        const gesture: MainProcessGestureAttestationV1 = { ...withoutMac, mac: sign(withoutMac, deps.macKey) };
        if (!Number.isInteger(gesture.webContentsId) || !Number.isInteger(gesture.frameId) || !gesture.origin) throw new HumanApprovalRequiredError();
        attestation = gesture;
      }
      const receipt = newReceipt(challenge, attestation, issuedAt);
      const receiptToken = encode(receipt);
      state.challenges[challenge.challengeId] = { input: { ...input }, token, challenge, status: "accepted", receiptToken };
      state.receipts[digest(receiptToken)] = { token: receiptToken, receipt, consumedAt: issuedAt };
      return { result: receipt, changed: true };
    });
  }

  function verifyReceipt(token: string): HumanApprovalReceiptV1 {
    const receipt = signed<HumanApprovalReceiptV1>(token, "receipt");
    assertNotExpired(receipt, now());
    const record = readState().receipts[digest(token)];
    if (!record || record.token !== token) throw new ReceiptScopeError("Receipt is not registered");
    if (record.receipt.receiptId !== receipt.receiptId || record.receipt.challengeId !== receipt.challengeId) throw new ReceiptScopeError("Receipt record conflict");
    return receipt;
  }

  /** Resolve the opaque receipt handle carried by a semantic gate call without mutating consumption state. */
  function resolveReceiptToken(receiptId: string): string {
    const normalized = typeof receiptId === "string" ? receiptId.trim() : "";
    if (!normalized) throw new ReceiptScopeError("Receipt id is required");
    const record = Object.values(readState().receipts).find((item) => item.receipt.receiptId === normalized);
    if (!record) throw new ReceiptScopeError("Receipt is not registered");
    return record.token;
  }

  function consumeReceipt(token: string): ReceiptReplayResult {
    const receipt = verifyReceipt(token);
    const tokenKey = digest(token);
    return mutate<ReceiptReplayResult>((state) => {
      const record = state.receipts[tokenKey];
      if (!record) throw new ReceiptScopeError("Receipt is not registered");
      if (record.consumedAt) return { result: { receipt, replayed: true }, changed: false };
      record.consumedAt = now();
      return { result: { receipt, replayed: false }, changed: true };
    });
  }

  const reader = {
    filePath: deps.filePath,
    readDecisionRecord: (ref: ApprovalDecisionRef) => decisionRecordOf(readState(), ref, Date.parse(now()), digest, signed),
    requestChallenge,
    verifyChallenge,
    resolveChallengeToken,
    verifyReceipt,
    resolveReceiptToken,
    consumeReceipt,
  };
  const issuer = {
    createMainProcessGestureAttestation,
    createClientElicitationAttestation,
    createPolicyDecisionAttestation,
    mintReceipt,
    issueDecisionReceipt,
  };
  // 完整对象留给既有测试装配；生产装配只交 reader，签发能力另交给主人。
  return { ...reader, ...issuer, reader };
}

export type ApprovalReceiptAuthority = ReturnType<typeof createApprovalReceiptAuthority>["reader"];
