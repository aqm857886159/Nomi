import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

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
  filePath: string, signal?: AbortSignal, checkPng = false,
): Promise<{ hash: string; checkFrame: boolean }> {
  const hash = crypto.createHash("sha256");
  let first: Buffer | undefined;
  let last: Buffer | undefined;
  for await (const chunk of fs.createReadStream(filePath, { signal })) {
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

export async function readAssetHeader(filePath: string): Promise<Buffer> {
  const handle = await fs.promises.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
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
