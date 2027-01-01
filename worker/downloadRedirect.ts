import { installers, latestFileUrl, RELEASES_PATH } from "../scripts/marketing/downloads.mjs";
import { redirect } from "./releaseFeed";
import { askStore, readManifest, type ReleaseBucket } from "./releaseStore";

const files = new Map<string, string>(Object.values(installers).map(({ target, file }) => [target, file]));

/**
 * 点了下载就一定跳去下载。跳到的地址带着版本号：清单里「现在」那一版在我们自己存储里的文件，断了再接也还是这一版；
 * 清单读不到就跳 GitHub 最新一版的原文件。
 * 支持 `/download/<平台>` 与 `/download/<平台>/<标记>`：任何形态的标记（含空、未登记、超长、特殊字符）都给同一个安装包，绝不 404，不写日志。
 */
export async function downloadRedirect(
  method: string,
  rawPath: string,
  bucket?: ReleaseBucket,
): Promise<Response> {
  const slash = rawPath.indexOf("/");
  const target = slash === -1 ? rawPath : rawPath.slice(0, slash);
  const file = files.get(target);
  if (!file) return new Response(null, { status: 404 });
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const stored = await askStore(bucket, async (store) => {
    const [current] = (await readManifest(store)).releases;
    return current && Object.hasOwn(current.files, file) ? `${RELEASES_PATH}/download/${current.tag}/${file}` : null;
  });
  return redirect(stored ?? latestFileUrl(file));
}
