import fs from "node:fs";
import crypto from "node:crypto";
import { hashSnapshot, withAssetSource } from "./assetBytes";
import { BoundedCache } from "../shared/boundedCache";

type AssetFile = { data: { absolutePath?: unknown } };
const hashes = new BoundedCache<string, string>({ maxEntries: 512 });
function versionKey(file: string, stat: fs.BigIntStats) {
  return JSON.stringify([file, ...[stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String)]);
}

export async function assetIdentityOf(asset: AssetFile) {
  const path = asset.data.absolutePath;
  if (typeof path !== "string") return undefined;
  return withAssetSource(path, undefined, undefined, async (file, stat) => {
    const key = versionKey(path, stat);
    const contentHash = hashes.get(key) ?? (await hashSnapshot(file)).hash;
    hashes.set(key, contentHash);
    return Object.freeze({ contentHash, version: 1 as const });
  }).catch(() => undefined);
}

/** Pure projections can consume only an identity established for this exact file version. */
export function checkedAssetIdentity(asset: AssetFile) {
  const path = asset.data.absolutePath;
  if (typeof path !== "string") return undefined;
  const stat = fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
  const contentHash = stat?.isFile() && hashes.get(versionKey(path, stat));
  return contentHash ? { contentHash, version: 1 as const } : undefined;
}

/** Legacy synchronous manifest transactions verify their own embedded image bytes in the commit stack. */
export function embeddedImageDigest(path: string) {
  return crypto.createHash("sha256").update(fs.readFileSync(path)).digest("hex");
}

/** Traverse existing pages without materializing another index. A broken cursor fails closed. */
export function* iterateProjectAssets<T>(readPage: (cursor: string | null) => { items: T[]; cursor: string | null }): Generator<T> {
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page = readPage(cursor);
    yield* page.items;
    cursor = page.cursor;
    if (cursor && seen.has(cursor)) throw new Error("project_asset_cursor_stalled");
    if (cursor) seen.add(cursor);
  } while (cursor);
}

export function findProjectAssetById<T extends { id: string }>(assetId: string, readPage: (cursor: string | null) => { items: T[]; cursor: string | null }): T | undefined {
  for (const asset of iterateProjectAssets(readPage)) if (asset.id === assetId) return asset;
  return undefined;
}
