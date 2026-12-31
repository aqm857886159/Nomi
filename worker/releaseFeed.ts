/**
 * 软件更新问的那几个地址，形状和 GitHub 发布页一模一样，只是换成我们的域名：electron-updater 的 github 源把 `host`
 * 换成 nomiaqm.com 就能用。地址里带着版本号，所以拿到哪一版的说明，下的就一定是哪一版的文件。
 *
 * - 最新是哪一版、每版说明、两份 yml：每次现从 GitHub 取，不存。停发、退回、放量比例改了马上生效。
 * - 安装包和差量表：自己的存储里有就从这里给。
 * - 其余的、取不到的，跳去 github.com 上同一个地址。
 */
import { GITHUB_RELEASES, RELEASES_PATH } from "../scripts/marketing/downloads.mjs";
import { askStore, openStoredFile, type ReleaseBucket } from "./releaseStore";

/** electron-updater 对 github.com 以外的 host 用这个地址问「最新是哪一版」。 */
export const LATEST_API_PATH = `/api/v3/repos${RELEASES_PATH}/latest`;

const VERSIONED_FILE = new RegExp(`^${RELEASES_PATH}/download/(v\\d+\\.\\d+\\.\\d+)/([\\w.-]+)$`);
const GITHUB_DEADLINE_MS = 10_000;

/** 从发布页取一份小东西，整份到手才算数。 */
export async function fetchRelease(url: string, accept = "*/*"): Promise<ArrayBuffer> {
  const response = await fetch(url, {
    headers: { Accept: accept },
    cache: "no-store",
    signal: AbortSignal.timeout(GITHUB_DEADLINE_MS),
  });
  if (!response.ok) throw new Error(`${url}: GitHub answered ${response.status}`);
  return response.arrayBuffer();
}

/** 发布页现在标着「最新」的那一版。整版停发会让它回到上一版。 */
export async function fetchLatestTag(): Promise<string> {
  const { tag_name: tag } = JSON.parse(
    new TextDecoder().decode(await fetchRelease(`${GITHUB_RELEASES}/latest`, "application/json")),
  ) as { tag_name?: unknown };
  if (typeof tag !== "string" || !/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`latest release has an unexpected tag: ${String(tag)}`);
  return tag;
}

export const isReleaseFeedPath = (pathname: string): boolean =>
  pathname === LATEST_API_PATH || pathname === `${RELEASES_PATH}.atom` || pathname.startsWith(`${RELEASES_PATH}/`);

export function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

export async function serveReleaseFeed(request: Request, bucket: ReleaseBucket | undefined): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const { pathname } = new URL(request.url);
  const github = pathname === LATEST_API_PATH ? `${GITHUB_RELEASES}/latest` : `https://github.com${pathname}`;
  const [, tag, file] = VERSIONED_FILE.exec(pathname) ?? [];
  if (file && !file.endsWith(".yml")) {
    return (await askStore(bucket, (store) => openStoredFile(request, store, tag, file))) ?? redirect(github);
  }

  try {
    if (pathname === LATEST_API_PATH) return fresh(JSON.stringify({ tag_name: await fetchLatestTag() }), "application/json");
    if (pathname === `${RELEASES_PATH}.atom`) return fresh(await fetchRelease(github), "application/atom+xml; charset=utf-8");
    if (file) return fresh(await fetchRelease(github), "text/yaml; charset=utf-8");
  } catch (error) {
    console.error("could not read the release page, sending the app to GitHub", error);
  }
  return redirect(github);
}

function fresh(body: ArrayBuffer | string, contentType: string): Response {
  return new Response(body, { headers: { "Content-Type": contentType, "Cache-Control": "no-store" } });
}
