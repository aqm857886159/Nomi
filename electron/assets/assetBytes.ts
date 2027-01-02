import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FileHandle } from "node:fs/promises";
import { sameFileIdentity } from "../fileIdentity";

// 从 runtime.ts 拆出（巨壳门岗·只减不增，相5 资产 I/O 拆分的第一步）：
// 纯字节/路径 helper，无 runtime 状态依赖。

export const PNG_HEADER = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
export const PNG_END = Buffer.from("0000000049454e44ae426082", "hex");

const HEADER_BYTES = 4096;

// A missing PNG terminator warrants a real decode, never rejection on its own.
export function needsPngFrameCheck(first: Buffer, last = first): boolean {
  return first.subarray(0, PNG_HEADER.length).equals(PNG_HEADER) && !last.subarray(-PNG_END.length).equals(PNG_END);
}

/** 导入检查 PNG 头尾时沿用原件哈希的这趟读取。普通保存只算哈希。 */
export async function hashSnapshot(
  source: string | FileHandle, signal?: AbortSignal, checkPng = false,
): Promise<{ hash: string; checkFrame: boolean }> {
  const hash = crypto.createHash("sha256");
  let first: Buffer | undefined;
  let last: Buffer | undefined;
  const stream = typeof source === "string" ? fs.createReadStream(source, { signal }) : source.createReadStream({ start: 0, signal, autoClose: false });
  for await (const chunk of stream) {
    const bytes = chunk as Buffer;
    hash.update(bytes);
    if (!checkPng) continue;
    first ??= bytes.subarray(0, PNG_HEADER.length);
    // IEND can straddle two stream chunks. Keep only the necessary suffix.
    last = bytes.length < PNG_END.length && last
      ? Buffer.concat([last, bytes]).subarray(-PNG_END.length)
      : bytes.subarray(-PNG_END.length);
  }
  return { hash: hash.digest("hex"), checkFrame: !!first && !!last && needsPngFrameCheck(first, last) };
}

export async function contentHashForFile(filePath: string, signal?: AbortSignal): Promise<string> {
  return (await hashSnapshot(filePath, signal)).hash;
}

type SizeCheck = (bytes: number) => void | Promise<void>;

async function verifySource(stat: fs.BigIntStats, expected?: fs.BigIntStats, checkSize?: SizeCheck): Promise<void> {
  if (!stat.isFile() || (expected && !sameFileIdentity(expected, stat))) {
    throw new Error("source file is unavailable");
  }
  if (!expected) return;
  // 录音还在写时先按实际大小报超限或剩余空间不足。即使容量够，也不能用已经过期的文件头继续。
  if (stat.size !== expected.size) await checkSize?.(Number(stat.size));
  if (stat.size !== expected.size || stat.mtimeNs !== expected.mtimeNs || stat.ctimeNs !== expected.ctimeNs) {
    throw new Error("source file is unavailable");
  }
}

/** 不跟随叶子软链。文件名相同也不能把上一件的文件头、尺寸或封面交给下一件。 */
export async function assetSourceStat(filePath: string, signal?: AbortSignal, expected?: fs.BigIntStats, checkSize?: SizeCheck) {
  signal?.throwIfAborted();
  const stat = await fs.promises.lstat(filePath, { bigint: true });
  signal?.throwIfAborted();
  await verifySource(stat, expected, checkSize);
  return stat;
}

/** 先挡设备、管道和叶子软链。改名时由发布方持有同一个句柄并复核新路径。 */
export async function openAssetSource(
  filePath: string, signal?: AbortSignal, expected?: fs.BigIntStats, checkSize?: SizeCheck,
) {
  const stat = await assetSourceStat(filePath, signal, expected, checkSize);
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const file = await fs.promises.open(filePath, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
  try {
    await verifySource(await file.stat({ bigint: true }), stat, checkSize);
    signal?.throwIfAborted();
    return { file, stat };
  } catch (error) {
    await file.close();
    throw error;
  }
}

/** 读取既有文件时，结束后原路径仍须指向同一份数据。 */
export async function withAssetSource<T>(
  filePath: string, signal: AbortSignal | undefined, expected: fs.BigIntStats | undefined,
  read: (file: FileHandle, stat: fs.BigIntStats) => Promise<T>, checkSize?: SizeCheck,
): Promise<T> {
  const { file, stat } = await openAssetSource(filePath, signal, expected, checkSize);
  try {
    const result = await read(file, stat);
    await assetSourceStat(filePath, signal, stat, checkSize);
    return result;
  } finally {
    await file.close();
  }
}

export function readAssetSource(filePath: string, signal?: AbortSignal) {
  return withAssetSource(filePath, signal, undefined, async (file, stat) => {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    return { header: buffer.subarray(0, bytesRead), stat };
  });
}

export async function readAssetHeader(filePath: string, signal?: AbortSignal): Promise<Buffer> {
  return (await readAssetSource(filePath, signal)).header;
}

/** 递归收集目录下所有文件的绝对路径（目录不存在 → 空）。 */
export function collectFilesRecursively(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolutePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursively(absolutePath));
    } else if (entry.isFile()) {
      files.push(absolutePath);
    }
  }
  return files;
}

/** 解析 data: URL → 字节 + contentType（非法即抛）。 */
export function parseDataUrl(dataUrl: string): { bytes: Buffer; contentType: string } {
  // RFC 2397: data:[<mediatype>][;base64],<data> — <mediatype> may carry extra
  // parameters (`;charset=utf-8`, `;utf8`, …). Match the whole parameter run up
  // to the comma rather than only `;base64`, so an inline `data:image/svg+xml;utf8,…`
  // (very common for seeded SVG thumbnails) parses instead of throwing.
  const match = dataUrl.match(/^data:([^;,]+)?((?:;[^,]*)*),([\s\S]*)$/);
  if (!match) throw new Error("Invalid data URL");
  const contentType = match[1] || "application/octet-stream";
  const isBase64 = /;base64\b/i.test(match[2] || "");
  const encoded = match[3] || "";
  // Non-base64 payloads are percent-encoded text; tolerate a literal (already
  // decoded) payload if decodeURIComponent chokes on stray `%`.
  let bytes: Buffer;
  if (isBase64) {
    bytes = Buffer.from(encoded, "base64");
  } else {
    try {
      bytes = Buffer.from(decodeURIComponent(encoded));
    } catch {
      bytes = Buffer.from(encoded);
    }
  }
  return { bytes, contentType };
}
