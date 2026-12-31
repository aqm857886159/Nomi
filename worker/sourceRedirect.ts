import sourcesTable from "../marketing/content/sources.json";
import { redirect } from "./releaseFeed";

/** 合法来路标记：只许 ASCII 字母、数字、短横，最长 40。 */
export const SOURCE_TAG_PATTERN = /^[A-Za-z0-9-]{1,40}$/;
export const SOURCE_QUERY_KEY = "from";

export type SourceEntry = {
  slug: string;
  to: string;
  channel: string;
  date: string;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PENDING_VALUE = "待定";
const SITE_ORIGIN = "https://nomiaqm.com";

export function normalizeSourceTag(raw: string): string | null {
  return SOURCE_TAG_PATTERN.test(raw) ? raw : null;
}

/** 跳去的地址只能是我们自己的站内路径：必须以单个 `/` 开头，不含协议、反斜杠、控制字符或 `..` 路径段。 */
export function isInternalTarget(to: unknown): to is string {
  if (typeof to !== "string" || !to.startsWith("/") || to.startsWith("//")) return false;
  if (/[\\\r\n\0]/.test(to)) return false;
  const pathnameOnly = to.split(/[?#]/)[0];
  if (pathnameOnly.split("/").includes("..")) return false;
  try {
    const parsed = new URL(to, SITE_ORIGIN);
    return parsed.origin === SITE_ORIGIN && parsed.pathname.startsWith("/");
  } catch {
    return false;
  }
}

/**
 * 校验来路登记表并返回可用条目与全部错误。
 * 测试/门岗拿 `errors` 判红；线上运行只消费合法条目，表坏了也不抛错、不跳外站。
 */
export function parseSourcesTable(raw: unknown): { entries: Map<string, SourceEntry>; errors: string[] } {
  const entries = new Map<string, SourceEntry>();
  const errors: string[] = [];
  if (!Array.isArray(raw)) {
    errors.push("sources.json 必须是数组");
    return { entries, errors };
  }
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i];
    const label = `第 ${i + 1} 行`;
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label}：必须是对象`);
      continue;
    }
    const { slug, to, channel, date } = row as Record<string, unknown>;
    const rowErrors: string[] = [];
    if (typeof slug !== "string" || !SOURCE_TAG_PATTERN.test(slug)) {
      rowErrors.push(`${label}：标记不合法（只许字母、数字、短横，最长 40）：${String(slug)}`);
    } else if (entries.has(slug)) {
      rowErrors.push(`${label}：标记重复：${slug}`);
    }
    if (!isInternalTarget(to)) {
      rowErrors.push(`${label}：跳去的地址必须是站内路径，不能指向外站：${String(to)}`);
    }
    if (typeof channel !== "string" || !channel.trim()) {
      rowErrors.push(`${label}：缺少发布渠道 channel`);
    }
    if (typeof date !== "string" || (date !== PENDING_VALUE && !DATE_PATTERN.test(date))) {
      rowErrors.push(`${label}：日期格式必须为 YYYY-MM-DD 或「待定」：${String(date)}`);
    }
    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }
    entries.set(slug as string, {
      slug: slug as string,
      to: to as string,
      channel: (channel as string).trim(),
      date: date as string,
    });
  }
  return { entries, errors };
}

const compiledDefaultTable = parseSourcesTable(sourcesTable);

function goRedirect(location: string): Response {
  const response = redirect(location);
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex");
  return new Response(null, { status: response.status, headers });
}

/**
 * `/go/<标记>` 跳转：命中登记表就 302 到对应站内页并带 `?from=<标记>`；
 * 未登记、格式不合法或表坏了，一律 302 跳首页 `/`，不报错、不缓存、不写 Cookie、不打日志，并声明 `X-Robots-Tag: noindex`。
 */
export function sourceRedirect(method: string, rawSlug: string, rawTable?: unknown): Response {
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "X-Robots-Tag": "noindex" } });
  }
  const slug = normalizeSourceTag(rawSlug);
  if (!slug) return goRedirect("/");
  const table = rawTable === undefined ? compiledDefaultTable : parseSourcesTable(rawTable);
  const entry = table.entries.get(slug);
  if (!entry) return goRedirect("/");
  const destination = new URL(entry.to, SITE_ORIGIN);
  destination.searchParams.set(SOURCE_QUERY_KEY, slug);
  return goRedirect(`${destination.pathname}${destination.search}${destination.hash}`);
}
