import fs from "node:fs";
import path from "node:path";
import { fsyncDirectoryIfDurable } from "../durability";
import { writeJsonBytesAtomic } from "../jsonFile";
import type { CertificationMediaEvidence } from "../providerAdapter/certificationMedia";
import { COMFY_COMPLETED_OUTPUT_TO_SAVE, type CertificationOperationRecord, type CertificationSettledResult } from "./types";

/**
 * 这一族状态文件的硬上限：**最后一道兜底，不该是用户撞上的那一道**。谁在它之前按预算
 * 裁掉、为什么，见 integrationSessionRecord.capIntegrationSessions。
 */
export const CERTIFICATION_MAX_FILE_BYTES = 1_048_576;

/** 落盘后的真实字节数。预算判断必须用**写盘时那一份序列化**，别在别处另估一份。 */
export function certificationJsonBytes(state: unknown): number {
  return Buffer.byteLength(serializeCertificationJson(state));
}

function serializeCertificationJson(state: unknown): string {
  return `${JSON.stringify(state, null, 2)}\n`;
}

export class CertificationPersistenceError extends Error {
  constructor(
    readonly reason: "corrupt" | "unsupported_version" | "oversized" | "invalid_state" | "lock_timeout",
    message: string,
  ) {
    super(message);
    this.name = "CertificationPersistenceError";
  }
}

export function assertSubmissionSemantics(input: {
  checkpoint: string;
  submissionState: string;
  remoteTaskId?: string;
  artifactEvidence: CertificationMediaEvidence[];
  settledResult?: CertificationSettledResult;
  userAction?: string;
}): void {
  if (input.checkpoint === "prepared" && input.submissionState !== "idle") throw new CertificationPersistenceError("invalid_state", "Prepared work must be idle");
  if (input.checkpoint === "submitting" && input.submissionState !== "submitting") throw new CertificationPersistenceError("invalid_state", "Submitting checkpoint mismatch");
  if (input.checkpoint === "submitted" && input.submissionState !== "submitted") throw new CertificationPersistenceError("invalid_state", "Submitted checkpoint mismatch");
  if (input.checkpoint === "submission_unknown" && input.submissionState !== "unknown") throw new CertificationPersistenceError("invalid_state", "Unknown checkpoint mismatch");
  if (input.checkpoint === "settled" && input.submissionState !== "settled") throw new CertificationPersistenceError("invalid_state", "Settled checkpoint mismatch");
  if ((input.checkpoint === "submitting" || input.checkpoint === "prepared") && input.remoteTaskId) {
    throw new CertificationPersistenceError("invalid_state", "Pre-submission work cannot have a remote task id");
  }
  if (input.userAction === COMFY_COMPLETED_OUTPUT_TO_SAVE && input.checkpoint !== "submitted") {
    throw new CertificationPersistenceError("invalid_state", "An observed unsaved result requires its submitted receipt");
  }
  if (input.checkpoint === "submitted" && !input.remoteTaskId) throw new CertificationPersistenceError("invalid_state", "Submitted work requires a remote task id");
  if (input.checkpoint === "submission_unknown" && input.userAction !== "reconcile_or_contact_provider") {
    throw new CertificationPersistenceError("invalid_state", "Unknown work requires a recovery action");
  }
  if (input.checkpoint !== "settled" && (input.artifactEvidence.length || input.settledResult)) {
    throw new CertificationPersistenceError("invalid_state", "Unsettled work cannot contain settled evidence or results");
  }
  if (input.checkpoint === "settled" && !input.settledResult) {
    throw new CertificationPersistenceError("invalid_state", "Settled work requires its exact result");
  }
  if (input.settledResult && !input.settledResult.ok && input.artifactEvidence.length) {
    throw new CertificationPersistenceError("invalid_state", "Failed work cannot contain promoted artifact evidence");
  }
}

export class UnresolvedCertificationSubmissionError extends Error {
  constructor(readonly operations: readonly CertificationOperationRecord[]) {
    super("This provider already has an unresolved remote submission; reconcile it before starting another certification");
  }
}

export function certificationRemoteTaskId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    throw new CertificationPersistenceError("invalid_state", "Invalid remote task id");
  }
  return value;
}

export function certificationToken(value: unknown, name: string, max = 256): string {
  if (typeof value !== "string" || !value || value.length > max || value.split("").some((character) => character.charCodeAt(0) <= 31 || character.charCodeAt(0) === 127) || /:\/\//.test(value)) {
    throw new CertificationPersistenceError("invalid_state", `Invalid ${name}`);
  }
  return value;
}
export function certificationDigest(value: unknown, name: string): string {
  const normalized = certificationToken(value, name, 64);
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new CertificationPersistenceError("invalid_state", `Invalid ${name}`);
  return normalized;
}

export function certificationTimestamp(value: unknown, name: string): string {
  const normalized = certificationToken(value, name, 64);
  if (!Number.isFinite(Date.parse(normalized))) throw new CertificationPersistenceError("invalid_state", `Invalid ${name}`);
  return normalized;
}

export function writeCertificationJsonAtomic(filePath: string, state: unknown): void {
  const bytes = Buffer.from(serializeCertificationJson(state), "utf8");
  if (bytes.byteLength > CERTIFICATION_MAX_FILE_BYTES) throw new CertificationPersistenceError("oversized", "Certification persistence exceeds size limit");
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  writeJsonBytesAtomic(filePath, bytes, { mode: 0o600 });
  fsyncDirectoryIfDurable(dir);
}

/** 上次写到一半就退出留下的临时文件；五分钟内的可能还有别的窗口在写，不动。 */
export function cleanupStaleTemps(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) return;
  const prefix = `.${path.basename(filePath)}.`;
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith(prefix) || !name.endsWith(".tmp")) continue;
    const target = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(target).mtimeMs >= 5 * 60_000) fs.rmSync(target, { force: true });
    } catch { /* concurrent writer owns or removed it */ }
  }
}
