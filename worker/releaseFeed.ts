/**
 * 软件更新问的那几个地址，形状和 GitHub 发布页一模一样，只是换成我们的域名：electron-updater 的 github 源把 `host`
 * 换成 nomiaqm.com 就能用。地址里带着版本号，所以拿到哪一版的说明，下的就一定是哪一版的文件。
 *
 * - 最新是哪一版、每版说明、两份 yml：每次现从 GitHub 取。停发、退回、放量比例改了马上生效。
 * - 问不到 GitHub 的那一刻，给定时存下的那份（一小时以内的）：国内的人跳去 GitHub 也连不上，等于查不到更新。
 * - 安装包和差量表：自己的存储里有就从这里给。
 * - 其余的、取不到的，跳去 github.com 上同一个地址。
 */
import { GITHUB_RELEASES, LATEST_API_PATH, RELEASES_PATH } from "../scripts/marketing/downloads.mjs";
import { askStore, openStoredFile, type ReleaseBucket, RELEASES_PREFIX } from "./releaseStore";

const VERSIONED_FILE = new RegExp(`^${RELEASES_PATH}/download/(v\\d+\\.\\d+\\.\\d+)/([\\w.-]+)$`);
const GITHUB_DEADLINE_MS = 10_000;
/** 软件一次查更新接连问三样，15 秒没问全就去 GitHub（electron/update/updateSources.ts）。每样只等这么久，三样都换成存的那份也来得及。 */
const APP_IS_WAITING_MS = 3_000;

const SAVED_ANSWERS_KEY = `${RELEASES_PREFIX}answers.json`;
const SAVED_ANSWERS_LAST_MS = 60 * 60 * 1000;
/** 地址 → GitHub 那时的回答。at 是开始问的时间。 */
type SavedAnswers = { at: number; answers: Record<string, string> };

/** 从发布页取一份小东西，整份到手才算数。 */
export async function fetchRelease(url: string, { accept = "*/*", deadlineMs = GITHUB_DEADLINE_MS } = {}): Promise<string> {
  const response = await fetch(url, {
    headers: { Accept: accept },
    cache: "no-store",
    signal: AbortSignal.timeout(deadlineMs),
  });
  if (!response.ok) throw new Error(`${url}: GitHub answered ${response.status}`);
  return response.text();
}

/** 发布页现在标着「最新」的那一版。整版停发会让它回到上一版。 */
export async function fetchLatestTag(deadlineMs?: number): Promise<string> {
  const { tag_name: tag } = JSON.parse(
    await fetchRelease(`${GITHUB_RELEASES}/latest`, { accept: "application/json", deadlineMs }),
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

/** 更新要问的一个地址，GitHub 现在怎么答。 */
async function askGitHub(pathname: string, deadlineMs?: number): Promise<string> {
  return pathname === LATEST_API_PATH
    ? JSON.stringify({ tag_name: await fetchLatestTag(deadlineMs) })
    : fetchRelease(`https://github.com${pathname}`, { deadlineMs });
}

/**
 * 把最新一版的几份回答存下来，留给问不到 GitHub 的时候用。每五分钟一次；停发、改比例以后由 scripts/release-rollout.mjs 立刻再叫一次。
 * 问的这几秒里别人先存了，就重新问再存：先问的那份不许盖掉后问的，不然刚停发的一版又回来了。
 */
export async function saveAnswers(bucket: ReleaseBucket): Promise<SavedAnswers> {
  for (let turn = 0; turn < 3; turn += 1) {
    const before = await bucket.head(SAVED_ANSWERS_KEY);
    const at = Date.now();
    const latest = await askGitHub(LATEST_API_PATH);
    const { tag_name: tag } = JSON.parse(latest) as { tag_name: string };
    const others = [`${RELEASES_PATH}.atom`, ...["latest.yml", "latest-mac.yml"].map((file) => `${RELEASES_PATH}/download/${tag}/${file}`)];
    const answers = await Promise.all(others.map(async (pathname) => [pathname, await askGitHub(pathname)]));
    const saved: SavedAnswers = { at, answers: { [LATEST_API_PATH]: latest, ...Object.fromEntries(answers) } };
    const written = await bucket.put(SAVED_ANSWERS_KEY, JSON.stringify(saved), {
      onlyIf: before ? { etagMatches: before.etag } : { etagDoesNotMatch: "*" },
    });
    if (written) return saved;
  }
  throw new Error("the saved release answers kept changing while this copy was being made");
}

async function savedAnswer(bucket: ReleaseBucket, pathname: string): Promise<{ at: number; body: string } | null> {
  const stored = await bucket.get(SAVED_ANSWERS_KEY);
  if (!stored) return null;
  const { at, answers } = JSON.parse(await stored.text()) as SavedAnswers;
  if (!(Date.now() - at < SAVED_ANSWERS_LAST_MS) || !Object.hasOwn(answers, pathname)) return null;
  return { at, body: answers[pathname] };
}

/**
 * 停发、放全量以后叫的：旧的那份先扔掉，再重存一份，回给叫的人核对；存不成就明说。
 * 先扔再存，是因为存不成多半正是问不到 GitHub，那时留着旧的，刚停的一版还会发出去。没有存的那份，软件就去 GitHub，那边已经停了。
 * 谁都能叫：存的只会是 GitHub 上公开的那几份。
 */
async function saveAnswersNow(bucket: ReleaseBucket | undefined): Promise<Response> {
  try {
    if (!bucket) throw new Error("this site has no store");
    await bucket.delete([SAVED_ANSWERS_KEY]);
    return answer(JSON.stringify(await saveAnswers(bucket)), "application/json");
  } catch (error) {
    return new Response(String(error), { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

export async function serveReleaseFeed(request: Request, bucket: ReleaseBucket | undefined): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (request.method === "POST" && pathname === LATEST_API_PATH) return saveAnswersNow(bucket);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const github = pathname === LATEST_API_PATH ? `${GITHUB_RELEASES}/latest` : `https://github.com${pathname}`;
  const [, tag, file] = VERSIONED_FILE.exec(pathname) ?? [];
  if (file && !file.endsWith(".yml")) {
    return (await askStore(bucket, (store) => openStoredFile(request, store, tag, file))) ?? redirect(github);
  }

  const contentType = pathname === LATEST_API_PATH ? "application/json"
    : pathname === `${RELEASES_PATH}.atom` ? "application/atom+xml; charset=utf-8"
    : file ? "text/yaml; charset=utf-8"
    : null;
  if (!contentType) return redirect(github);
  try {
    return answer(await askGitHub(pathname, APP_IS_WAITING_MS), contentType);
  } catch (error) {
    const saved = await askStore(bucket, (store) => savedAnswer(store, pathname));
    const savedAt = saved && new Date(saved.at).toISOString();
    console.error({ event: "github-did-not-answer", pathname, gave: saved ? "saved" : "github", savedAt, reason: String(error) });
    return saved ? answer(saved.body, contentType, { "X-Nomi-Saved-At": savedAt! }) : redirect(github);
  }
}

function answer(body: string, contentType: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { headers: { "Content-Type": contentType, "Cache-Control": "no-store", ...headers } });
}
