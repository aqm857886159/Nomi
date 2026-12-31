/**
 * 定时把 GitHub 最新一版的文件抄进自己的存储（wrangler.json 的 triggers.crons）。
 *
 * 抄到哪儿了从桶里现算，断在哪儿下一次就从哪儿接。字节从 GitHub 直接流进 R2，不经过 JS，由 R2 边收边对 SHA256，
 * 差一个字节就不收。整版都在、都对，才把清单翻过去；GitHub 的「最新」退回上一版（整版停发），清单也跟着退回去。
 */
import { releaseFileUrl } from "../scripts/marketing/downloads.mjs";
import { fetchLatestTag, fetchRelease } from "./releaseFeed";
import {
  MANIFEST_KEY,
  objectKey,
  readManifest,
  type ReleaseBucket,
  RELEASES_PREFIX,
  type StoredObject,
  type StoredRelease,
} from "./releaseStore";

/** 一次定时最多跑 15 分钟。过了这么久就不再开抄新的一个，留给下一次。 */
const KEEP_STARTING_MS = 4 * 60 * 1000;
/** 清理只认自己写的这种名字；桶里别的东西（片子、清单）永远不在删的范围里。 */
const COPIED_KEY = /^releases\/v\d+\.\d+\.\d+\/[0-9a-f]{64}$/;

const isExactly = (stored: StoredObject | null, sha256: string): stored is StoredObject =>
  stored?.checksums.sha256 !== undefined &&
  Array.from(new Uint8Array(stored.checksums.sha256), (byte) => byte.toString(16).padStart(2, "0")).join("") === sha256;

/** 发布页的 SHA256SUMS.txt：这一版有哪些文件、各自该是什么。两份 yml 不抄，每次现取（放量比例会在发布后改它们）。 */
async function releaseChecksums(tag: string): Promise<Array<[file: string, sha256: string]>> {
  const text = new TextDecoder().decode(await fetchRelease(releaseFileUrl(tag, "SHA256SUMS.txt")));
  const files = text.trimEnd().split("\n").map((line): [string, string] => {
    const match = /^([0-9a-f]{64}) {2}([\w.-]+)$/.exec(line);
    if (!match) throw new Error(`${tag} SHA256SUMS.txt has a line it should not have: ${line.slice(0, 120)}`);
    return [match[2], match[1]];
  });
  return files.filter(([file]) => !file.endsWith(".yml"));
}

export async function copyLatestRelease(bucket: ReleaseBucket): Promise<void> {
  const startedAt = Date.now();
  const tag = await fetchLatestTag();
  const release: StoredRelease = { tag, files: {} };
  const sizes = new Map<string, number>();
  for (const [file, sha256] of await releaseChecksums(tag)) {
    if (!sizes.has(sha256)) {
      const key = objectKey(tag, sha256);
      let stored = await bucket.head(key);
      if (!isExactly(stored, sha256)) {
        if (Date.now() - startedAt > KEEP_STARTING_MS) return;
        const source = await fetch(releaseFileUrl(tag, file), { cache: "no-store" });
        if (!source.ok || !source.body) throw new Error(`${tag} ${file}: GitHub answered ${source.status}`);
        stored = await bucket.put(key, source.body, { sha256 });
        if (!isExactly(stored, sha256)) throw new Error(`${tag} ${file}: the stored copy does not match SHA256SUMS.txt`);
      }
      sizes.set(sha256, stored.size);
    }
    release.files[file] = { sha256, size: sizes.get(sha256)! };
  }

  const manifest = await readManifest(bucket);
  if (JSON.stringify(manifest.releases[0]) === JSON.stringify(release)) return;
  // 抄了几分钟，这期间 GitHub 的「最新」可能已经换了（多半是这一版刚被停）。换了就不翻，下一次按新的来。
  if ((await fetchLatestTag()) !== tag) return;
  const previous = manifest.releases.find((candidate) => candidate.tag !== tag);
  const releases = previous ? [release, previous] : [release];
  const written = await bucket.put(MANIFEST_KEY, JSON.stringify({ releases }), {
    onlyIf: manifest.etag === undefined ? { etagDoesNotMatch: "*" } : { etagMatches: manifest.etag },
  });
  // 没写成 = 另一次定时先写了，以它为准。
  if (written) await removeOlder(bucket, releases);
}

/** 只留现在和上一版。 */
async function removeOlder(bucket: ReleaseBucket, releases: StoredRelease[]): Promise<void> {
  const keep = new Set(releases.flatMap(({ tag, files }) => Object.values(files).map(({ sha256 }) => objectKey(tag, sha256))));
  const { objects } = await bucket.list({ prefix: RELEASES_PREFIX });
  const older = objects.map(({ key }) => key).filter((key) => COPIED_KEY.test(key) && !keep.has(key));
  if (older.length > 0) await bucket.delete(older);
}
