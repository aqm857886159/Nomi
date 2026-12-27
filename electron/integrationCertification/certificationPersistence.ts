import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fsyncDirectoryIfDurable, fsyncIfDurable } from "../durability";
import { renameSyncWithRetry } from "../jsonFile";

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

export function writeCertificationJsonAtomic(filePath: string, state: unknown): void {
  const serialized = serializeCertificationJson(state);
  if (Buffer.byteLength(serialized) > CERTIFICATION_MAX_FILE_BYTES) throw new CertificationPersistenceError("oversized", "Certification persistence exceeds size limit");
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const tempPath = path.join(dir, `.${path.basename(filePath)}.${crypto.randomUUID()}.tmp`);
  let renamed = false;
  try {
    const fd = fs.openSync(tempPath, "wx", 0o600);
    try { fs.writeFileSync(fd, serialized, "utf8"); fsyncIfDurable(fd); } finally { fs.closeSync(fd); }
    renameSyncWithRetry(tempPath, filePath);
    renamed = true;
    fs.chmodSync(filePath, 0o600);
    fsyncDirectoryIfDurable(dir);
  } finally {
    if (!renamed) try { fs.rmSync(tempPath, { force: true }); } catch { /* preserve original failure */ }
  }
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
